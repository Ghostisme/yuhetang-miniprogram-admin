"""Exercise the daily upgrade with isolated files and fake services, never production."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('update', ROOT / 'deploy/unified/update.py')
SERVER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SERVER)
with patch.dict(sys.modules, {'update': SERVER}):
    SPEC = importlib.util.spec_from_file_location('daily_update', ROOT / 'deploy/unified/update-daily.py')
    DAILY = importlib.util.module_from_spec(SPEC)
    SPEC.loader.exec_module(DAILY)


class DailyUpdateTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(); self.addCleanup(self.temporary.cleanup)
        self.base = Path(self.temporary.name)
        self.app, self.private, self.units = [self.base / name for name in ('app', 'private', 'units')]
        self.release = self.base / 'release'; self.env = self.base / 'server.env'
        self.old_env = 'KU52_SYNC_TOKEN=' + 'a' * 40 + '\nDB_PASSWORD=fixture-private\nKU52_SYNC_INTERVAL_SECONDS=300\n'
        self.env.write_text(self.old_env, encoding='utf-8')
        for path in (self.app / '.venv/bin/python', self.app / 'worker.py', self.app / 'ku52_export.py',
                     self.app / 'ku52_data.py', self.app / 'stores.json', self.units / DAILY.SERVICE,
                     self.units / DAILY.TIMER, self.release / 'member-sync/worker.py',
                     self.release / 'member-sync/configure.py', self.release / 'member-sync' / DAILY.SERVICE,
                     self.release / 'member-sync' / DAILY.TIMER):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('new' if self.release in path.parents else 'old', encoding='utf-8')
        self.private.mkdir()
        (self.private / 'browser-state.json').write_text('{"cookies":[{"value":"private-session"}]}', encoding='utf-8')
        self.config = dict(token='a' * 40, state=str(self.private / 'browser-state.json'), storesFile=str(self.app / 'stores.json'))
        (self.private / 'config.json').write_text(json.dumps(self.config), encoding='utf-8')
        self.trace = []; self.failure = None
        test = self
        class Updater:
            def __init__(self, root, site, reload_env):
                assert reload_env
                self.environment=test.env;self.complete=False;self.release='20261127-150000'
            def preflight(self):
                test.trace.append('preflight')
                if test.failure == 'preflight': raise SERVER.UpdateError('fixture preflight failure')
            def apply(self):
                test.trace.append('java')
                if test.failure == 'java': raise SERVER.UpdateError('fixture Java failure')
                if test.failure == 'migration':
                    self.migration_started=True;self.schema_before='before';self.schema=lambda:'after'
                    raise SERVER.UpdateError('fixture migration failure')
                self.complete=True
        for name, value in [('APP', self.app), ('PRIVATE', self.private), ('UNITS', self.units), ('BACKUPS', self.base / 'backups')]:
            p=patch.object(DAILY,name,value);p.start();self.addCleanup(p.stop)
        for p in (patch.object(SERVER,'Updater',Updater),patch.object(DAILY,'command',self.command),
                  patch.object(DAILY.subprocess,'run',return_value=subprocess.CompletedProcess([],0))):
            p.start();self.addCleanup(p.stop)
        self.output = io.StringIO()

    def command(self, args, **kwargs):
        args = [str(value) for value in args]; self.trace.append(args)
        if '--daily-time' in args:
            self.env.write_text(self.old_env.replace('KU52_SYNC_INTERVAL_SECONDS=300', 'KU52_SYNC_DAILY_TIME=03:00'), encoding='utf-8')
        if '--status' in args:
            if self.failure == 'status': raise SERVER.UpdateError('fixture status failure')
            return json.dumps(dict(enabled=True,schedule='DAILY',dailyTime='03:00',timezone='Asia/Shanghai',eligible=211,scheduled=211,due=211,running=0))
        return ''

    def run_update(self):
        update=DAILY.DailyUpdate(self.release,self.base/'site')
        with contextlib.redirect_stdout(self.output),contextlib.redirect_stderr(self.output):update.apply()
        return update

    def test_success_pauses_before_java_and_enables_automatic_processing(self):
        self.run_update()
        self.assertLess(self.trace.index(['systemctl','stop',DAILY.TIMER]),self.trace.index('java'))
        self.assertIn(['systemctl','enable','--now',DAILY.TIMER],self.trace)
        self.assertIn(['systemctl','start','--no-block',DAILY.SERVICE],self.trace)
        self.assertEqual((self.app/'worker.py').read_text(),'new')
        self.assertIn('SUCCESS: DAILY MEMBER SYNC',self.output.getvalue())

    def test_session_browser_and_dependencies_are_preserved_without_downloads(self):
        self.run_update()
        self.assertIn('private-session',(self.private/'browser-state.json').read_text())
        self.assertEqual((self.app/'.venv/bin/python').read_text(),'old')
        self.assertEqual((self.app/'ku52_export.py').read_text(),'old')
        calls=str(self.trace);self.assertNotIn('pip',calls);self.assertNotIn('apt-get',calls)
        self.assertNotIn('fixture-private',self.output.getvalue());self.assertNotIn('a'*40,self.output.getvalue())

    def test_preflight_failure_does_not_pause_or_modify(self):
        self.failure='preflight'
        with self.assertRaises(SERVER.UpdateError):self.run_update()
        self.assertEqual(self.trace,['preflight']);self.assertEqual(self.env.read_text(),self.old_env)
        self.assertFalse((self.base/'backups').exists())

    def test_java_failure_restores_env_worker_and_prior_timer(self):
        self.failure='java'
        with self.assertRaises(SERVER.UpdateError):self.run_update()
        self.assertEqual(self.env.read_text(),self.old_env)
        self.assertEqual((self.app/'worker.py').read_text(),'old')
        self.assertIn(['systemctl','start',DAILY.TIMER],self.trace)
        self.assertNotIn('SUCCESS: DAILY MEMBER SYNC',self.output.getvalue())

    def test_failure_after_java_keeps_running_config_and_restores_old_worker(self):
        self.failure='status'
        with self.assertRaises(SERVER.UpdateError):self.run_update()
        self.assertIn('KU52_SYNC_DAILY_TIME=03:00',self.env.read_text())
        self.assertEqual((self.app/'worker.py').read_text(),'old')
        self.assertEqual((self.units/DAILY.SERVICE).read_text(),'old')
        self.assertIn(['systemctl','start',DAILY.TIMER],self.trace)
        self.assertNotIn('SUCCESS: DAILY MEMBER SYNC',self.output.getvalue())

    def test_mismatched_private_token_is_rejected_before_mutation(self):
        self.config['token']='b'*40;(self.private/'config.json').write_text(json.dumps(self.config))
        with self.assertRaisesRegex(SERVER.UpdateError,'credentials do not match'):self.run_update()
        self.assertEqual(self.trace,['preflight']);self.assertEqual(self.env.read_text(),self.old_env)

    def test_optional_auto_login_modules_are_published_without_changing_credentials(self):
        for name in ('session_auth.py', 'authctl.py'):
            (self.release/'member-sync'/name).write_text('new module')
        (self.private/'auto-login.json').write_text('keep credentials')
        self.run_update()
        self.assertEqual((self.app/'session_auth.py').read_text(), 'new module')
        self.assertEqual((self.app/'authctl.py').read_text(), 'new module')
        self.assertEqual((self.private/'auto-login.json').read_text(), 'keep credentials')

    def test_failure_restores_existing_module_and_removes_only_new_module(self):
        for name in ('session_auth.py', 'authctl.py'):
            (self.release/'member-sync'/name).write_text('new module')
        (self.app/'session_auth.py').write_text('old module')
        self.failure='status'
        with self.assertRaises(SERVER.UpdateError):self.run_update()
        self.assertEqual((self.app/'session_auth.py').read_text(), 'old module')
        self.assertFalse((self.app/'authctl.py').exists())

    def test_changed_schema_keeps_recovery_configuration_and_timer_stopped(self):
        self.failure='migration'
        with self.assertRaises(SERVER.UpdateError):self.run_update()
        self.assertIn('KU52_SYNC_DAILY_TIME=03:00',self.env.read_text())
        self.assertEqual((self.app/'worker.py').read_text(),'old')
        self.assertNotIn(['systemctl','start',DAILY.TIMER],self.trace)
        self.assertIn('Timer remains stopped',self.output.getvalue())


if __name__=='__main__':unittest.main(verbosity=2)

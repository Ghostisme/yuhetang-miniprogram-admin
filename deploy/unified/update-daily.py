#!/usr/bin/env python3
"""Upgrade the existing server and KU52 worker to automatic daily synchronization."""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import signal
import subprocess
import sys

sys.dont_write_bytecode = True
import update as server

APP = Path('/opt/yuhetang-ku52-sync')
PRIVATE = Path('/etc/yuhetang-ku52-sync')
UNITS = Path('/etc/systemd/system')
BACKUPS = Path('/var/backups/yuhetang-ku52-daily')
SERVICE = 'yuhetang-ku52-sync.service'
TIMER = 'yuhetang-ku52-sync.timer'


def command(args, *, capture=False, timeout=60):
    result = subprocess.run([str(value) for value in args], text=True,
                            stdout=subprocess.PIPE if capture else None,
                            stderr=subprocess.PIPE, timeout=timeout)
    if result.returncode:
        # Captured subprocess output may contain configuration. Never print it.
        raise server.UpdateError('Daily sync command failed: ' + str(args[0]))
    return result.stdout.strip() if capture else ''


class DailyUpdate:
    def __init__(self, root, site):
        self.root = root
        self.updater = server.Updater(root, site, reload_env=True)
        self.backup = None
        self.paused = False
        self.saved = []
        self.created = []
        self.was_enabled = False
        self.was_active = False

    def check(self):
        self.updater.preflight()
        for path in (APP / '.venv/bin/python', APP / 'worker.py', APP / 'ku52_export.py',
                     APP / 'ku52_data.py', APP / 'stores.json', PRIVATE / 'config.json',
                     PRIVATE / 'browser-state.json', UNITS / SERVICE, UNITS / TIMER):
            # Python in a venv normally is a symlink; all mutable files must be regular.
            if path == APP / '.venv/bin/python':
                if not path.is_file():
                    raise server.UpdateError('Existing KU52 Python runtime is missing')
            else:
                server.no_links(path)
                server.regular(path)
        config = json.loads((PRIVATE / 'config.json').read_text(encoding='utf-8'))
        environment = server.environment_values(self.updater.environment.read_text(encoding='utf-8'))
        if config.get('token') != environment.get('KU52_SYNC_TOKEN') or len(config.get('token', '')) < 32:
            raise server.UpdateError('Existing KU52 worker and Java credentials do not match')
        if Path(config.get('state', '')) != PRIVATE / 'browser-state.json':
            raise server.UpdateError('Existing worker must use its private KU52 browser state')
        if Path(config.get('storesFile', '')) != APP / 'stores.json':
            raise server.UpdateError('Existing worker store map needs inspection')
        state = json.loads((PRIVATE / 'browser-state.json').read_text(encoding='utf-8'))
        if not isinstance(state.get('cookies'), list) or not state['cookies']:
            raise server.UpdateError('Existing KU52 browser state is empty')
        command([APP / '.venv/bin/python', '-c', 'from playwright.async_api import async_playwright'], capture=True)
        for name in ('worker.py', 'configure.py', SERVICE, TIMER):
            server.regular(self.root / 'member-sync' / name)
        for name in ('session_auth.py', 'authctl.py'):
            if (self.root / 'member-sync' / name).exists():
                server.regular(self.root / 'member-sync' / name)
                server.no_links(APP / name)

    def save_and_pause(self):
        self.was_enabled = subprocess.run(['systemctl', 'is-enabled', '--quiet', TIMER], capture_output=True).returncode == 0
        self.was_active = subprocess.run(['systemctl', 'is-active', '--quiet', TIMER], capture_output=True).returncode == 0
        server.no_links(BACKUPS)
        self.backup = BACKUPS / dt.datetime.now().strftime('%Y%m%d-%H%M%S-%f')
        self.backup.mkdir(parents=True, mode=0o700)
        files = [APP / 'worker.py', UNITS / SERVICE, UNITS / TIMER, self.updater.environment, PRIVATE / 'config.json']
        for name in ('session_auth.py', 'authctl.py'):
            if (self.root / 'member-sync' / name).exists():
                if (APP / name).exists():
                    files.append(APP / name)
                else:
                    self.created.append(APP / name)
        for number, path in enumerate(files):
            destination = self.backup / str(number)
            server.atomic_copy(path, destination, 0o600)
            self.saved.append((path, destination, path.stat().st_mode & 0o777))
        (self.backup / 'files.json').write_text(json.dumps([str(path) for path in files], indent=2) + '\n', encoding='utf-8')
        self.paused = True
        command(['systemctl', 'stop', TIMER])
        command(['systemctl', 'stop', SERVICE], timeout=120)
        print('DAILY_SYNC_BACKUP=' + str(self.backup), flush=True)

    def restore(self):
        if not self.paused:
            return
        command(['systemctl', 'stop', TIMER])
        command(['systemctl', 'stop', SERVICE], timeout=120)
        recovery_pending = False
        if not self.updater.complete and getattr(self.updater, 'migration_started', False):
            try:
                recovery_pending = self.updater.schema_before != self.updater.schema()
            except Exception:
                recovery_pending = True
        keep_new_configuration = self.updater.complete or recovery_pending
        for path, backup, mode in reversed(self.saved):
            # A successfully published Java still uses the new environment. Its token and
            # worker config are unchanged. Also retain the recovery configuration if a
            # schema change prevents the server updater from restarting the previous JAR.
            if keep_new_configuration and path in (self.updater.environment, PRIVATE / 'config.json'):
                continue
            server.atomic_copy(backup, path, mode)
        for path in self.created:
            path.unlink(missing_ok=True)
        command(['systemctl', 'daemon-reload'])
        if self.was_enabled:
            command(['systemctl', 'enable', TIMER])
        else:
            command(['systemctl', 'disable', TIMER])
        if self.was_active and not recovery_pending:
            command(['systemctl', 'start', TIMER])
        print('Previous worker configuration restored. Backup: ' + str(self.backup), file=sys.stderr)
        if recovery_pending:
            print('Timer remains stopped until Java/schema recovery is completed.', file=sys.stderr)

    def publish_worker(self):
        server.atomic_copy(self.root / 'member-sync/worker.py', APP / 'worker.py', 0o600)
        for name in ('session_auth.py', 'authctl.py'):
            if (self.root / 'member-sync' / name).exists():
                server.atomic_copy(self.root / 'member-sync' / name, APP / name, 0o600)
        for unit in (SERVICE, TIMER):
            server.atomic_copy(self.root / 'member-sync' / unit, UNITS / unit, 0o644)
        # Existing browser binaries, virtualenv, session and systemd environment drop-ins
        # remain in place. No apt, pip or browser downloads are performed by this upgrade.
        command(['systemctl', 'daemon-reload'])
        command(['systemctl', 'enable', '--now', TIMER])
        command(['systemctl', 'is-active', '--quiet', TIMER])
        command(['systemctl', 'start', '--no-block', SERVICE])

    def verify_schedule(self):
        # Status is read-only and contains counts, not customer data. Calling the worker
        # here does not use the source login or claim a collection job.
        result = command([APP / '.venv/bin/python', '-B', APP / 'worker.py',
                          '--config', PRIVATE / 'config.json', '--status'], capture=True)
        info = json.loads(result)
        if not info.get('enabled') or info.get('schedule') != 'DAILY' or info.get('dailyTime') != '03:00' or info.get('timezone') != 'Asia/Shanghai':
            raise server.UpdateError('Automatic daily schedule did not activate')
        print('AUTOMATIC_SYNC: daily 03:00 Asia/Shanghai; eligible=' + str(info['eligible']) +
              ' scheduled=' + str(info['scheduled']) + ' due=' + str(info['due']) +
              ' running=' + str(info['running']), flush=True)

    def apply(self):
        self.check()
        try:
            self.save_and_pause()
            command([sys.executable, '-B', self.root / 'member-sync/configure.py', '--daily-time', '03:00'], timeout=60)
            self.updater.apply()
            self.publish_worker()
            self.verify_schedule()
            self.paused = False
            print('SUCCESS: DAILY MEMBER SYNC ' + self.updater.release)
            print('Initial and overdue jobs are processing automatically; no page visit is needed.')
        except BaseException:
            try:
                self.restore()
            except Exception:
                print('Worker recovery needs inspection. Private backup: ' + str(self.backup), file=sys.stderr)
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--site-root', type=Path, default=Path('/opt/1panel/www/sites/mp-admin/index'))
    args = parser.parse_args()
    if sys.platform != 'linux' or os.geteuid() != 0:
        parser.exit(1, 'STOP: run as root on the existing Linux server.\n')
    import fcntl
    def interrupted(number, frame):
        raise server.UpdateError('Daily update interrupted by signal ' + str(number))
    for number in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(number, interrupted)
    try:
        with open('/run/lock/yuhetang-unified-update.lock', 'w') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            os.umask(0o077)
            update = DailyUpdate(Path(__file__).resolve().parent, args.site_root)
            if args.check:
                update.check()
                print('DAILY SYNC PREFLIGHT PASSED; no changes made.')
            else:
                update.apply()
    except Exception as exc:
        detail = str(exc) if isinstance(exc, server.UpdateError) else type(exc).__name__
        parser.exit(1, 'STOP: ' + detail + '\n')


if __name__ == '__main__':
    main()

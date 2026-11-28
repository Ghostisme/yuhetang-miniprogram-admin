"""Check the actual frontend publisher with isolated local directories and mocked HTTPS."""
import contextlib
import hashlib
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('ui_package', ROOT / 'tools/package-admin-ui-update.py')
PACKAGE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PACKAGE)


class PublisherTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='yuhetang-ui-test-')
        self.base = Path(self.temporary.name).resolve()
        self.site = self.base / 'site'
        self.site.mkdir()
        (self.site / 'assets').mkdir()
        (self.site / 'uploads').mkdir()
        (self.site / 'index.html').write_bytes(b'old index')
        (self.site / 'assets/app.js').write_bytes(b'old script')
        (self.site / 'assets/old.js').write_bytes(b'keep old hashed asset')
        (self.site / 'uploads/customer.jpg').write_bytes(b'private upload must be preserved')
        self.payload = {'index.html': b'<script src="/assets/app.js"></script>', 'assets/app.js': b'new script', 'assets/new.css': b'new styles'}
        self.zip_path = self.base / 'frontend.zip'
        manifest = ''.join(f'{hashlib.sha256(data).hexdigest()}  {name}\n' for name, data in self.payload.items()).encode()
        with zipfile.ZipFile(self.zip_path, 'w') as archive:
            for name, data in {**self.payload, 'SHA256SUMS': manifest}.items():
                info = zipfile.ZipInfo(name)
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                archive.writestr(info, data)
        namespace = {'__name__': 'test_publisher'}
        exec(compile(PACKAGE.publisher('20261125-235959', hashlib.sha256(self.zip_path.read_bytes()).hexdigest()), 'publish.py', 'exec'), namespace)
        self.publisher = namespace

    def tearDown(self):
        self.temporary.cleanup()

    def publish(self, verify):
        with contextlib.redirect_stdout(io.StringIO()):
            return self.publisher['publish'](self.site, self.payload, self.base / 'backups', verify)

    def assert_original(self):
        self.assertEqual((self.site / 'index.html').read_bytes(), b'old index')
        self.assertEqual((self.site / 'assets/app.js').read_bytes(), b'old script')

    def test_package_verifies_all_files_and_checksum(self):
        self.assertEqual(self.publisher['read_package'](self.zip_path), self.payload)
        self.zip_path.write_bytes(self.zip_path.read_bytes() + b'tampered')
        with self.assertRaisesRegex(RuntimeError, 'checksum'):
            self.publisher['read_package'](self.zip_path)

    def test_success_backs_up_and_preserves_unrelated_data(self):
        calls = []
        backup = self.publish(lambda files: calls.append(files))
        self.assertEqual(calls[0], {'index.html': b'old index'})
        self.assertEqual(calls[-1]['index.html'], self.payload['index.html'])
        self.assertEqual((backup / 'index.html').read_bytes(), b'old index')
        self.assertEqual((backup / 'assets/app.js').read_bytes(), b'old script')
        self.assertEqual((self.site / 'uploads/customer.jpg').read_bytes(), b'private upload must be preserved')
        self.assertEqual((self.site / 'assets/old.js').read_bytes(), b'keep old hashed asset')

    def test_failed_preflight_makes_no_changes(self):
        def fail(_):
            raise RuntimeError('wrong site')
        with self.assertRaisesRegex(RuntimeError, 'wrong site'):
            self.publish(fail)
        self.assert_original()
        self.assertFalse((self.base / 'backups').exists())

    def test_failed_postflight_restores_original(self):
        calls = 0
        def verify(_):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise RuntimeError('HTTP verification failed')
        with self.assertRaisesRegex(RuntimeError, 'HTTP verification failed'):
            self.publish(verify)
        self.assert_original()
        self.assertTrue(list((self.base / 'backups').glob('*/backup.json')))

    def test_path_outside_site_is_rejected(self):
        self.payload['../outside.txt'] = b'not allowed'
        with self.assertRaisesRegex(RuntimeError, 'leaves the site'):
            self.publish(lambda _: None)
        self.assert_original()
        self.assertFalse((self.base / 'outside.txt').exists())


if __name__ == '__main__':
    unittest.main()

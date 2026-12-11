"""Isolated temporary-site tests. No network, live server, or business data."""
import importlib.util
import hashlib
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('publisher', Path(__file__).with_name('publish-admin-20261109-141610.py'))
publisher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publisher)


class PublishReleaseTests(unittest.TestCase):
    def test_changed_live_baseline_stops_before_writes(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            site = root / 'site'
            site.mkdir()
            (site / 'index.html').write_bytes(b'newer-unrelated-release')
            payload = {'index.html': b'our-merged-release'}
            with patch.object(publisher, 'EXPECTED_BASE_INDEX_SHA256', hashlib.sha256(b'expected-base').hexdigest()):
                with self.assertRaisesRegex(RuntimeError, 'live admin version changed'):
                    publisher.publish(site, payload, root / 'backups', lambda files: self.fail('Must not verify or write'))
            self.assertEqual((site / 'index.html').read_bytes(), b'newer-unrelated-release')
            self.assertFalse((root / 'backups').exists())

    def run_publish(self, old_manifest=True, fail=False, guarded=False):
        with tempfile.TemporaryDirectory() as folder:
            site = (Path(folder) / 'site').resolve()
            site.mkdir()
            old_entry = b'<script src="/assets/old.js"></script>'
            (site / 'index.html').write_bytes(old_entry)
            (site / 'assets').mkdir()
            (site / 'assets/old.js').write_bytes(b'old-code')
            old_version = b'{"version":"old"}'
            if old_manifest:
                (site / 'admin-version.json').write_bytes(old_version)
            payload = {'index.html': b'<script src="/assets/new.js"></script>',
                       'assets/new.js': b'new-code', 'admin-version.json': b'{"version":"new"}'}
            order = []
            original = publisher.atomic_write

            def traced(target, data, mode=0o644):
                original(target, data, mode)
                if target.parent == site or target.parent == site / 'assets':
                    order.append(target.relative_to(site).as_posix())

            verifications = []

            def verify(files):
                verifications.append(files)
                if len(verifications) == 2:
                    self.assertIn('admin-version.json', files)
                    if fail:
                        raise RuntimeError('simulated HTTPS verification failure')

            with patch.object(publisher, 'atomic_write', traced), patch.object(publisher, 'EXPECTED_BASE_INDEX_SHA256', hashlib.sha256(old_entry).hexdigest() if guarded else None):
                if fail:
                    with self.assertRaisesRegex(RuntimeError, 'simulated HTTPS'):
                        publisher.publish(site, payload, Path(folder) / 'backups', verify)
                else:
                    publisher.publish(site, payload, Path(folder) / 'backups', verify)
            self.assertEqual(order[:3], ['assets/new.js', 'index.html', 'admin-version.json'])
            self.assertEqual((site / 'assets/old.js').read_bytes(), b'old-code')
            if fail:
                self.assertEqual((site / 'index.html').read_bytes(), old_entry)
                self.assertEqual((site / 'admin-version.json').exists(), old_manifest)
                if old_manifest:
                    self.assertEqual((site / 'admin-version.json').read_bytes(), old_version)
            else:
                for name, data in payload.items():
                    self.assertEqual((site / name).read_bytes(), data)

    def test_publish_version_last_and_keep_old_assets(self):
        self.run_publish()

    def test_expected_live_baseline_allows_publish(self):
        self.run_publish(guarded=True)

    def test_rollback_restores_previous_version(self):
        self.run_publish(fail=True)

    def test_rollback_first_install_removes_new_version(self):
        self.run_publish(old_manifest=False, fail=True)


if __name__ == '__main__':
    unittest.main()

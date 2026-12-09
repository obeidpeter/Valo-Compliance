import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from recovery_archive import ArchiveError
from replit_source import prepare, verify_source, RECEIPT, PROFILE, PROFILES, sha256


class ReplitExportTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.repo = Path(temp.name) / 'repo'
        self.repo.mkdir()
        self.export = self.repo.parent / 'release'
        for name, value in {PROFILE: 'production profile', '.replit': 'development profile',
                            'package.json': '{}', 'artifacts/valo/package.json': '{}',
                            'scripts/ops/main.py': 'reviewed code',
                            'lib/db/drizzle/meta/_journal.json': '{}',
                            'lib/db/drizzle/meta/0000_snapshot.json': '{"drizzleKitOnly":true}',
                            'artifacts/valo/.replit-artifact/artifact.toml': 'development workflow',
                            '.agents/notes.md': 'development notes'}.items():
            path = self.repo / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(value)
        self.git('init', '--quiet')
        self.git('add', '.')
        self.git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c',
                 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'fixture')
        self.sha = self.git('rev-parse', 'HEAD').strip()
        (self.repo / '.env').write_text('test secret')
        (self.repo / 'scripts/ops/main.py').write_text('dirty working copy')
        self.pin = prepare(self.repo, self.sha, self.export)['VALO_RELEASE_SOURCE_SHA256']

    def git(self, *args):
        return subprocess.check_output(['git', *args], cwd=self.repo, text=True)

    def check(self):
        return verify_source(self.export, self.sha, self.pin)

    def test_exports_only_commit_and_activates_release_profile(self):
        self.assertEqual((self.export / '.replit').read_text(), 'production profile')
        self.assertEqual((self.export / 'scripts/ops/main.py').read_text(), 'reviewed code')
        for name in ('.git', '.env', '.agents', 'artifacts/valo/.replit-artifact',
                     'lib/db/drizzle/meta/0000_snapshot.json'):
            self.assertFalse((self.export / name).exists())
        self.assertTrue((self.export / 'lib/db/drizzle/meta/_journal.json').is_file())
        second = prepare(self.repo, self.sha, self.repo.parent / 'again')
        self.assertEqual(second['VALO_RELEASE_SOURCE_SHA256'], self.pin)
        with self.assertRaises(ArchiveError):
            prepare(self.repo, self.sha, self.export)
        self.assertEqual(self.check(), 6)

    def test_rejects_wrong_receipt_and_commit(self):
        with self.assertRaises(ArchiveError):
            verify_source(self.export, 'e' * 40, self.pin)
        path = self.export / RECEIPT
        data = json.loads(path.read_bytes())
        data['files'].pop('scripts/ops/main.py')
        path.write_text(json.dumps(data))
        with self.assertRaisesRegex(ArchiveError, 'DIGEST_MISMATCH'):
            self.check()

    def test_autoscale_uses_its_reviewed_profile_and_its_own_pin(self):
        autoscale = self.repo / PROFILES['autoscale']
        autoscale.write_text('autoscale profile')
        self.git('add', PROFILES['autoscale'])
        self.git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c',
                 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'autoscale profile')
        sha = self.git('rev-parse', 'HEAD').strip()
        web = self.repo.parent / 'web'
        vm = self.repo.parent / 'vm'
        web_pin = prepare(self.repo, sha, web, 'autoscale')['VALO_RELEASE_SOURCE_SHA256']
        vm_pin = prepare(self.repo, sha, vm)['VALO_RELEASE_SOURCE_SHA256']
        self.assertNotEqual(web_pin, vm_pin)
        self.assertEqual((web / '.replit').read_text(), 'autoscale profile')
        self.assertEqual(verify_source(web, sha, web_pin), 7)
        with self.assertRaisesRegex(ArchiveError, 'DIGEST_MISMATCH'):
            verify_source(web, sha, vm_pin)
        receipt = web / RECEIPT
        data = json.loads(receipt.read_bytes())
        data.pop('profile')
        receipt.write_text(json.dumps(data))
        with self.assertRaisesRegex(ArchiveError, 'PROFILE_REQUIRED'):
            verify_source(web, sha, sha256(receipt.read_bytes()))

    def test_autoscale_requires_a_profile_in_the_selected_commit(self):
        with self.assertRaisesRegex(ArchiveError, 'PROFILE_REQUIRED'):
            prepare(self.repo, self.sha, self.repo.parent / 'web', 'autoscale')

    def test_detects_changed_missing_and_extra_files(self):
        path = self.export / 'scripts/ops/main.py'
        path.write_text('other code')
        with self.assertRaisesRegex(ArchiveError, 'FILE_CHANGED'):
            self.check()
        path.unlink()
        with self.assertRaisesRegex(ArchiveError, 'FILES_MISSING'):
            self.check()
        path.write_text('reviewed code')
        (self.export / '.env').write_text('bogus')
        with self.assertRaisesRegex(ArchiveError, 'UNEXPECTED_SOURCE_FILE'):
            self.check()

    def test_provider_storage_is_a_pinned_part_of_the_project_profile(self):
        bucket = 'replit-objstore-00000000-0000-4000-8000-000000000001'
        target = self.repo.parent / 'storage'
        pin = prepare(self.repo, self.sha, target, bucket=bucket)['VALO_RELEASE_SOURCE_SHA256']
        configuration = target / '.replit'
        self.assertIn(f'defaultBucketID = "{bucket}"', configuration.read_text())
        self.assertNotEqual(pin, self.pin)
        verify_source(target, self.sha, pin)
        configuration.write_bytes(configuration.read_bytes().replace(b'000001', b'000002'))
        with self.assertRaisesRegex(ArchiveError, 'SOURCE_FILE_CHANGED'):
            verify_source(target, self.sha, pin)
        with self.assertRaisesRegex(ArchiveError, 'BUCKET_ID_INVALID'):
            prepare(self.repo, self.sha, self.repo.parent / 'invalid', bucket='bad\n[deployment]')

    def test_build_outputs_allowed_only_in_known_directories(self):
        for directory in ('artifacts/valo/.next', 'artifacts/api-server/dist', 'node_modules',
                          'artifacts/valo/node_modules', 'scripts/ops/__pycache__'):
            folder = self.export / directory
            folder.mkdir(parents=True)
            (folder / 'generated').write_text('output')
        self.assertEqual(self.check(), 6)
        bad = self.export / 'docs/node_modules'
        bad.mkdir(parents=True)
        (bad / 'unexpected').write_text('extra')
        with self.assertRaisesRegex(ArchiveError, 'UNEXPECTED_SOURCE_FILE'):
            self.check()


if __name__ == '__main__':
    unittest.main()

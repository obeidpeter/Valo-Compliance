"""Synthetic files only. Never print names or contents when refusing a candidate."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from template_guard import ARCHIVE, FOLDER, clean, index_entries, name_blocked, private_content


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/ops/template_guard.py"


class GuardTests(unittest.TestCase):
    @unittest.skipUnless((ROOT / ".git").exists(), "source archive without a Git index")
    def test_public_index(self):
        self.assertTrue(clean(index_entries()), "Keep new and revised masters outside the public checkout")

    def test_archived_blobs_are_pinned_by_path_and_content(self):
        for path in ARCHIVE:
            self.assertFalse(clean([((FOLDER + path).encode(), b"0" * 40)]))
        for path in ("sub/.valo-private/notes", "private-templates/example", "copies/premium-masters/item",
                     "other/word.docm", "outside/word.docx", "public/book.xlsx", "public/test.pdf",
                     "docs/content-candidates/source-evidence/extra.pdf", "uploads/premium-draft.txt"):
            self.assertTrue(name_blocked(path))

    def test_disguised_uploads_and_public_catalogue(self):
        for body in (b"PK\x03\x04sample", b"%PDF-1.7", b"{\\rtf1", b"VALO_PRIVATE_TEMPLATE",
                     "## TPL-41 — Synthetic sample".encode("utf-16"), b"### TPL-52: Synthetic",
                     json.dumps(dict(kind="premium_template", formText="Synthetic")).encode()):
            self.assertTrue(private_content(body))
        self.assertFalse(private_content(b'See TPL-41. {"kind":"premium_template","title":"Example"}'))


class LocalGitTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
                        GIT_AUTHOR_NAME="Example", GIT_COMMITTER_NAME="Example",
                        GIT_AUTHOR_EMAIL="example@example.test", GIT_COMMITTER_EMAIL="example@example.test")
        self.git("init", "-q", "--object-format=sha1")
        (self.root / ".gitignore").write_bytes((ROOT / ".gitignore").read_bytes())
        self.git("add", ".gitignore")
        self.git("commit", "-qm", "Baseline")
        self.base = self.git("rev-parse", "HEAD")
        self.git("update-ref", "refs/remotes/origin/base", self.base)

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root, env=self.env, text=True).strip()

    def check(self, expected, old=None):
        args, refs = ["index"], ""
        if old is not None:
            args = ["pre-push", "origin"]
            refs = f"refs/heads/test {self.git('rev-parse', 'HEAD')} refs/heads/test {old}\n"
        out = subprocess.run([sys.executable, "-B", str(SCRIPT), *args], input=refs, capture_output=True,
                             text=True, env=self.env, cwd=self.root)
        self.assertEqual(out.returncode, expected, out.stderr)
        if expected:
            self.assertIn("Upload blocked", out.stderr)
        self.assertNotIn("confidential", out.stderr + out.stdout)

    def test_forced_staging_uses_index_and_refuses_a_later_deleted_upload(self):
        path = self.root / "confidential.DoCx"
        path.write_bytes(b"confidential synthetic upload")
        self.assertEqual(self.git("check-ignore", path.name), path.name)
        self.git("add", "-f", path.name)
        self.check(1)
        self.git("commit", "-qm", "Add synthetic file")
        self.git("rm", "-q", path.name)
        self.git("commit", "-qm", "Remove synthetic file")
        self.check(0)
        for ref in (self.base, "0" * 40):
            self.check(1, ref)

    def test_index_differs_from_working_copy_and_clean_push_passes(self):
        path = self.root / "example.txt"
        path.write_bytes(b"## TPL-51 - confidential example")
        self.git("add", path.name)
        path.write_bytes(b"Public metadata")
        self.check(1)
        self.git("add", path.name)
        self.check(0)
        self.git("commit", "-qm", "Add metadata")
        self.check(0, self.base)
        self.check(0, "0" * 40)

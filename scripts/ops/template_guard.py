"""Check the Git index or outgoing commits before exposing template masters. No network calls."""

from pathlib import PurePosixPath
import os
import re
import subprocess
import sys


# The archived candidates are already public. Only these exact Git blobs in these locations pass.
# The sole PDF is an archived public source. Adding another exception requires a code review.
ARCHIVE = {
    "additional-template-candidates-a.md": "65b3bc8157cc4ec30f8b93ab7ee0df83f4e67e52",
    "additional-template-candidates-b.md": "2d52ee7ed5d7df1260d11e034dcde0edb15d3b18",
    "commercial-template-candidates.md": "a9ed59eb91ace4855c56399ae0eba8b40f4be4c2",
    "employment-template-candidates.md": "27baeb54255f78564862b0dea4cfdce0f01e671c",
    "governance-safety-template-candidates.md": "961e5419fda3bd11a8a48422d3a14cd7f11003b8",
    "operational-template-candidates.md": "003032e5311afe10b274e07716f9978fd8a3b08b",
    "operational-template-revisions.md": "b73a980cdc991aa0f79ecc2bb5430db946ed0371",
    "privacy-template-candidates.md": "e319e7d8c1e40d1efe79cc0faa8d3dcf9439b5ff",
    "source-evidence/nafdac_cap_f33.pdf": "9bbe0f5e9136ef5118cd089d60a7ee113e5f93bf",
}
FOLDER = "docs/content-candidates/"
PRIVATE = {"private-templates", "premium-masters", ".valo-private"}
FORMATS = re.compile(r"\.(?:doc[xm]?|dot[xm]?|o[dt][ts]|rtf|xls[xmb]?|xlt[xm]?|pages|pdf|zip|7z|rar)$")
MASTER = re.compile(rb"^[ \t]*(?:#{1,6}[ \t]+TPL-\d+[ \t]*(?:[-:]|\xe2\x80[\x93\x94])|VALO_PRIVATE_TEMPLATE\b)", re.I | re.M)
SIGNATURES = (b"PK\x03\x04", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", b"{\\rtf", b"7z\xbc\xaf\x27\x1c", b"Rar!\x1a\x07")
LOCAL = dict(os.environ, GIT_NO_LAZY_FETCH="1", GIT_ALLOW_PROTOCOL="", GIT_NO_REPLACE_OBJECTS="1")


def git(*args):
    return subprocess.check_output(["git", *args], env=LOCAL, stderr=subprocess.DEVNULL)


def index_entries():
    for entry in git("ls-files", "--stage", "-z").split(b"\0"):
        if entry:
            meta, path = entry.split(b"\t", 1)
            mode, oid, stage = meta.split()
            if stage != b"0":
                raise ValueError("unmerged index")
            if mode != b"160000":
                yield path, oid


def outgoing(remote, refs):
    # Each record is the destination path and blob in an individual commit, including merges.
    # Comparing just two endpoints would miss an upload deleted later on the same branch.
    for line in refs:
        _, local, _, old = line.split()
        if not all(re.fullmatch(r"[0-9a-f]{40}", value) for value in (local, old)):
            raise ValueError("unexpected ref")
        if local == "0" * 40:
            continue
        if old == "0" * 40:
            if not re.fullmatch(r"[\w./-]+", remote):
                raise ValueError("push via a named remote")
            exclude = ["--not", "--remotes=" + remote]
        else:
            exclude = ["^" + old]
        entries = git("log", "--raw", "--no-abbrev", "--root", "--diff-merges=first-parent",
                      "--no-renames", "--diff-filter=AMT", "--format=", "-z", local, *exclude, "--")
        fields = iter(entries.rstrip(b"\0").split(b"\0"))
        for record in fields:
            if not record:
                continue
            _, mode, _, oid, _ = record.split()
            path = next(fields, None)
            if not path:
                raise ValueError("incomplete diff")
            if mode != b"160000":
                yield path, oid


def name_blocked(path):
    parts = PurePosixPath(path).parts
    if PRIVATE.intersection(parts) or FORMATS.search(path):
        return True
    if path.startswith(FOLDER) and re.search(r"template|premium|(?:^|[/_. -])tpl[-_ ]?\d+", path[len(FOLDER):]):
        return True
    return bool(re.search(r"(?:private|premium)[-_ ](?:template|master|draft)", path)
                and path.endswith((".md", ".mdx", ".txt", ".json", ".html", ".csv", ".xml")))


def private_content(data):
    if data.startswith(SIGNATURES) or re.search(rb"(?m)^[ \t]*%PDF-", data[:1024]):
        return True
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        data = data.decode("utf-16", "replace").encode()
    data = data.removeprefix(b"\xef\xbb\xbf")
    if MASTER.search(data):
        return True
    # A captured draft request can include private wording even if the binary was removed.
    return bool(re.search(rb'"kind"\s*:\s*"premium_template"', data)
                and re.search(rb'"(?:formText|fileBase64|contentBase64|base64)"\s*:\s*"[^"]', data))


def clean(entries):
    blobs = set()
    for raw, oid in entries:
        name = raw.decode("utf-8", "surrogateescape")
        if name.startswith(FOLDER) and name[len(FOLDER):] in ARCHIVE:
            if ARCHIVE[name[len(FOLDER):]] != oid.decode("ascii"):
                return False
        elif name_blocked(name.casefold().replace("\\", "/")):
            return False
        else:
            blobs.add(oid)
    with subprocess.Popen(["git", "cat-file", "--batch"], env=LOCAL,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
        try:
            for oid in blobs:
                proc.stdin.write(oid + b"\n")
                proc.stdin.flush()
                actual, kind, size = proc.stdout.readline().split()
                # Fail closed on uninspectable blobs. Current public sources are each under 1 MiB.
                if actual != oid or kind != b"blob" or int(size) > 8 * 1024 * 1024:
                    return False
                data = proc.stdout.read(int(size))
                if proc.stdout.read(1) != b"\n" or private_content(data):
                    return False
        finally:
            proc.stdin.close()
            proc.stdout.close()
    return proc.returncode == 0


def main(args):
    try:
        if args == ["index"]:
            entries = index_entries()
        elif len(args) == 2 and args[0] == "pre-push":
            entries = outgoing(args[1], sys.stdin)
        else:
            raise ValueError("unexpected arguments")
        if clean(entries):
            return 0
        print("Upload blocked. Keep template masters outside Git. Check the staged files and every outgoing commit.", file=sys.stderr)
    except (OSError, ValueError, subprocess.SubprocessError):
        print("Template check incomplete. Verify the Git checkout and named remote before sharing.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

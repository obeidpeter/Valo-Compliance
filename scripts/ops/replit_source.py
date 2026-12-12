"""Export a reviewed commit with the selected Replit deployment profile and verify it without Git."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import tarfile
import tempfile

from recovery_archive import ArchiveError, require


RECEIPT = '.valo-release-source.json'
PROFILE = 'deploy/replit/reserved-vm.toml'
PROFILES = {'reserved-vm': PROFILE, 'autoscale': 'deploy/replit/autoscale.toml'}
SOURCE_DIRS = {'artifacts', 'lib', 'scripts', 'docs', 'deploy'}
ROOT_FILES = {'.gitignore', '.node-version', '.npmrc', '.replitignore', 'package.json',
              'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json', 'tsconfig.base.json'}
BUILD_DIRS = {'artifacts/valo/.next', 'artifacts/api-server/dist', 'scripts/ops/__pycache__'}


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def safe_name(name):
    path = PurePosixPath(name)
    return (not path.is_absolute() and path.as_posix() == name and
            not any(p in {'.', '..', ''} or ':' in p or '\\' in p for p in path.parts))


def included(name):
    path = PurePosixPath(name)
    parts = path.parts
    if path.parent.as_posix() == 'lib/db/drizzle/meta' and path.name.endswith('_snapshot.json'):
        return False
    return (name in ROOT_FILES or parts[0] in SOURCE_DIRS) and not any(
        p in {'.replit-artifact', '.git', 'generated-artifacts', 'node_modules', '.next',
              '__pycache__', 'dist', '.env'} or p.startswith('.env.') for p in parts)


def project_profile(profile_bytes, bucket):
    if bucket is None:
        return profile_bytes
    require(re.fullmatch(r'replit-objstore-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', bucket),
            'REPLIT_STORAGE_BUCKET_ID_INVALID')
    return profile_bytes.rstrip(b'\n') + f'\n\n[objectStorage]\ndefaultBucketID = "{bucket}"\n'.encode()


def verify_source(root, sha, trusted_receipt_digest):
    root = Path(root).resolve()
    receipt = root / RECEIPT
    require(re.fullmatch('[0-9a-f]{40}', sha or '') and re.fullmatch('[0-9a-f]{64}', trusted_receipt_digest or ''),
            'EXPECTED_SOURCE_PINS_REQUIRED')
    require(receipt.is_file() and not receipt.is_symlink(), 'SOURCE_RECEIPT_MISSING')
    raw = receipt.read_bytes()
    require(sha256(raw) == trusted_receipt_digest, 'SOURCE_RECEIPT_DIGEST_MISMATCH')
    data = json.loads(raw)
    require(data['version'] == 1 and data['releaseSha'] == sha, 'SOURCE_COMMIT_MISMATCH')
    expected = data['files']
    # Receipts written before Autoscale always used the Reserved VM profile.
    profile = PROFILES.get(data.get('profile', 'reserved-vm'))
    require(profile is not None and profile in expected and '.replit' in expected,
            'REPLIT_RELEASE_PROFILE_REQUIRED')
    profile_path = root / profile
    require(profile_path.is_file() and not profile_path.is_symlink(), 'REPLIT_RELEASE_PROFILE_REQUIRED')
    base_config = profile_path.read_bytes()
    require(sha256(base_config) == expected[profile] and
            sha256(project_profile(base_config, data.get('defaultBucketID'))) == expected['.replit'],
            'REPLIT_RELEASE_PROFILE_REQUIRED')
    dependency_dirs = {(PurePosixPath(p).parent / 'node_modules').as_posix() for p in expected
                       if PurePosixPath(p).name == 'package.json'}
    skipped = BUILD_DIRS | dependency_dirs | {'.git', '.local', '.cache'}
    to_hash = []
    seen = set()
    for folder, dirs, names in os.walk(root):
        here = Path(folder)
        for dirname in list(dirs):
            path = here / dirname
            require(not path.is_symlink(), 'UNEXPECTED_SOURCE_LINK')
            if path.relative_to(root).as_posix() in skipped:
                dirs.remove(dirname)
        for name in names:
            path = here / name
            rel = path.relative_to(root).as_posix()
            if rel == RECEIPT:
                continue
            require(not path.is_symlink() and path.is_file() and rel in expected, 'UNEXPECTED_SOURCE_FILE: ' + rel)
            to_hash.append((rel, path))
            seen.add(rel)
    from concurrent.futures import ThreadPoolExecutor
    def digest_file(entry):
        rel, path = entry
        with path.open('rb') as handle:
            return rel, hashlib.file_digest(handle, 'sha256').hexdigest()
    with ThreadPoolExecutor(max_workers=8) as pool:
        for rel, actual in pool.map(digest_file, to_hash):
            require(actual == expected[rel], 'SOURCE_FILE_CHANGED: ' + rel)
    require(seen == set(expected), 'SOURCE_FILES_MISSING: ' + ', '.join(sorted(set(expected) - seen)[:3]))
    return len(seen)


def prepare(repo, sha, destination, profile='reserved-vm', bucket=None):
    require(profile in PROFILES, 'UNKNOWN_REPLIT_DEPLOYMENT_PROFILE')
    require(re.fullmatch('[0-9a-f]{40}', sha or ''), 'FULL_COMMIT_REQUIRED')
    repo, destination = Path(repo).resolve(), Path(destination).absolute()
    require(not destination.exists() and not destination.is_symlink(), 'NEW_OUTPUT_DIRECTORY_REQUIRED')
    git = ['git', '-C', str(repo)]
    commit = subprocess.check_output([*git, 'rev-parse', '--verify', sha + '^{commit}'], text=True).strip()
    require(commit == sha, 'COMMIT_MISMATCH')
    with tempfile.TemporaryDirectory(dir=destination.parent) as staging:
        root = Path(staging) / 'release'
        root.mkdir()
        hashes = {}
        with tempfile.TemporaryFile() as archive:
            subprocess.run([*git, 'archive', '--format=tar', sha], stdout=archive, check=True)
            archive.seek(0)
            with tarfile.open(fileobj=archive, mode='r:') as tree:
                for member in tree:
                    if member.isdir():
                        continue
                    name = member.name
                    require(safe_name(name), 'INVALID_ARCHIVE_PATH')
                    if not included(name):
                        continue
                    require(member.isfile() and name not in hashes, 'UNSUPPORTED_ARCHIVE_ENTRY')
                    body = tree.extractfile(member).read()
                    paths = [name, '.replit'] if name == PROFILES[profile] else [name]
                    for rel in paths:
                        target = root / rel
                        target.parent.mkdir(parents=True, exist_ok=True)
                        output = project_profile(body, bucket) if rel == '.replit' else body
                        target.write_bytes(output)
                        if member.mode & 0o111:
                            target.chmod(0o755)
                        hashes[rel] = sha256(output)
        receipt = {'version': 1, 'releaseSha': sha, 'files': hashes}
        if profile != 'reserved-vm':
            receipt['profile'] = profile
        if bucket is not None:
            receipt['defaultBucketID'] = bucket
        raw = (json.dumps(receipt, sort_keys=True, separators=(',', ':')) + '\n').encode()
        (root / RECEIPT).write_bytes(raw)
        pin = sha256(raw)
        count = verify_source(root, sha, pin)
        require(not destination.exists() and not destination.is_symlink(), 'NEW_OUTPUT_DIRECTORY_REQUIRED')
        root.rename(destination)
    return {'VALO_RELEASE_SHA': sha, 'VALO_RELEASE_SOURCE_SHA256': pin, 'files': count}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    export = commands.add_parser('prepare')
    export.add_argument('--profile', choices=PROFILES, default='reserved-vm')
    export.add_argument('--default-bucket', help='Pin the existing Replit App Storage bucket in the release configuration')
    for name in ('repo', 'sha', 'destination'):
        export.add_argument(name)
    check = commands.add_parser('check')
    for name in ('root', 'sha', 'receipt_sha256'):
        check.add_argument(name)
    args = parser.parse_args()
    try:
        if args.command == 'prepare':
            result = prepare(args.repo, args.sha, args.destination, args.profile, args.default_bucket)
        else:
            result = {'filesVerified': verify_source(args.root, args.sha, args.receipt_sha256)}
        print(json.dumps(result))
    except (ArchiveError, OSError, ValueError, KeyError, subprocess.CalledProcessError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)

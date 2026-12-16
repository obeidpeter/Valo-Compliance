"""Pin built server, web app and supervisor files; deployment startup needs no .git directory."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from recovery_archive import require


WEB_BUILD = 'artifacts/valo/.next'
# Next.js's build cache: `next start` does not need it to serve, and may write to it.
WEB_BUILD_UNPINNED = {'cache'}
# The repository's documents, which the API reads at run time: the publication policies and the files beside
# them, against which the catalogue and the library check each released version
# (docs/architecture/launch-profiles.md, slice 2c).
DOCUMENTS = 'docs'


def _file_sha256(path):
    with path.open('rb') as handle:
        return hashlib.file_digest(handle, 'sha256').hexdigest()


def tree_digest(top, unpinned=frozenset()):
    """One digest of a folder's files: each file's path within the folder and the SHA-256 of its bytes, in
    path order, apart from the named folders directly in it. A linked file or folder refuses."""
    discovered = []
    for folder, folders, names in os.walk(top):
        here = Path(folder)
        if here == top: folders[:] = [name for name in folders if name not in unpinned]
        for name in folders: require(not (here / name).is_symlink(), 'RELEASE_FILE_INVALID')
        for name in names:
            path = here / name
            require(path.is_file() and not path.is_symlink(), 'RELEASE_FILE_INVALID')
            discovered.append((path.relative_to(top).as_posix(), path))
    with ThreadPoolExecutor(max_workers=8) as pool:
        digests = list(pool.map(lambda entry: (entry[0], _file_sha256(entry[1])), discovered))
    return hashlib.sha256(''.join(f'{name}\0{digest}\n' for name, digest in sorted(digests)).encode()).hexdigest()


def web_build_digest(root):
    """One digest of the web app's compiled build, apart from the build cache."""
    build = root / WEB_BUILD
    require(build.is_dir() and not build.is_symlink() and (build / 'BUILD_ID').is_file(), 'BUILT_RELEASE_REQUIRED')
    return tree_digest(build, WEB_BUILD_UNPINNED)


def documents_digest(root):
    """One digest of the repository's documents, which the API reads at run time."""
    documents = root / DOCUMENTS
    require(documents.is_dir() and not documents.is_symlink() and
            (documents / 'specification/master-execution-prompt.txt').is_file(), 'BUILT_RELEASE_REQUIRED')
    return tree_digest(documents)


def files(root):
    # The release's migrations, which its migration command applies (docs/architecture/packaging.md, slice
    # 3), and the reviewed queue SQL beside them.
    migrations = root / 'lib/db/drizzle'
    require((migrations / 'meta/_journal.json').is_file() and (migrations / 'pg-boss-development.sql').is_file(), 'BUILT_RELEASE_REQUIRED')
    paths = [*sorted((root / 'artifacts/api-server/dist').glob('*.mjs')),
             *sorted((root / 'scripts/ops').glob('*.py')), *sorted((root / 'scripts/ops').glob('*.mjs')),
             root / 'pnpm-lock.yaml', *sorted(migrations.glob('*.sql')), migrations / 'meta/_journal.json']
    require(all((root / 'artifacts/api-server/dist' / name).is_file() for name in
                ('index.mjs', 'export-worker.mjs', 'export-supervisor.mjs', 'production-preflight.mjs')), 'BUILT_RELEASE_REQUIRED')
    require(all(p.is_file() and not p.is_symlink() and p.resolve().is_relative_to(root) for p in paths), 'RELEASE_FILE_INVALID')
    with ThreadPoolExecutor(max_workers=8) as pool:
        pinned_digests = list(pool.map(_file_sha256, paths))
    pinned = {p.relative_to(root).as_posix(): digest for p, digest in zip(paths, pinned_digests)}
    # The web app's build and the documents the API reads, each as one digest of its files, beside the files
    # the API and the worker run.
    return {**pinned, WEB_BUILD: web_build_digest(root), DOCUMENTS: documents_digest(root)}


def verify(root, sha):
    path = root / 'artifacts/api-server/dist/release.json'
    require(path.is_file() and not path.is_symlink() and path.stat().st_size < 1_000_000, 'RELEASE_MANIFEST_REQUIRED')
    data = json.loads(path.read_text())
    require(set(data) == {'version', 'releaseSha', 'files'} and data['version'] == 1 and
            re.fullmatch(r'[a-f0-9]{40}', sha) and data['releaseSha'] == sha and data['files'] == files(root), 'RELEASE_MANIFEST_MISMATCH')


def record_verified_build(root, sha):
    """Record outputs after the caller has verified the reviewed source checkout or export."""
    root = Path(root).resolve()
    require(re.fullmatch(r'[a-f0-9]{40}', sha or ''), 'RELEASE_SHA_REQUIRED')
    require(not (root / 'generated-artifacts').exists(), 'CLEAN_PRODUCTION_APP_REQUIRED')
    target = root / 'artifacts/api-server/dist/release.json'
    require(not target.is_symlink(), 'RELEASE_FILE_INVALID')
    data = {'version': 1, 'releaseSha': sha, 'files': files(root)}
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=target.parent, delete=False) as tmp:
        tmp_path = Path(tmp.name)
        json.dump(data, tmp, sort_keys=True)
    try:
        tmp_path.replace(target)
        verify(root, sha)
    finally:
        tmp_path.unlink(missing_ok=True)
    return len(data['files'])


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 2, 'RELEASE_ROOT_REQUIRED')
        root = Path(sys.argv[1]).resolve()
        # A clean release checkout, not the development workspace with native overrides.
        result = subprocess.run(['git', 'status', '--porcelain', '--untracked-files=no'], cwd=root, capture_output=True, timeout=10)
        require(result.returncode == 0 and not result.stdout, 'CLEAN_RELEASE_CHECKOUT_REQUIRED')
        result = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=root, capture_output=True, timeout=10)
        sha = result.stdout.decode().strip()
        require(result.returncode == 0 and re.fullmatch(r'[a-f0-9]{40}', sha), 'RELEASE_SHA_REQUIRED')
        print(json.dumps({'releaseSha': sha, 'filesPinned': record_verified_build(root, sha)}))
    except Exception:
        print('RELEASE_MANIFEST_FAILED', file=sys.stderr)
        sys.exit(1)

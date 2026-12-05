import json
from pathlib import Path
import tempfile
import unittest
from release_manifest import files, verify


def documents(root):
    """The documents a synthetic release carries: the API reads them at run time."""
    prompt=root/'docs/specification/master-execution-prompt.txt';prompt.parent.mkdir(parents=True)
    prompt.write_text('synthetic prompt')
    policy=root/'docs/valo/policies/guidance-publication-policy.md';policy.parent.mkdir(parents=True)
    policy.write_text('synthetic policy')
    return prompt,policy


def release(root):
    """A synthetic release without its documents."""
    dist=root/'artifacts/api-server/dist';dist.mkdir(parents=True)
    for name in ('index.mjs','export-worker.mjs','export-supervisor.mjs','production-preflight.mjs'): (dist/name).write_text('synthetic')
    (root/'scripts/ops').mkdir(parents=True);(root/'pnpm-lock.yaml').write_text('frozen')
    sql=root/'lib/db/drizzle/pg-boss-development.sql';sql.parent.mkdir(parents=True);sql.write_text('pinned queue')
    (sql.parent/'meta').mkdir();(sql.parent/'meta/_journal.json').write_text('{"entries":[]}')
    build=root/'artifacts/valo/.next';(build/'server/app').mkdir(parents=True)
    (build/'BUILD_ID').write_text('synthetic');(build/'server/app/page.js').write_text('synthetic page')
    return dist


class ReleaseManifestTest(unittest.TestCase):
    def test_gitless_release_rejects_changed_missing_and_added_executables(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory).resolve();dist=root/'artifacts/api-server/dist';dist.mkdir(parents=True)
            ops=root/'scripts/ops';ops.mkdir(parents=True)
            for name in ('index.mjs','export-worker.mjs','export-supervisor.mjs','production-preflight.mjs'): (dist/name).write_text('synthetic')
            (ops/'runtime_host.py').write_text('synthetic');(root/'pnpm-lock.yaml').write_text('frozen')
            (ops/'export_retention_contract.mjs').write_text('synthetic recovery helper')
            sql=root/'lib/db/drizzle/pg-boss-development.sql';sql.parent.mkdir(parents=True);sql.write_text('pinned queue')
            (sql.parent/'meta').mkdir();(sql.parent/'meta/_journal.json').write_text('{"entries":[]}')
            migration=sql.parent/'0000_synthetic.sql';migration.write_text('create table synthetic (id int);')
            build=root/'artifacts/valo/.next';(build/'server/app').mkdir(parents=True);(build/'static').mkdir()
            (build/'BUILD_ID').write_text('synthetic');(build/'server/app/page.js').write_text('synthetic page')
            documents(root)
            sha='a'*40
            (dist/'release.json').write_text(json.dumps({'version':1,'releaseSha':sha,'files':files(root)}))
            verify(root,sha)
            for path in (dist/'index.mjs',ops/'runtime_host.py',ops/'export_retention_contract.mjs',root/'pnpm-lock.yaml',
                         migration,sql.parent/'meta/_journal.json',sql):
                old=path.read_text();path.write_text('changed')
                with self.assertRaisesRegex(Exception,'MISMATCH'): verify(root,sha)
                path.write_text(old)
            (dist/'extra.mjs').write_text('unexpected')
            with self.assertRaisesRegex(Exception,'MISMATCH'): verify(root,sha)
            with self.assertRaisesRegex(Exception,'MISMATCH'): verify(root,'b'*40)
            (dist/'extra.mjs').unlink();verify(root,sha)
            # A migration added to the release, or one taken away, is not the release either.
            (sql.parent/'0001_extra.sql').write_text('create table extra (id int);')
            with self.assertRaisesRegex(Exception,'MISMATCH'): verify(root,sha)
            (sql.parent/'0001_extra.sql').unlink();migration.unlink()
            with self.assertRaisesRegex(Exception,'MISMATCH'): verify(root,sha)
            migration.write_text('create table synthetic (id int);');verify(root,sha)
            (sql.parent/'meta/_journal.json').unlink()
            with self.assertRaisesRegex(Exception,'BUILT_RELEASE_REQUIRED'): verify(root,sha)

    def test_the_web_apps_build_is_pinned_apart_from_its_cache(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory).resolve();dist=root/'artifacts/api-server/dist';dist.mkdir(parents=True)
            for name in ('index.mjs','export-worker.mjs','export-supervisor.mjs','production-preflight.mjs'): (dist/name).write_text('synthetic')
            (root/'scripts/ops').mkdir(parents=True);(root/'pnpm-lock.yaml').write_text('frozen')
            sql=root/'lib/db/drizzle/pg-boss-development.sql';sql.parent.mkdir(parents=True);sql.write_text('pinned queue')
            (sql.parent/'meta').mkdir();(sql.parent/'meta/_journal.json').write_text('{"entries":[]}')
            documents(root)
            build=root/'artifacts/valo/.next'
            with self.assertRaisesRegex(Exception,'BUILT_RELEASE_REQUIRED'): files(root)
            (build/'server/app').mkdir(parents=True);(build/'static/chunks').mkdir(parents=True)
            with self.assertRaisesRegex(Exception,'BUILT_RELEASE_REQUIRED'): files(root)
            (build/'BUILD_ID').write_text('synthetic')
            page=build/'server/app/page.js';page.write_text('synthetic page')
            chunk=build/'static/chunks/main.js';chunk.write_text('synthetic chunk')
            sha='a'*40
            (dist/'release.json').write_text(json.dumps({'version':1,'releaseSha':sha,'files':files(root)}))
            verify(root,sha)
            self.assertEqual(sorted(k for k in files(root) if k.startswith('artifacts/valo')),['artifacts/valo/.next'])
            # A changed, added, removed or renamed file of the build is not the release.
            for change,undo in ((lambda:page.write_text('changed'),lambda:page.write_text('synthetic page')),
                                (lambda:(build/'static/extra.js').write_text('added'),lambda:(build/'static/extra.js').unlink()),
                                (lambda:chunk.unlink(),lambda:chunk.write_text('synthetic chunk')),
                                (lambda:chunk.rename(build/'static/chunks/other.js'),lambda:(build/'static/chunks/other.js').rename(chunk))):
                change()
                with self.assertRaisesRegex(Exception,'MISMATCH'): verify(root,sha)
                undo();verify(root,sha)
            # Next.js's build cache is not part of the release.
            (build/'cache/webpack').mkdir(parents=True);(build/'cache/webpack/0.pack').write_text('cache')
            verify(root,sha)
            # A linked file or folder inside the build refuses, wherever it points.
            (build/'static/link.js').symlink_to(chunk)
            with self.assertRaisesRegex(Exception,'RELEASE_FILE_INVALID'): verify(root,sha)
            (build/'static/link.js').unlink()
            (build/'server/linked').symlink_to(build/'static',target_is_directory=True)
            with self.assertRaisesRegex(Exception,'RELEASE_FILE_INVALID'): verify(root,sha)

    def test_the_documents_the_api_reads_are_pinned_as_one_digest(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory).resolve();dist=release(root)
            # A release without the documents the API reads is not built.
            with self.assertRaisesRegex(Exception,'BUILT_RELEASE_REQUIRED'): files(root)
            prompt,policy=documents(root);docs=root/'docs'
            sha='a'*40
            (dist/'release.json').write_text(json.dumps({'version':1,'releaseSha':sha,'files':files(root)}))
            verify(root,sha)
            self.assertEqual(sorted(k for k in files(root) if k.startswith('docs')),['docs'])
            # A changed, added, removed or renamed document is not the release.
            for change,undo in ((lambda:policy.write_text('changed'),lambda:policy.write_text('synthetic policy')),
                                (lambda:(docs/'valo/extra.md').write_text('added'),lambda:(docs/'valo/extra.md').unlink()),
                                (lambda:policy.unlink(),lambda:policy.write_text('synthetic policy')),
                                (lambda:policy.rename(docs/'valo/policies/other.md'),lambda:(docs/'valo/policies/other.md').rename(policy))):
                change()
                with self.assertRaisesRegex(Exception,'MISMATCH'): verify(root,sha)
                undo();verify(root,sha)
            # A linked document refuses, and so does a release whose documents lack the specification.
            (docs/'valo/link.md').symlink_to(policy)
            with self.assertRaisesRegex(Exception,'RELEASE_FILE_INVALID'): verify(root,sha)
            (docs/'valo/link.md').unlink();verify(root,sha)
            prompt.unlink()
            with self.assertRaisesRegex(Exception,'BUILT_RELEASE_REQUIRED'): verify(root,sha)


if __name__=='__main__': unittest.main()

import os
from pathlib import Path
import tempfile
import unittest

from recovery_archive import ArchiveError
import replit_publish_setup as setup


class ReplitPublishSetupTest(unittest.TestCase):
    def test_storage_roots_share_one_bucket_only_under_disjoint_prefixes(self):
        bucket = 'replit-objstore-11111111-1111-4111-8111-111111111111'
        dev, stage = setup.resolve_storage_roots('staging', default_bucket=bucket)
        self.assertEqual((dev, stage), (f'/{bucket}/development', f'/{bucket}/staging'))
        _, prod = setup.resolve_storage_roots('production-rehearsal', default_bucket=bucket)
        self.assertEqual(prod, f'/{bucket}/production')
        with self.assertRaisesRegex(ArchiveError, 'PRIVATE_STORAGE_ENVIRONMENTS_OVERLAP'):
            setup.resolve_storage_roots(
                'staging',
                private_object_dir=f'/{bucket}/shared',
                development_object_dir=f'/{bucket}/shared/inner',
            )

    def test_restricted_dsn_encodes_generated_password_and_rejects_unknown_query_options(self):
        owner = 'postgresql://db_owner:owner-pass@ep-example.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require'
        pwd = setup.generate_login_password(owner)
        self.assertGreaterEqual(len(pwd), 32)
        self.assertGreaterEqual(len(set(pwd)), 12)
        service = setup.build_restricted_dsn(owner, 'valo_service_login', pwd)
        self.assertIn('valo_service_login:', service)
        self.assertNotIn('owner-pass', service)
        with self.assertRaisesRegex(ArchiveError, 'UNSUPPORTED_DATABASE_QUERY_OPTION'):
            setup.build_restricted_dsn(owner + '&options=-csearch_path%3Dpublic', 'valo_service_login', pwd)

    def test_staging_and_rehearsal_manifests_never_mix_profile_or_worker_settings(self):
        owner = 'postgresql://db_owner:owner-pass@db.example.invalid/valo?sslmode=require'
        service = setup.build_restricted_dsn(owner, 'valo_service_login', setup.generate_login_password(owner))
        customer = setup.build_restricted_dsn(owner, 'valo_workspace_login', setup.generate_login_password(owner))
        session = 's' * 64
        staging = setup.deployment_secrets_manifest(
            profile='staging',
            release_sha='a' * 40,
            release_source_sha256='b' * 64,
            database_id='33333333-3333-4333-8333-333333333333',
            trusted_origin='https://valo-preview.replit.app/',
            trusted_proxy_cidrs=setup.DEFAULT_REPLIT_PROXY_CIDRS,
            service_dsn=service,
            customer_dsn=customer,
            development_object_dir='/synthetic-bucket/development',
            target_object_dir='/synthetic-bucket/staging',
            session_secret=session,
            env={'CLERK_PUBLISHABLE_KEY': 'pk_test_fixture', 'CLERK_SECRET_KEY': 'sk_test_fixture'},
        )
        self.assertEqual(staging['VALO_ENVIRONMENT'], 'staging')
        self.assertEqual(staging['VALO_TRUSTED_ORIGIN'], 'https://valo-preview.replit.app')
        self.assertEqual(staging['VALO_WORKER_TOPOLOGY'], 'replit-autoscale-web')
        self.assertEqual(staging['VALO_WORKER_REPLICAS'], '0')
        with_ring = setup.deployment_secrets_manifest(
            profile='staging',
            release_sha='a' * 40,
            release_source_sha256='b' * 64,
            database_id='33333333-3333-4333-8333-333333333333',
            trusted_origin='https://valo-preview.replit.app/',
            trusted_proxy_cidrs=setup.DEFAULT_REPLIT_PROXY_CIDRS,
            service_dsn=service,
            customer_dsn=customer,
            development_object_dir='/synthetic-bucket/development',
            target_object_dir='/synthetic-bucket/staging',
            session_secret=session,
            env={'VALO_PRIVACY_KEYRING': 'v1:' + 'x' * 64},
        )
        self.assertEqual(with_ring['VALO_PRIVACY_KEYRING'], 'v1:' + 'x' * 64)
        for forbidden in ('VALO_RUNTIME_ACTIVATION', 'VALO_PRODUCTION_DATABASE_ID',
                          'VALO_PRODUCTION_PRIVATE_OBJECT_DIR', 'VALO_LIVE_PAYMENTS',
                          'VALO_WORKER_HEALTH_PORT', 'VALO_EXTERNAL_MONITORING'):
            self.assertNotIn(forbidden, staging)
        with self.assertRaisesRegex(ArchiveError, 'STAGING_LIVE_KEY_REFUSED'):
            setup.deployment_secrets_manifest(
                profile='staging',
                release_sha='a' * 40,
                release_source_sha256='b' * 64,
                database_id='33333333-3333-4333-8333-333333333333',
                trusted_origin='https://valo-preview.replit.app',
                trusted_proxy_cidrs=setup.DEFAULT_REPLIT_PROXY_CIDRS,
                service_dsn=service,
                customer_dsn=customer,
                development_object_dir='/synthetic-bucket/development',
                target_object_dir='/synthetic-bucket/staging',
                session_secret=session,
                env={'CLERK_PUBLISHABLE_KEY': 'pk_test_fixture', 'CLERK_SECRET_KEY': 'sk_live_forbidden'},
            )
        with self.assertRaisesRegex(ArchiveError, 'CLERK_KEY_PAIR_REQUIRED'):
            setup.deployment_secrets_manifest(
                profile='staging',
                release_sha='a' * 40,
                release_source_sha256='b' * 64,
                database_id='33333333-3333-4333-8333-333333333333',
                trusted_origin='https://valo-preview.replit.app',
                trusted_proxy_cidrs=setup.DEFAULT_REPLIT_PROXY_CIDRS,
                service_dsn=service,
                customer_dsn=customer,
                development_object_dir='/synthetic-bucket/development',
                target_object_dir='/synthetic-bucket/staging',
                session_secret=session,
                env={'CLERK_PUBLISHABLE_KEY': 'pk_test_fixture'},
            )

    def test_private_secrets_file_refuses_repo_and_bundle_paths_and_sets_owner_only_mode(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            repo = root / 'repo'
            bundle = root / 'bundle'
            outside = root / 'private/deployment.env'
            local_ok = repo / '.local/state/deployment.env'
            repo.mkdir()
            bundle.mkdir()
            for bad in (repo / 'deployment.env', bundle / 'deployment.env'):
                with self.assertRaisesRegex(ArchiveError, 'SECRETS_INSIDE_'):
                    setup.write_private_secrets_file(bad, {'NODE_ENV': 'production'}, repo, bundle)
            written = setup.write_private_secrets_file(outside, {'NODE_ENV': 'production'}, repo, bundle)
            self.assertEqual(written.read_text(), 'NODE_ENV=production\n')
            if os.name == 'posix':
                self.assertEqual(written.stat().st_mode & 0o077, 0)
            with self.assertRaisesRegex(ArchiveError, 'SECRETS_FILE_ALREADY_EXISTS'):
                setup.write_private_secrets_file(outside, {'NODE_ENV': 'production'}, repo, bundle)
            setup.write_private_secrets_file(local_ok, {'NODE_ENV': 'production'}, repo, bundle)
            self.assertTrue(local_ok.is_file())

    def test_empty_database_privilege_hardening_matches_preflight_json_and_cidrs_are_private(self):
        import ipaddress
        for cidr in setup.DEFAULT_REPLIT_PROXY_CIDRS.split(','):
            self.assertTrue(ipaddress.ip_network(cidr.strip(), strict=False).is_private, cidr)
        self.assertTrue(setup.should_harden_empty_database({
            'preflight': 'empty database',
            'ok': False,
            'empty': True,
            'gaps': ['PUBLIC_MAY_CREATE_OBJECTS', 'CREATEROLE_SELF_GRANT_MUST_BE_EMPTY'],
            'existingRoles': [],
        }))
        self.assertTrue(setup.should_harden_empty_database({
            'preflight': 'empty database',
            'ok': False,
            'gaps': ['PUBLIC_MAY_CREATE_OBJECTS'],
            'existingRoles': [],
        }))
        self.assertFalse(setup.should_harden_empty_database({
            'preflight': 'empty database',
            'ok': False,
            'empty': False,
            'gaps': ['PUBLIC_MAY_CREATE_OBJECTS', 'EMPTY_DATABASE_REQUIRED'],
            'existingRoles': [],
        }))
        self.assertFalse(setup.should_harden_empty_database({'ok': True, 'empty': True, 'gaps': []}))


if __name__ == '__main__':
    unittest.main()

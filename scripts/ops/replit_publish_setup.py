"""Prepare a zero-extra-cost Replit Autoscale bundle, migrate and bootstrap its database,
and write the deployment secrets manifest to a private 0600 file without printing secrets.
"""
import argparse
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
from urllib.parse import parse_qsl, quote, urlencode, urlsplit, urlunsplit

from recovery_archive import ArchiveError, require
from replit_release import API_PORT, AUTOSCALE_TOPOLOGY, WEB_PORT, restricted_dsn
from replit_source import prepare

# Private VPC proxy hops only; never trust broad public cloud ranges by default.
DEFAULT_REPLIT_PROXY_CIDRS = '10.0.0.0/8,172.16.0.0/12'
ALLOWED_DSN_QUERY = ('sslmode', 'channel_binding', 'connect_timeout', 'application_name')
PLACEHOLDER_WORDS = re.compile(
    r'(?:^|[^a-z])(?:password|postgres|changeme|default|admin|letmein|qwerty|12345678)(?:$|[^a-z])',
    re.IGNORECASE,
)
BUCKET_RE = re.compile(r'replit-objstore-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')
STORAGE_ROOT_RE = re.compile(r'/[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]/[a-zA-Z0-9._/-]+')


def validate_origin(value):
    origin = urlsplit(value or '')
    require(origin.scheme == 'https' and not origin.username and not origin.password and origin.path in ('', '/')
            and not origin.query and not origin.fragment and origin.port in (None, 443)
            and re.fullmatch(r'[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?', origin.hostname or ''),
            'REPLIT_SITE_ORIGIN_REQUIRED')
    return f'https://{origin.hostname}'


def validate_proxy_cidrs(value):
    ranges = [item.strip() for item in (value or '').split(',')]
    require(1 <= len(ranges) <= 16 and all(item and '%' not in item for item in ranges),
            'REPLIT_INGRESS_PROXY_RANGES_REQUIRED')
    try:
        networks = [ipaddress.ip_network(item, strict=False) for item in ranges]
    except ValueError:
        raise ArchiveError('REPLIT_INGRESS_PROXY_RANGES_REQUIRED') from None
    require(all(network.prefixlen > 0 for network in networks), 'REPLIT_INGRESS_PROXY_RANGES_REQUIRED')
    return ','.join(str(network) for network in networks)


def resolve_storage_roots(profile, default_bucket=None, private_object_dir=None, development_object_dir=None):
    if default_bucket is not None:
        require(BUCKET_RE.fullmatch(default_bucket), 'REPLIT_STORAGE_BUCKET_ID_INVALID')
    target_suffix = 'staging' if profile == 'staging' else 'production'
    dev_dir = development_object_dir or (f'/{default_bucket}/development' if default_bucket else None)
    env_dir = private_object_dir or (f'/{default_bucket}/{target_suffix}' if default_bucket else None)
    require(dev_dir and env_dir and STORAGE_ROOT_RE.fullmatch(dev_dir) and STORAGE_ROOT_RE.fullmatch(env_dir),
            'PRIVATE_STORAGE_ROOT_REQUIRED')
    dev_parts = dev_dir.strip('/').split('/')
    env_parts = env_dir.strip('/').split('/')
    require(len(dev_parts) >= 2 and len(env_parts) >= 2 and '..' not in dev_parts and '..' not in env_parts
            and '.' not in dev_parts and '.' not in env_parts, 'PRIVATE_STORAGE_ROOT_REQUIRED')
    dev_bucket, dev_prefix = dev_parts[0], '/'.join(dev_parts[1:])
    env_bucket, env_prefix = env_parts[0], '/'.join(env_parts[1:])
    overlaps = (dev_bucket == env_bucket and (
        dev_prefix == env_prefix or dev_prefix.startswith(env_prefix + '/') or env_prefix.startswith(dev_prefix + '/')))
    require(not overlaps, 'PRIVATE_STORAGE_ENVIRONMENTS_OVERLAP')
    return dev_dir, env_dir


def generate_login_password(owner_url=''):
    owner_password = urlsplit(owner_url).password or ''
    for _ in range(16):
        candidate = secrets.token_urlsafe(27)
        if (len(candidate) >= 32 and len(set(candidate)) >= 12
                and not PLACEHOLDER_WORDS.search(candidate) and candidate != owner_password):
            return candidate
    raise ArchiveError('PASSWORD_GENERATION_FAILED')


def build_restricted_dsn(owner_url, login, password):
    parsed = urlsplit(owner_url or '')
    require(parsed.scheme in ('postgres', 'postgresql') and parsed.hostname and parsed.path.strip('/')
            and not parsed.fragment, 'MIGRATION_DATABASE_URL_INVALID')
    pairs = parse_qsl(parsed.query, keep_blank_values=True)
    require(all(key in ALLOWED_DSN_QUERY for key, _ in pairs), 'UNSUPPORTED_DATABASE_QUERY_OPTION')
    host = f'[{parsed.hostname}]' if ':' in parsed.hostname else parsed.hostname
    host_port = f'{host}:{parsed.port}' if parsed.port else host
    netloc = f"{quote(login, safe='')}:{quote(password, safe='')}@{host_port}"
    dsn = urlunsplit((parsed.scheme, netloc, parsed.path, urlencode(pairs), ''))
    return restricted_dsn(dsn, login)


def deployment_secrets_manifest(*, profile, release_sha, release_source_sha256, database_id,
                                trusted_origin, trusted_proxy_cidrs, service_dsn, customer_dsn,
                                development_object_dir, target_object_dir, session_secret, env):
    require(profile in ('staging', 'production-rehearsal'), 'UNKNOWN_SETUP_PROFILE')
    require(re.fullmatch(r'[0-9a-f]{40}', release_sha or '') and
            re.fullmatch(r'[0-9a-f]{64}', release_source_sha256 or ''), 'EXPECTED_SOURCE_PINS_REQUIRED')
    require(re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}', database_id or ''),
            'DATABASE_IDENTITY_UUID_REQUIRED')
    require(len(session_secret or '') >= 32, 'SESSION_SECRET_TOO_SHORT')
    origin = validate_origin(trusted_origin)
    cidrs = validate_proxy_cidrs(trusted_proxy_cidrs)
    restricted_dsn(service_dsn, 'valo_service_login')
    restricted_dsn(customer_dsn, 'valo_workspace_login')

    manifest = {
        'NODE_ENV': 'production',
        'VALO_ENVIRONMENT': 'staging' if profile == 'staging' else 'production',
        'VALO_WORKER_TOPOLOGY': AUTOSCALE_TOPOLOGY,
        'VALO_WORKER_REPLICAS': '0',
        'VALO_RELEASE_SHA': release_sha,
        'VALO_RELEASE_SOURCE_SHA256': release_source_sha256,
        'VALO_TRUSTED_ORIGIN': origin,
        'VALO_TRUSTED_PROXY_CIDRS': cidrs,
        'VALO_SERVICE_DATABASE_URL': service_dsn,
        'VALO_CUSTOMER_DATABASE_URL': customer_dsn,
        'PRIVATE_OBJECT_DIR': development_object_dir,
        'SESSION_SECRET': session_secret,
        'VALO_CUSTOMER_AI_ENABLED': 'false',
        'VALO_SANDBOX_CHECKOUT_ENABLED': 'false',
        'VALO_SANDBOX_REFUNDS_ENABLED': 'false',
        'VALO_SANDBOX_DISPUTES_ENABLED': 'false',
    }
    if env.get('VALO_PRIVACY_KEYRING'):
        manifest['VALO_PRIVACY_KEYRING'] = env['VALO_PRIVACY_KEYRING']
    if profile == 'staging':
        manifest['VALO_STAGING_DATABASE_ID'] = database_id
        manifest['VALO_STAGING_PRIVATE_OBJECT_DIR'] = target_object_dir
        has_pub, has_sec = bool(env.get('CLERK_PUBLISHABLE_KEY')), bool(env.get('CLERK_SECRET_KEY'))
        require(has_pub == has_sec, 'CLERK_KEY_PAIR_REQUIRED')
        for key, prefix in (('CLERK_PUBLISHABLE_KEY', 'pk_test_'), ('CLERK_SECRET_KEY', 'sk_test_'),
                            ('PAYSTACK_SECRET_KEY', 'sk_test_')):
            if env.get(key):
                require(env[key].startswith(prefix), 'STAGING_LIVE_KEY_REFUSED')
                manifest[key] = env[key]
    else:
        manifest['VALO_RUNTIME_ACTIVATION'] = 'private-rehearsal-v1'
        manifest['VALO_PRODUCTION_DATABASE_ID'] = database_id
        manifest['VALO_PRODUCTION_PRIVATE_OBJECT_DIR'] = target_object_dir
        has_pub, has_sec = bool(env.get('CLERK_PUBLISHABLE_KEY')), bool(env.get('CLERK_SECRET_KEY'))
        require(has_pub == has_sec, 'CLERK_KEY_PAIR_REQUIRED')
        for key in ('CLERK_PUBLISHABLE_KEY', 'CLERK_SECRET_KEY', 'CLERK_PROXY_URL', 'PAYSTACK_SECRET_KEY'):
            if env.get(key):
                manifest[key] = env[key]
    return manifest


def write_private_secrets_file(path, manifest, repo_root, bundle_dir, *, overwrite=False):
    target = Path(path).expanduser().absolute()
    repo = Path(repo_root).resolve()
    bundle = Path(bundle_dir).absolute()
    require(not target.is_symlink(), 'SECRETS_FILE_LINK_FORBIDDEN')
    resolved_parent = target.parent.resolve() if target.parent.exists() else target.parent
    candidate = resolved_parent / target.name
    require(candidate != bundle and bundle not in candidate.parents, 'SECRETS_INSIDE_BUNDLE_FORBIDDEN')
    if repo in candidate.parents or candidate == repo:
        local_root = repo / '.local'
        require(local_root in candidate.parents, 'SECRETS_INSIDE_REPO_FORBIDDEN')
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if os.name == 'posix':
        target.parent.chmod(0o700)
    flags = os.O_WRONLY | os.O_CREAT | (os.O_TRUNC if overwrite else os.O_EXCL)
    try:
        fd = os.open(target, flags, 0o600)
    except FileExistsError:
        raise ArchiveError('SECRETS_FILE_ALREADY_EXISTS') from None
    lines = ''.join(f'{key}={value}\n' for key, value in manifest.items())
    with os.fdopen(fd, 'w', encoding='utf-8') as handle:
        handle.write(lines)
    if os.name == 'posix':
        target.chmod(0o600)
    return target


def run_node(repo, args, env):
    return subprocess.run(['node', *args], cwd=repo, env=env, capture_output=True, text=True, timeout=600)


def ensure_operator_dist(repo, env):
    dist = repo / 'artifacts/api-server/dist'
    needed = ('database-migrate.mjs', 'production-bootstrap.mjs', 'production-preflight.mjs')
    if all((dist / name).is_file() for name in needed):
        return
    build = subprocess.run(['corepack', 'pnpm', '--filter', '@workspace/api-server', 'run', 'build'],
                           cwd=repo, env=env, capture_output=True, text=True, timeout=600)
    require(build.returncode == 0, 'OPERATOR_DIST_BUILD_FAILED')


FIXABLE_EMPTY_DB_GAPS = frozenset({'PUBLIC_MAY_CREATE_OBJECTS', 'CREATEROLE_SELF_GRANT_MUST_BE_EMPTY'})


def should_harden_empty_database(payload):
    gaps = set(payload.get('gaps') or [])
    if not gaps or not (gaps <= FIXABLE_EMPTY_DB_GAPS):
        return False
    if payload.get('empty') is True or payload.get('target', {}).get('empty') is True:
        return True
    return 'EMPTY_DATABASE_REQUIRED' not in gaps and 'PUBLIC_SCHEMA_MISSING' not in gaps


def prepare_empty_database_privileges(repo, owner_url, base_env):
    script = """
import pg from 'pg';
const client = new pg.Client({ connectionString: process.env.VALO_MIGRATION_DATABASE_URL });
await client.connect();
try {
  const { rows: [db] } = await client.query('SELECT current_database() AS name, current_user AS role');
  const { rows: [revokeDb] } = await client.query(
    "SELECT format('REVOKE CREATE ON DATABASE %I FROM PUBLIC', $1::text) AS sql", [db.name]
  );
  await client.query(revokeDb.sql);
  await client.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  const { rows: [selfGrant] } = await client.query(
    "SELECT coalesce(current_setting('createrole_self_grant', true), '') AS val"
  );
  if (selfGrant.val !== '') {
    const { rows: [alter] } = await client.query(
      "SELECT format('ALTER ROLE %I SET createrole_self_grant = %L', $1::text, '') AS sql", [db.role]
    );
    await client.query(alter.sql);
  }
} finally {
  await client.end();
}
"""
    res = run_node(repo, ['--input-type=module', '-e', script], {**base_env, 'VALO_MIGRATION_DATABASE_URL': owner_url})
    require(res.returncode == 0, 'EMPTY_DATABASE_PRIVILEGE_HARDENING_FAILED')


def read_identity_and_verify_equivalence(repo, owner_url, service_dsn, customer_dsn, base_env):
    script = """
import pg from 'pg';
const owner = new pg.Client({ connectionString: process.env.VALO_MIGRATION_DATABASE_URL });
const service = new pg.Client({ connectionString: process.env.VALO_SERVICE_DATABASE_URL });
const customer = new pg.Client({ connectionString: process.env.VALO_CUSTOMER_DATABASE_URL });
await Promise.all([owner.connect(), service.connect(), customer.connect()]);
try {
  const keyA = 1447120975, keyB = 842019381;
  await owner.query('BEGIN');
  await owner.query('SELECT pg_advisory_xact_lock($1, $2)', [keyA, keyB]);
  const [svcLocked, custLocked] = await Promise.all([
    service.query('SELECT pg_try_advisory_xact_lock($1, $2) AS ok, current_user AS u', [keyA, keyB]),
    customer.query('SELECT pg_try_advisory_xact_lock($1, $2) AS ok, current_user AS u', [keyA, keyB]),
  ]);
  await owner.query('ROLLBACK');
  if (
    svcLocked.rows[0]?.ok !== false ||
    custLocked.rows[0]?.ok !== false ||
    svcLocked.rows[0]?.u !== 'valo_service_login' ||
    custLocked.rows[0]?.u !== 'valo_workspace_login'
  ) process.exit(2);
  const { rows: [identity] } = await owner.query(
    'SELECT instance_id, environment FROM public.valo_runtime_identity WHERE singleton = true'
  );
  console.log(JSON.stringify(identity));
} finally {
  await Promise.allSettled([owner.end(), service.end(), customer.end()]);
}
"""
    res = run_node(
        repo,
        ['--input-type=module', '-e', script],
        {
            **base_env,
            'VALO_MIGRATION_DATABASE_URL': owner_url,
            'VALO_SERVICE_DATABASE_URL': service_dsn,
            'VALO_CUSTOMER_DATABASE_URL': customer_dsn,
        },
    )
    require(res.returncode == 0, 'DATABASE_CONNECTION_EQUIVALENCE_FAILED')
    return json.loads(res.stdout.strip().splitlines()[-1])


def run_setup(args, env):
    repo = Path(args.repo).resolve()
    owner_url = env.get('VALO_MIGRATION_DATABASE_URL', '')
    require(owner_url, 'VALO_MIGRATION_DATABASE_URL_REQUIRED')
    origin = validate_origin(args.trusted_origin)
    cidrs = validate_proxy_cidrs(args.trusted_proxy_cidrs)
    dev_dir, target_dir = resolve_storage_roots(
        args.profile, args.default_bucket, args.private_object_dir, args.development_object_dir
    )
    sha = args.sha or subprocess.check_output(['git', '-C', str(repo), 'rev-parse', 'HEAD'], text=True).strip()
    prepared = prepare(repo, sha, args.bundle_dir, profile='autoscale', bucket=args.default_bucket)

    base_env = {k: env[k] for k in ('PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TMPDIR', 'TEMP', 'TMP',
                                    'SSL_CERT_FILE', 'NIX_SSL_CERT_FILE', 'PNPM_HOME', 'COREPACK_HOME') if k in env}
    ensure_operator_dist(repo, base_env)

    migrate_js = 'artifacts/api-server/dist/database-migrate.mjs'
    migrate_env = {**base_env, 'VALO_MIGRATION_DATABASE_URL': owner_url}
    check = run_node(repo, [migrate_js, '--check'], migrate_env)
    if check.returncode != 0:
        preflight = run_node(repo, [migrate_js, '--preflight-empty'], migrate_env)
        if preflight.returncode != 0:
            payload = json.loads(preflight.stdout.strip().splitlines()[-1]) if preflight.stdout.strip() else {}
            if should_harden_empty_database(payload):
                prepare_empty_database_privileges(repo, owner_url, base_env)
                preflight = run_node(repo, [migrate_js, '--preflight-empty'], migrate_env)
        require(preflight.returncode == 0 or check.returncode == 3, 'EMPTY_DATABASE_PREFLIGHT_FAILED')
        applied = run_node(repo, [migrate_js], migrate_env)
        require(applied.returncode == 0, 'DATABASE_MIGRATION_FAILED')
        verify = run_node(repo, [migrate_js, '--check'], migrate_env)
        require(verify.returncode == 0, 'DATABASE_MIGRATION_VERIFICATION_FAILED')

    existing_service_dsn = env.get('VALO_SERVICE_DATABASE_URL', '').strip()
    existing_customer_dsn = env.get('VALO_CUSTOMER_DATABASE_URL', '').strip()
    existing_session_secret = env.get('SESSION_SECRET', '').strip()
    rotate_credentials = bool(getattr(args, 'rotate_credentials', False))

    if not rotate_credentials and existing_service_dsn and existing_customer_dsn:
        restricted_dsn(existing_service_dsn, 'valo_service_login')
        restricted_dsn(existing_customer_dsn, 'valo_workspace_login')
        service_dsn = existing_service_dsn
        customer_dsn = existing_customer_dsn
        for script_args, extra in (
            (['lib/db/scripts/service-login.mjs', '--check'], {'DATABASE_URL': owner_url}),
            (['lib/db/scripts/workspace-row-security.mjs'], {'DATABASE_URL': owner_url}),
        ):
            step = run_node(repo, script_args, {**base_env, **extra})
            require(step.returncode == 0, 'RUNTIME_LOGIN_PROVISIONING_FAILED')
    else:
        service_password = generate_login_password(owner_url)
        customer_password = generate_login_password(owner_url)
        service_dsn = build_restricted_dsn(owner_url, 'valo_service_login', service_password)
        customer_dsn = build_restricted_dsn(owner_url, 'valo_workspace_login', customer_password)
        for script_args, extra in (
            (['lib/db/scripts/service-login.mjs', '--check'], {'DATABASE_URL': owner_url}),
            (['lib/db/scripts/workspace-row-security.mjs'], {'DATABASE_URL': owner_url}),
            (['lib/db/scripts/service-login.mjs'], {'DATABASE_URL': owner_url, 'VALO_SERVICE_LOGIN_PASSWORD': service_password}),
            (['lib/db/scripts/workspace-login.mjs'], {'DATABASE_URL': owner_url, 'VALO_WORKSPACE_LOGIN_PASSWORD': customer_password}),
        ):
            step = run_node(repo, script_args, {**base_env, **extra})
            require(step.returncode == 0, 'RUNTIME_LOGIN_PROVISIONING_FAILED')

    if not rotate_credentials and len(existing_session_secret) >= 32:
        session_secret = existing_session_secret
        manifest_env = env
    else:
        session_secret = secrets.token_hex(32)
        manifest_env = dict(env)
        if existing_session_secret and existing_session_secret != session_secret:
            existing_ring = manifest_env.get('VALO_PRIVACY_KEYRING', '').strip()
            parts = [p for p in existing_ring.split(',') if p.strip()]
            if not any(existing_session_secret in p for p in parts):
                parts.append(f'rotated:{existing_session_secret}')
                manifest_env['VALO_PRIVACY_KEYRING'] = ','.join(parts)

    identity = read_identity_and_verify_equivalence(repo, owner_url, service_dsn, customer_dsn, base_env)
    database_id = identity['instance_id']
    manifest = deployment_secrets_manifest(
        profile=args.profile,
        release_sha=prepared['VALO_RELEASE_SHA'],
        release_source_sha256=prepared['VALO_RELEASE_SOURCE_SHA256'],
        database_id=database_id,
        trusted_origin=origin,
        trusted_proxy_cidrs=cidrs,
        service_dsn=service_dsn,
        customer_dsn=customer_dsn,
        development_object_dir=dev_dir,
        target_object_dir=target_dir,
        session_secret=session_secret,
        env=manifest_env,
    )

    runtime_env = {
        **base_env,
        **manifest,
        'DATABASE_URL': service_dsn,
        'PORT': str(API_PORT),
        'VALO_WEB_PORT': str(WEB_PORT),
        'VALO_FRONTEND_PORT': str(WEB_PORT),
    }
    expected_marker = 'staging' if args.profile == 'staging' else 'production-rehearsal'
    if identity['environment'] == 'development':
        bootstrap_flag = '--assign-empty-staging' if args.profile == 'staging' else '--assign-empty-rehearsal'
        approval_word = 'approved-empty-staging' if args.profile == 'staging' else 'approved-empty-rehearsal'
        boot = run_node(
            repo,
            ['artifacts/api-server/dist/production-bootstrap.mjs', bootstrap_flag],
            {
                **runtime_env,
                'VALO_MIGRATION_DATABASE_URL': owner_url,
                'VALO_EMPTY_DATABASE_BOOTSTRAP': approval_word,
            },
        )
        require(boot.returncode == 0, 'DATABASE_BOOTSTRAP_FAILED')
    else:
        require(identity['environment'] == expected_marker, 'DATABASE_ENVIRONMENT_MISMATCH')
        if args.record_keys:
            record_flag = '--record-staging-keys' if args.profile == 'staging' else '--record-rehearsal-keys'
            record_word = 'approved-staging-keys' if args.profile == 'staging' else 'approved-rehearsal-keys'
            rec = run_node(
                repo,
                ['artifacts/api-server/dist/production-bootstrap.mjs', record_flag],
                {
                    **runtime_env,
                    'VALO_MIGRATION_DATABASE_URL': owner_url,
                    'VALO_IDENTITY_KEYS_RECORD': record_word,
                },
            )
            require(rec.returncode == 0, 'IDENTITY_KEYS_RECORD_FAILED')

    gate_flag = '--activate-staging' if args.profile == 'staging' else '--activate-rehearsal'
    gate = run_node(repo, ['artifacts/api-server/dist/production-preflight.mjs', gate_flag], runtime_env)
    require(gate.returncode == 0, 'DEPLOYED_PREFLIGHT_VERIFICATION_FAILED')

    secrets_path = write_private_secrets_file(
        args.secrets_out, manifest, repo, args.bundle_dir, overwrite=args.overwrite_secrets
    )
    warnings = []
    if not manifest.get('CLERK_PUBLISHABLE_KEY'):
        warnings.append('CLERK_KEYS_OMITTED_WORKSPACE_SIGNIN_REQUIRES_CLERK_KEYS_AT_BUILD_AND_RUN')
    return {
        'profile': args.profile,
        'deploymentTarget': 'autoscale',
        'releaseSha': prepared['VALO_RELEASE_SHA'],
        'releaseSourceSha256': prepared['VALO_RELEASE_SOURCE_SHA256'],
        'filesVerified': prepared['files'],
        'databaseId': database_id,
        'bundleDir': str(Path(args.bundle_dir).absolute()),
        'secretsFile': str(secrets_path),
        'preflightPassed': True,
        'warnings': warnings,
    }


def build_parser():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', default=str(Path(__file__).resolve().parents[2]))
    parser.add_argument('--sha', help='Full 40-character Git commit SHA (defaults to HEAD)')
    parser.add_argument('--profile', choices=('staging', 'production-rehearsal'), default='staging')
    parser.add_argument('--trusted-origin', required=True, help='HTTPS deployment origin, e.g. https://valo.replit.app')
    parser.add_argument('--trusted-proxy-cidrs', default=DEFAULT_REPLIT_PROXY_CIDRS)
    parser.add_argument('--default-bucket', help='Replit App Storage bucket ID (replit-objstore-...)')
    parser.add_argument('--private-object-dir', help='Explicit /<bucket>/<prefix> for staging or production')
    parser.add_argument('--development-object-dir', help='Explicit /<bucket>/<prefix> for development exclusion')
    parser.add_argument('--bundle-dir', required=True, help='New output directory for the verified Replit bundle')
    parser.add_argument('--secrets-out', required=True, help='Private 0600 file path outside the bundle for Replit Secrets')
    parser.add_argument('--overwrite-secrets', action='store_true')
    parser.add_argument('--record-keys', action='store_true', help='Update recorded Clerk/Paystack keys on an existing target')
    parser.add_argument('--rotate-credentials', action='store_true', help='Rotate DB login passwords and SESSION_SECRET even when existing ones are provided')
    return parser


if __name__ == '__main__':
    try:
        receipt = run_setup(build_parser().parse_args(), os.environ)
        print(json.dumps(receipt, indent=2))
    except Exception as exc:
        from replit_release import failure_code
        print('REPLIT_PUBLISH_SETUP_FAILED ' + failure_code(exc), file=sys.stderr)
        sys.exit(1)

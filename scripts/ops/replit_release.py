"""Build the pinned Replit export and configure its one public listener."""
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tomllib
from urllib.parse import parse_qsl, unquote, urlsplit

from recovery_archive import ArchiveError, require

INGRESS_PORT, API_PORT, WEB_PORT, WORKER_HEALTH_PORT = 3000, 8080, 20147, 8082
AUTOSCALE_TOPOLOGY = 'replit-autoscale-web'
HOST_ENV = ('PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR', 'SSL_CERT_FILE', 'NIX_SSL_CERT_FILE')
PUBLIC_BUILD_ENV = (*HOST_ENV, 'COREPACK_HOME', 'PNPM_HOME', 'CLERK_PUBLISHABLE_KEY', 'CLERK_PROXY_URL',
                    'VALO_TRUSTED_ORIGIN')
RUNTIME_ENV = (*HOST_ENV, 'NODE_ENV', 'LOG_LEVEL', 'CLERK_SECRET_KEY', 'CLERK_PUBLISHABLE_KEY', 'CLERK_PROXY_URL',
               'SESSION_SECRET', 'PRIVATE_OBJECT_DIR', 'PAYSTACK_SECRET_KEY', 'PAYSTACK_WEBHOOK_MODE',
               'PAYSTACK_WEBHOOK_SECRET', 'VALO_ENVIRONMENT', 'VALO_PRIVACY_KEYRING', 'VALO_TRUSTED_ORIGIN',
               'VALO_TRUSTED_PROXY_CIDRS', 'VALO_DB_POOL_MAX', 'VALO_CUSTOMER_DB_POOL_MAX',
               'VALO_PRODUCTION_PRIVATE_OBJECT_DIR', 'VALO_STAGING_PRIVATE_OBJECT_DIR', 'VALO_EXPORT_RETENTION_DAYS',
               'VALO_SANDBOX_CHECKOUT_ENABLED', 'VALO_SANDBOX_REFUNDS_ENABLED', 'VALO_SANDBOX_DISPUTES_ENABLED',
               'VALO_LIVE_PAYMENTS', 'VALO_BUSINESS_NAME', 'VALO_BUSINESS_REGISTRATION', 'VALO_BUSINESS_ADDRESS',
               'VALO_BUSINESS_CONTACT', 'VALO_CUSTOMER_AI_ENABLED', 'VALO_EMAIL_MODE', 'VALO_EMAIL_OUTBOX_ENABLED',
               'VALO_EMAIL_FROM', 'VALO_EMAIL_TEST_RECIPIENT', 'RESEND_API_KEY', 'VALO_EMAIL_ALLOWLIST_DOMAINS',
               'VALO_LIVE_EMAIL', 'VALO_EMAIL_WEBHOOK_SECRET', 'VALO_MESSAGE_SENDER',
               'VALO_ACCESS_REPLIES', 'VALO_PAGE_TIMING', 'VALO_API_REPLICAS', 'VALO_WORKER_TOPOLOGY',
               'VALO_WORKER_REPLICAS', 'VALO_EXPORT_CONCURRENCY', 'VALO_EXTERNAL_MONITORING', 'VALO_WORKER_MONITOR_URL',
               'VALO_OPERATIONS_MONITOR_URL', 'VALO_RUNTIME_ACTIVATION', 'VALO_RELEASE_SHA',
               'VALO_PRODUCTION_DATABASE_ID', 'VALO_STAGING_DATABASE_ID', 'VALO_ISOLATED_RECOVERY')
LIMITS = ('PUBLIC_SUPPORT', 'PUBLIC_SUPPORT_DAY', 'PUBLIC_SUPPORT_SOCKET', 'PUBLIC_SUPPORT_SOCKET_DAY',
          'PUBLIC_SUPPORT_ALL', 'PUBLIC_SUPPORT_ALL_DAY', 'ANONYMOUS_READ', 'AUTHENTICATED_READ',
          'PAGE_RENDER_READ', 'CUSTOMER_AI', 'CHECKOUT_CREATE', 'CHECKOUT_CREATE_DAY', 'EXPORT_CREATE',
          'PROFILE_WRITE', 'PROFILE_WRITE_DAY', 'DOCUMENT_WRITE', 'DOCUMENT_WRITE_DAY', 'SUPPORT_WRITE',
          'SUPPORT_WRITE_DAY', 'STAFF_SUPPORT_WRITE', 'STAFF_SUPPORT_WRITE_DAY', 'ACCESS_REPLY_DAY',
          'REFUND_CREATE', 'REFUND_CREATE_DAY', 'UNSUBSCRIBE_LINK', 'PAGE_TIMING', 'PAGE_TIMING_ALL')


def select(env, names):
    return {name: env[name] for name in names if name in env}


def failure_code(error):
    # A source check can add a path after the code. The publish log needs only the stable category.
    if isinstance(error, (ArchiveError, RuntimeError)):
        code = str(error).partition(':')[0]
        if re.fullmatch('[A-Z][A-Z0-9_]{1,90}', code):
            return code
    if isinstance(error, subprocess.CalledProcessError):
        return f'BUILD_COMMAND_EXIT_{error.returncode}'
    if isinstance(error, FileNotFoundError):
        return 'REQUIRED_EXECUTABLE_OR_FILE_MISSING'
    if isinstance(error, subprocess.TimeoutExpired):
        return 'RELEASE_COMMAND_TIMED_OUT'
    return 'RELEASE_CONFIGURATION_OR_RUNTIME_INVALID'


def release_target(root):
    with (root / '.replit').open('rb') as config:
        target = tomllib.load(config).get('deployment', {}).get('deploymentTarget')
    require(target in ('vm', 'autoscale'), 'REPLIT_RELEASE_PROFILE_REQUIRED')
    return target


def build(root, env, *, workspace_worker=False):
    from replit_source import verify_source
    from release_manifest import record_verified_build
    sha, digest = env.get('VALO_RELEASE_SHA', ''), env.get('VALO_RELEASE_SOURCE_SHA256', '')
    verify_source(root, sha, digest)
    mode = env.get('VALO_ENVIRONMENT') or 'production'
    if not workspace_worker:
        require(mode in ('production', 'staging'), 'REPLIT_PRODUCTION_DEPLOYMENT_REQUIRED')
    public = {**select(env, PUBLIC_BUILD_ENV), 'NODE_ENV': 'production', 'VALO_ENVIRONMENT': mode,
              'BASE_PATH': '/', 'CI': 'true', 'NEXT_TELEMETRY_DISABLED': '1', 'COREPACK_ENABLE_DOWNLOAD_PROMPT': '0'}
    if workspace_worker:
        from replit_preview import workspace_origin, PREVIEW_WORKER
        workspace_origin(env)
        require(release_target(root) == 'autoscale', 'PREVIEW_REQUIRES_AUTOSCALE_SOURCE')
        require(not env.get('CLERK_PUBLISHABLE_KEY') or env['CLERK_PUBLISHABLE_KEY'].startswith('pk_test_'),
                'PREVIEW_REQUIRES_TEST_SIGNIN')
        public.update(VALO_WORKER_TOPOLOGY=PREVIEW_WORKER, VALO_ENVIRONMENT='development')
    if public.get('CLERK_PUBLISHABLE_KEY', '').startswith('pk_test_'):
        # Next embeds these settings in the browser bundle. A test instance connects to its own frontend API.
        public.pop('CLERK_PROXY_URL', None)
    # Next embeds the paused-worker UI at build time. Only the verified export selects it.
    if not workspace_worker and release_target(root) == 'autoscale':
        public['VALO_WORKER_TOPOLOGY'] = AUTOSCALE_TOPOLOGY
    # Corepack selects the repository's exact packageManager version, independent of a workspace installation.
    pnpm = ['corepack', 'pnpm']
    steps = [('FROZEN_INSTALL', ['install', '--frozen-lockfile', '--prod=false']),
             ('API_BUILD', ['--filter', '@workspace/api-server', 'run', 'build']),
             ('WEB_BUILD', ['--filter', '@workspace/valo', 'run', 'build'])]
    for stage, args in steps:
        try:
            result = subprocess.run([*pnpm, *args], cwd=root, env=public)
        except FileNotFoundError:
            raise ArchiveError('REPLIT_BUILD_COREPACK_MISSING') from None
        require(result.returncode == 0, f'{stage}_EXIT_{abs(result.returncode)}')
    verify_source(root, sha, digest)
    record_verified_build(root, sha)


def restricted_dsn(value, login):
    url = urlsplit(value or '')
    require(url.scheme in ('postgres', 'postgresql') and unquote(url.username or '') == login and
            url.hostname and url.path.strip('/') and not url.fragment and
            all(key in ('sslmode', 'channel_binding', 'connect_timeout', 'application_name')
                for key, _ in parse_qsl(url.query, keep_blank_values=True)), 'RESTRICTED_DATABASE_BINDING_REQUIRED')
    return value


def serving_environment(env, autoscale=False):
    require(env.get('NODE_ENV') == 'production' and env.get('VALO_ENVIRONMENT') in ('production', 'staging') and
            any(value for key, value in env.items() if key == 'REPLIT_DEPLOYMENT' or key.startswith('REPLIT_DEPLOYMENT_')),
            'REPLIT_PRODUCTION_DEPLOYMENT_REQUIRED')
    scoped = select(env, (*RUNTIME_ENV, *('VALO_LIMIT_' + limit for limit in LIMITS)))
    scoped['REPLIT_DEPLOYMENT'] = '1'
    # Replit's DATABASE_URL and PostgreSQL owner aliases are never copied into this environment.
    scoped['DATABASE_URL'] = restricted_dsn(env.get('VALO_SERVICE_DATABASE_URL'), 'valo_service_login')
    if env.get('VALO_CUSTOMER_DATABASE_URL') or autoscale:
        scoped['VALO_CUSTOMER_DATABASE_URL'] = restricted_dsn(env.get('VALO_CUSTOMER_DATABASE_URL'), 'valo_workspace_login')
    scoped.update(BASE_PATH='/', PORT=str(API_PORT), VALO_WEB_PORT=str(WEB_PORT), VALO_FRONTEND_PORT=str(WEB_PORT))
    if autoscale:
        require(env.get('VALO_WORKER_TOPOLOGY', AUTOSCALE_TOPOLOGY) == AUTOSCALE_TOPOLOGY and
                env.get('VALO_WORKER_REPLICAS', '0') == '0' and
                not any(env.get(name) for name in ('VALO_WORKER_HEALTH_PORT', 'VALO_EXTERNAL_MONITORING',
                                                    'VALO_WORKER_MONITOR_URL', 'VALO_OPERATIONS_MONITOR_URL')),
                'AUTOSCALE_PAUSED_WORKER_CONFIGURATION_REQUIRED')
        scoped.update(VALO_WORKER_TOPOLOGY=AUTOSCALE_TOPOLOGY, VALO_WORKER_REPLICAS='0')
        return scoped
    require(env.get('VALO_WORKER_TOPOLOGY') != AUTOSCALE_TOPOLOGY, 'REPLIT_RELEASE_PROFILE_MISMATCH')
    if env.get('VALO_DRAFTER_DATABASE_URL'):
        scoped['VALO_DRAFTER_DATABASE_URL'] = restricted_dsn(env['VALO_DRAFTER_DATABASE_URL'], 'valo_drafter_login')
    chromium = shutil.which('chromium', path=env.get('PATH', ''))
    require(chromium, 'REPLIT_CHROMIUM_REQUIRED')
    return {**scoped, 'CHROMIUM_EXECUTABLE_PATH': chromium, 'VALO_WORKER_HEALTH_PORT': str(WORKER_HEALTH_PORT)}


def ingress_configuration(env, launched):
    origin = urlsplit(env.get('VALO_TRUSTED_ORIGIN', ''))
    require(origin.scheme == 'https' and not origin.username and not origin.password and origin.path in ('', '/')
            and not origin.query and not origin.fragment and origin.port in (None, 443)
            and re.fullmatch(r'[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?', origin.hostname or ''),
            'REPLIT_SITE_ORIGIN_REQUIRED')
    ranges = [item.strip() for item in env.get('VALO_TRUSTED_PROXY_CIDRS', '').split(',')]
    require(1 <= len(ranges) <= 16 and all(item and '%' not in item for item in ranges),
            'REPLIT_INGRESS_PROXY_RANGES_REQUIRED')
    try:
        networks = [ipaddress.ip_network(item, strict=False) for item in ranges]
    except ValueError:
        raise ArchiveError('REPLIT_INGRESS_PROXY_RANGES_REQUIRED') from None
    require(all(network.prefixlen > 0 for network in networks), 'REPLIT_INGRESS_PROXY_RANGES_REQUIRED')

    def route(port, paths=None):
        proxy = {'handler': 'reverse_proxy', 'upstreams': [{'dial': f'127.0.0.1:{port}'}],
                 'headers': {'request': {'delete': ['Forwarded', 'X-Real-IP'],
                                         'set': {'Host': [origin.hostname], 'X-Forwarded-Host': [origin.hostname],
                                                 'X-Forwarded-Proto': ['https'],
                                                 'X-Forwarded-For': ['{http.vars.client_ip}']}}}}
        # Upstreams start alongside Caddy on both Autoscale and Reserved VM; retry dialing through cold boot.
        proxy['load_balancing'] = {'try_duration': '8s', 'try_interval': '75ms',
                                   'retry_match': [{'method': ['GET', 'HEAD']}]}
        return {**({'match': [{'path': paths}]} if paths else {}), 'handle': [proxy], 'terminal': True}

    # During rehearsal even a request for a static Next asset goes through the API's existing launch gate.
    routes = [route(API_PORT, ['/api', '/api/*']), route(WEB_PORT)] if launched else [route(API_PORT)]
    server = {'listen': [f':{INGRESS_PORT}'], 'routes': routes,
              'trusted_proxies': {'source': 'static', 'ranges': [str(network) for network in networks]},
              'trusted_proxies_strict': 1}
    return {'admin': {'disabled': True}, 'apps': {'http': {'servers': {'valo': server}}}}


def ingress_command(state, env, configuration):
    binary = shutil.which('caddy', path=env.get('PATH', ''))
    require(binary, 'REPLIT_INGRESS_BINARY_REQUIRED')
    path = state / 'ingress.json'
    require(not path.is_symlink(), 'HOST_CONFIG_LINK_FORBIDDEN')
    path.write_text(json.dumps(configuration))
    path.chmod(0o600)
    return [binary, 'run', '--config', str(path)]


if __name__ == '__main__':
    try:
        require(sys.argv[1:] == ['build'], 'REPLIT_RELEASE_BUILD_COMMAND_REQUIRED')
        build(Path(__file__).resolve().parents[2], os.environ)
    except Exception as error:
        print('REPLIT_RELEASE_BUILD_FAILED ' + failure_code(error), file=sys.stderr)
        sys.exit(1)

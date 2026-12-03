"""Serve the compiled customer website in its Replit workspace with an isolated preview catalogue."""
import json
import os
from pathlib import Path
import re
import shutil
import secrets
import signal
import subprocess
import sys
import threading
from urllib.parse import urlencode

from recovery_archive import require, private_regular
from release_manifest import verify
from replit_release import (API_PORT, AUTOSCALE_TOPOLOGY, HOST_ENV, WEB_PORT, WORKER_HEALTH_PORT, build, failure_code,
                            ingress_command, ingress_configuration, release_target, select)
from replit_source import verify_source
from runtime_host import recover_previous, runtime_commands, supervise, web_environment, WEB_STOP_GRACE_SECONDS

PREVIEW_WORKER = 'replit-workspace-preview'


def workspace_origin(env):
    require(not any(v for k, v in env.items() if k == 'REPLIT_DEPLOYMENT' or k.startswith('REPLIT_DEPLOYMENT_')),
            'PREVIEW_REFUSES_DEPLOYMENT')
    require(env.get('VALO_ENVIRONMENT', '') in ('', 'development') and not env.get('VALO_RUNTIME_ACTIVATION'),
            'PREVIEW_REQUIRES_WORKSPACE_PROFILE')
    domain = env.get('REPLIT_DEV_DOMAIN', '')
    require(re.fullmatch(r'[a-z0-9-]+(?:\.[a-z0-9-]+)*\.replit\.dev', domain), 'REPLIT_WORKSPACE_PREVIEW_REQUIRED')
    return 'https://' + domain


def preview_environments(env, socket, session_secret, *, worker=False, storage_root=None):
    origin = workspace_origin(env)
    base = {**select(env, HOST_ENV), 'VALO_TRUSTED_ORIGIN': origin, 'VALO_TRUSTED_PROXY_CIDRS': '127.0.0.1/32',
            'VALO_WORKER_TOPOLOGY': AUTOSCALE_TOPOLOGY, 'VALO_WORKER_REPLICAS': '0', 'BASE_PATH': '/',
            'VALO_WEB_PORT': str(WEB_PORT), 'PORT': str(API_PORT)}
    if worker:
        base.update(VALO_WORKER_TOPOLOGY=PREVIEW_WORKER, VALO_WORKER_REPLICAS='1')
    public_key = env.get('CLERK_PUBLISHABLE_KEY', '')
    private_key = env.get('CLERK_SECRET_KEY', '')
    require((not public_key or public_key.startswith('pk_test_')) and
            (not private_key or private_key.startswith('sk_test_')), 'PREVIEW_REQUIRES_TEST_SIGNIN')
    if public_key:
        base['CLERK_PUBLISHABLE_KEY'] = public_key
    # Replit also supplies the future published hostname here. Development Clerk uses
    # the frontend API named by its test key. The release site's proxy belongs to a live key.
    def connection(role):
        return 'postgresql://' + role + '@localhost/valo_preview?' + urlencode({'host': socket.as_posix(), 'port': '5432'})
    api = {**base, 'NODE_ENV': 'development', 'VALO_ENVIRONMENT': 'development', 'SESSION_SECRET': session_secret,
           'DATABASE_URL': connection('valo_service_login'), 'VALO_CUSTOMER_DATABASE_URL': connection('valo_workspace_login'),
           'VALO_CUSTOMER_AI_ENABLED': 'false', 'VALO_SANDBOX_CHECKOUT_ENABLED': 'false',
           'VALO_SANDBOX_REFUNDS_ENABLED': 'false', 'VALO_SANDBOX_DISPUTES_ENABLED': 'false',
           'VALO_EMAIL_OUTBOX_ENABLED': 'false'}
    if worker:
        api['VALO_PREVIEW_EXPORT_DIRECTORY'] = str((storage_root or socket.parent) / 'exports')
    if private_key:
        api['CLERK_SECRET_KEY'] = private_key
    web = {**web_environment(base), 'NODE_ENV': 'production', 'VALO_DEVELOPMENT_SITE': 'compiled'}
    return base, api, web


def worker_environment(api):
    chromium = shutil.which('chromium', path=api.get('PATH', ''))
    require(chromium, 'REPLIT_CHROMIUM_REQUIRED')
    keys = (*HOST_ENV, 'NODE_ENV', 'VALO_ENVIRONMENT', 'DATABASE_URL', 'VALO_CUSTOMER_DATABASE_URL',
            'VALO_WORKER_TOPOLOGY', 'VALO_WORKER_REPLICAS', 'VALO_PREVIEW_EXPORT_DIRECTORY',
            'VALO_CUSTOMER_AI_ENABLED', 'VALO_SANDBOX_CHECKOUT_ENABLED', 'VALO_SANDBOX_REFUNDS_ENABLED',
            'VALO_SANDBOX_DISPUTES_ENABLED', 'VALO_EMAIL_OUTBOX_ENABLED', 'VALO_PRIVACY_KEYRING')
    return {**select(api, keys), 'VALO_EXPORT_CONCURRENCY': '1', 'CHROMIUM_EXECUTABLE_PATH': chromium,
            'VALO_WORKER_HEALTH_PORT': str(WORKER_HEALTH_PORT)}


def compiled_worker_enabled(root):
    config = json.loads((root / 'artifacts/valo/.next/required-server-files.json').read_bytes())['config']['env']
    paused = config.get('NEXT_PUBLIC_VALO_WORKER_PAUSED')
    require(paused in ('true', 'false'), 'PREVIEW_WORKER_BUILD_CONFIGURATION_REQUIRED')
    if paused == 'false':
        require(config.get('NEXT_PUBLIC_VALO_ENVIRONMENT') == 'development', 'PRIVATE_PREVIEW_WORKER_BUILD_REQUIRED')
    return paused == 'false'


def run_preview(root, env):
    import fcntl
    workspace_origin(env)
    require(release_target(root) == 'autoscale', 'PREVIEW_REQUIRES_AUTOSCALE_SOURCE')
    host_state = Path.home() / '.local/state/valo-customer-preview'
    persistent = root / '.local/valo-private-preview/runtime'
    state = persistent if persistent.exists() else host_state
    require(state.is_dir() and state.resolve() == state and state.stat().st_uid == os.getuid() and
            not state.stat().st_mode & 0o077, 'PRIVATE_PREVIEW_PREPARATION_REQUIRED')
    pin_path = state / 'release.json'
    private_regular(pin_path)
    pins = json.loads(pin_path.read_bytes())
    verify_source(root, pins['releaseSha'], pins['sourceSha256'])
    verify(root, pins['releaseSha'])
    if state == persistent:
        host_state.mkdir(mode=0o700, parents=True, exist_ok=True)
        require(host_state.resolve() == host_state and host_state.stat().st_uid == os.getuid() and
                not host_state.stat().st_mode & 0o077, 'PRIVATE_PREVIEW_PREPARATION_REQUIRED')
        (host_state / 'socket').mkdir(mode=0o700, exist_ok=True)
    socket, data = host_state / 'socket', state / 'pgdata'
    require(all(p.is_dir() and p.resolve() == p and p.stat().st_uid == os.getuid() and
                not p.stat().st_mode & 0o077 for p in (socket, data)), 'PRIVATE_PREVIEW_DATABASE_REQUIRED')
    core = select(env, HOST_ENV)
    secret_path = host_state / 'session-secret'
    if state == persistent and not secret_path.exists():
        try:
            with secret_path.open('x') as output:
                output.write(secrets.token_urlsafe(48))
        except FileExistsError:
            pass  # A concurrent starter created the same host-local secret.
    private_regular(secret_path)
    secret = secret_path.read_text().strip()
    require(len(secret) >= 32, 'PREVIEW_SESSION_SECRET_REQUIRED')
    worker = compiled_worker_enabled(root)
    base, api, web = preview_environments(env, socket, secret, worker=worker, storage_root=state)
    api['VALO_PREVIEW_PUBLICATION_DIRECTORY'] = str(state / 'publication')
    environments = {'ingress': core, 'web': web, 'api': api}
    if worker:
        keyring = state / 'privacy-keyring'
        private_regular(keyring)
        api['VALO_PRIVACY_KEYRING'] = keyring.read_text().strip()
        require(bool(api['VALO_PRIVACY_KEYRING']), 'PREVIEW_PRIVACY_KEYRING_REQUIRED')
        exports = state / 'exports'
        exports.mkdir(mode=0o700, exist_ok=True)
        require(exports.is_dir() and exports.resolve() == exports and exports.stat().st_uid == os.getuid()
                and not exports.stat().st_mode & 0o077, 'PRIVATE_PREVIEW_EXPORT_DIRECTORY_REQUIRED')
        environments['worker'] = worker_environment(api)
    with (host_state / 'run.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        status = subprocess.run(['pg_ctl', '-D', str(data), 'status'], env=core, stdout=subprocess.DEVNULL)
        if status.returncode == 3:
            subprocess.run(['pg_ctl', '-D', str(data), '-l', str(state / 'postgres.log'), '-w', 'start'], env=core, check=True)
        else:
            require(status.returncode == 0, 'PREVIEW_DATABASE_STATUS_FAILED')
        ident = subprocess.run(['psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-h', str(socket), '-p', '5432',
                                '-U', 'valo_service_login', '-d', 'valo_preview', '-c',
                                'SELECT environment,instance_id, current_setting(\'listen_addresses\') FROM public.valo_runtime_identity WHERE singleton'],
                               env=core, capture_output=True, text=True, check=True, timeout=8)
        require(ident.stdout.strip() == 'development|' + pins['databaseId'] + '|', 'PREVIEW_DATABASE_IDENTITY_MISMATCH')
        commands = runtime_commands(root, base)
        commands['api'].append('--loopback')
        commands = {'ingress': ingress_command(host_state, base, ingress_configuration(base, True)), **commands}
        recover_previous(host_state, maximum_services=4)
        stopped = threading.Event()
        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, lambda *_: stopped.set())
        print('Valo workspace preview is starting. ' +
              ('Starting the supervised export worker.' if worker else 'The background worker is paused.'), flush=True)
        supervise(commands, root / 'artifacts/api-server', core, host_state, stopped,
                  environments=environments,
                  graces={'ingress': WEB_STOP_GRACE_SECONDS, 'web': WEB_STOP_GRACE_SECONDS})


if __name__ == '__main__':
    try:
        os.umask(0o077)
        root = Path(__file__).resolve().parents[2]
        if sys.argv[1:] == ['build-with-worker']:
            build(root, os.environ, workspace_worker=True)
        else:
            require(not sys.argv[1:], 'UNKNOWN_PREVIEW_COMMAND')
            run_preview(root, os.environ)
    except Exception as error:
        print('REPLIT_PREVIEW_FAILED ' + failure_code(error), file=sys.stderr)
        sys.exit(1)

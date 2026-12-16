"""Outer web app and API process supervision for one POSIX host, with an optional worker.

Production verifies the built release and database-bound private rehearsal gate
before spawning services, and staging the built release and its own gate. Customer
traffic stays closed until the recorded launch approval. Only a prepared Replit
deployment starts an ingress, which reads the same gate as the API.
"""
from collections import deque
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import threading
import time

from operator_journal import error_code
from recovery_archive import require, private_regular
from replit_release import AUTOSCALE_TOPOLOGY

STOP_GRACE_SECONDS = 90
# The web app renders pages and holds no work of its own, so it gets less time to finish what it is
# answering (docs/architecture/packaging.md, slice 2).
WEB_STOP_GRACE_SECONDS = 15
STOP_GRACES = {'web': WEB_STOP_GRACE_SECONDS}
# How long a stop waits for a group to end after killing it, before it says the exit is unconfirmed.
KILL_CONFIRM_SECONDS = 5
RESTART_WINDOW_SECONDS = 600
MAX_RESTARTS = 3
# The order the supervisor starts its processes in, and stops them in: the web app first, so that it
# stops asking the API for pages before the API closes, and the API before the worker supervisor.
SERVICES = ('web', 'api', 'worker')
# The host's modes, each the profile it runs (docs/architecture/launch-profiles.md): NODE_ENV and
# VALO_ENVIRONMENT must say the same, so a staging host cannot start production's processes or the reverse.
MODE_NODE_ENV = {'development': 'development', 'staging': 'production', 'production': 'production'}
MODE_PROFILE_NAMES = {'development': ('', 'development'), 'staging': ('staging',), 'production': ('', 'production')}
# The activation each deployed mode runs before it starts anything, and the refusal it reports.
GATES = {'production': ('--activate-rehearsal', 'PRODUCTION_ACTIVATION_NOT_APPROVED'),
         'staging': ('--activate-staging', 'STAGING_ACTIVATION_REFUSED')}


def require_mode(mode, env):
    """The host's mode must be the profile its environment names, and development no deployment."""
    require(mode in MODE_NODE_ENV, 'HOST_RELEASE_REQUIRED')
    require(sys.platform == 'linux' and env.get('NODE_ENV') == MODE_NODE_ENV[mode] and
            env.get('VALO_ENVIRONMENT', '') in MODE_PROFILE_NAMES[mode], 'EXPLICIT_LINUX_HOST_MODE_REQUIRED')
    deployed = any(v for k, v in env.items() if k.startswith('REPLIT_DEPLOYMENT'))
    require(mode != 'development' or not deployed, 'DEPLOYED_DEVELOPMENT_FORBIDDEN')


def runtime_configuration(path, env):
    private_regular(path)
    config = json.loads(path.read_text())
    require(set(config) == {'version', 'sourceRoot', 'stateDirectory', 'releaseSha', 'mode'}, 'HOST_CONFIG_INVALID')
    require(config['version'] == 1 and config['mode'] in MODE_NODE_ENV and
            re.fullmatch(r'[a-f0-9]{40}', config['releaseSha']), 'HOST_RELEASE_REQUIRED')
    require_mode(config['mode'], env)
    for name in ('sourceRoot', 'stateDirectory'):
        path = Path(config[name])
        require(path.is_absolute() and path == path.resolve() and path.is_dir(), 'CANONICAL_HOST_DIRECTORY_REQUIRED')
    state = Path(config['stateDirectory']).stat()
    require(state.st_uid == os.getuid() and not state.st_mode & 0o077, 'PRIVATE_HOST_STATE_REQUIRED')
    if config['mode'] in GATES:
        from release_manifest import verify
        verify(Path(config['sourceRoot']), config['releaseSha'])
        require(env.get('VALO_RELEASE_SHA') == config['releaseSha'], 'PINNED_HOST_RELEASE_REQUIRED')
    else:
        revision = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=config['sourceRoot'], env=process_environment(env),
                                  capture_output=True, timeout=10)
        require(revision.returncode == 0 and revision.stdout.decode().strip() == config['releaseSha'], 'PINNED_HOST_RELEASE_REQUIRED')
    return config


# A service login's connection goes only to the process that uses it (docs/architecture/service-logins.md):
# drafting's to the worker, whose preparation job drafts, and review's and the publisher's to no serving
# process, since only an operator's command runs reviews or publishes. The migration command's connection
# is an operator's too (docs/architecture/packaging.md, slice 3). The passwords that enable the logins
# belong to no serving process: each login's script reads its own when an operator enables it, the API's
# and the worker's own login (valo_service_login, their DATABASE_URL outside development) among them.
SERVICE_LOGIN_CONNECTIONS = {'VALO_DRAFTER_DATABASE_URL': ('worker',), 'VALO_REVIEWER_DATABASE_URL': (),
                             'VALO_PUBLISHER_DATABASE_URL': (), 'VALO_MIGRATION_DATABASE_URL': ()}
SERVICE_LOGIN_PASSWORDS = {'VALO_DRAFTER_LOGIN_PASSWORD', 'VALO_REVIEWER_LOGIN_PASSWORD', 'VALO_PUBLISHER_LOGIN_PASSWORD',
                           'VALO_WORKSPACE_LOGIN_PASSWORD', 'VALO_SERVICE_LOGIN_PASSWORD'}


def process_environment(env, name=None):
    """The environment the API or the worker starts with: `name` is 'api' or 'worker', or None for a
    process that serves neither, such as the release check, which gets no service login's connection.
    The web app's is web_environment's."""
    # Backup credentials and unsafe process startup hooks do not belong to serving processes.
    forbidden = {'VALO_RESTIC_PASSWORD', 'VALO_BACKUP_MONITOR_URL', 'NODE_OPTIONS', 'NODE_PATH', 'PYTHONPATH',
                 'PYTHONSTARTUP', 'LD_PRELOAD', 'BASH_ENV', 'ENV', *SERVICE_LOGIN_PASSWORDS}
    return {k: v for k, v in env.items() if k not in forbidden and not k.startswith(('AWS_', 'RESTIC_'))
            and name in SERVICE_LOGIN_CONNECTIONS.get(k, (name,))}


# The web app's own configuration: what its server reads, and nothing else. It opens no database, signs
# no session and calls no provider, so no connection string, key or password reaches it.
WEB_ENVIRONMENT = ('PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'NODE_ENV', 'BASE_PATH', 'VALO_ENVIRONMENT',
                   'VALO_TRUSTED_ORIGIN', 'VALO_WORKER_TOPOLOGY', 'VALO_PAGE_TIMING', 'CLERK_PUBLISHABLE_KEY',
                   'CLERK_PROXY_URL')
MAX_LOG_BYTES = 10_000_000


def service_port(env, name):
    value = env.get(name, '')
    require(re.fullmatch(r'[1-9][0-9]{0,4}', value) is not None and int(value) <= 65535, 'HOST_PORTS_INVALID')
    return int(value)


def web_environment(env):
    """The web app's environment: the names in WEB_ENVIRONMENT that are set, and the API's address on this
    host's loopback, from PORT, which a page render reaches without crossing a network."""
    api, web = service_port(env, 'PORT'), service_port(env, 'VALO_WEB_PORT')
    require(api != web, 'HOST_PORTS_INVALID')
    return {**{name: env[name] for name in WEB_ENVIRONMENT if name in env}, 'NEXT_TELEMETRY_DISABLED': '1',
            'VALO_API_INTERNAL_ORIGIN': f'http://127.0.0.1:{api}'}


def runtime_commands(root, env):
    """Each process's command, in SERVICES' order, from the built release under `root`: the web app's
    compiled build, and the API's and the worker supervisor's bundles. A missing or linked file refuses."""
    dist, web = root / 'artifacts/api-server/dist', root / 'artifacts/valo'
    autoscale = env.get('VALO_WORKER_TOPOLOGY') == AUTOSCALE_TOPOLOGY
    bundles = ('index.mjs',) if autoscale else ('index.mjs', 'export-supervisor.mjs', 'export-worker.mjs')
    for name in bundles:
        require((dist / name).is_file() and not (dist / name).is_symlink(), 'BUILT_RUNTIME_REQUIRED')
    build = web / '.next/BUILD_ID'
    require(build.is_file() and not build.is_symlink() and (web / '.next').resolve() == web / '.next', 'BUILT_WEB_REQUIRED')
    next_bin = web / 'node_modules/next/dist/bin/next'
    require(next_bin.is_file(), 'BUILT_WEB_REQUIRED')
    port = str(service_port(env, 'VALO_WEB_PORT'))
    commands = {'web': ['node', str(next_bin), 'start', str(web), '--hostname', '127.0.0.1', '--port', port],
                'api': ['node', str(dist / 'index.mjs')]}
    if not autoscale:
        commands['worker'] = ['node', str(dist / 'export-supervisor.mjs')]
    return commands


def production_gate(config, env, read_launch=False):
    """A deployed mode's own activation, which checks its configuration and binds its database, before any
    process starts. Development has none."""
    if config['mode'] not in GATES: return
    option, refusal = GATES[config['mode']]
    gate = Path(config['sourceRoot']) / 'artifacts/api-server/dist/production-preflight.mjs'
    require(gate.is_file() and not gate.is_symlink(), 'BUILT_PRODUCTION_GATE_REQUIRED')
    result = subprocess.run(['node', str(gate), option], cwd=config['sourceRoot'], env=env, capture_output=True, timeout=30)
    # Do not use --configuration-only, set NODE_ENV=development or invent an override.
    require(result.returncode == 0, refusal)
    if read_launch:
        report = json.loads(result.stdout.splitlines()[-1])
        if config['mode'] == 'staging':
            require(report.get('profile') == 'staging' and report.get('runtimeReady') is True and
                    report.get('launchReady') is False, refusal)
            return True
        require(config['mode'] == 'production', refusal)
        require(report.get('runtimeReady') is True and type(report.get('launchReady')) is bool and
                report.get('customerTrafficEnabled') is report['launchReady'], refusal)
        return report['customerTrafficEnabled']


def group_alive(pid):
    try: os.killpg(pid, 0); return True
    except ProcessLookupError: return False


def process_identity(pid):
    try:
        path = Path('/proc') / str(pid)
        tail = (path / 'stat').read_text().rsplit(')', 1)[1].split()
        return {'pid': pid, 'startTicks': tail[19], 'uid': path.stat().st_uid, 'group': int(tail[2])}
    except FileNotFoundError: return None


def recover_previous(state, grace=STOP_GRACE_SECONDS, maximum_services=len(SERVICES)):
    journal = state / 'runtime-children.json'
    if not journal.exists(): return
    private_regular(journal)
    records = json.loads(journal.read_text())
    require(isinstance(records, list) and len(records) <= maximum_services, 'HOST_PROCESS_JOURNAL_INVALID')
    for record in records:
        require(set(record) == {'pid', 'startTicks', 'uid', 'group'} and type(record['pid']) is int and
                record['pid'] > 1 and record['group'] == record['pid'] and record['uid'] == os.getuid(), 'HOST_PROCESS_JOURNAL_INVALID')
        current = process_identity(record['pid'])
        if current and current != record:
            continue  # PID reuse is not permission to signal an unrelated process.
        if current or group_alive(record['pid']):
            try: os.killpg(record['pid'], signal.SIGTERM)
            except ProcessLookupError: pass
        until = time.monotonic() + grace
        while group_alive(record['pid']) and time.monotonic() < until: time.sleep(0.05)
        if group_alive(record['pid']):
            try: os.killpg(record['pid'], signal.SIGKILL)
            except ProcessLookupError: pass
            kill_until = time.monotonic() + KILL_CONFIRM_SECONDS
            while group_alive(record['pid']) and time.monotonic() < kill_until: time.sleep(0.05)
        require(not group_alive(record['pid']), 'PREVIOUS_HOST_GROUP_STILL_PRESENT')


def record_children(state, records):
    target, temporary = state / 'runtime-children.json', state / 'runtime-children.tmp'
    require(not target.is_symlink() and not temporary.is_symlink(), 'HOST_PROCESS_JOURNAL_LINK_FORBIDDEN')
    temporary.write_text(json.dumps(records))
    temporary.chmod(0o600)
    temporary.replace(target)


def stop_group(child, grace=STOP_GRACE_SECONDS):
    child.poll()  # Reap our direct child before testing its process group.
    if not group_alive(child.pid): return True
    try: os.killpg(child.pid, signal.SIGTERM)
    except ProcessLookupError: return True
    until = time.monotonic() + grace
    while time.monotonic() < until:
        child.poll()
        if not group_alive(child.pid): return True
        time.sleep(0.05)
    try: os.killpg(child.pid, signal.SIGKILL)
    except ProcessLookupError: pass
    until = time.monotonic() + KILL_CONFIRM_SECONDS
    while time.monotonic() < until:
        child.poll()
        if not group_alive(child.pid): return False  # Forced termination is not a clean drain.
        time.sleep(0.05)
    raise RuntimeError('HOST_CHILD_EXIT_UNCONFIRMED')


def _should_forward_logs(env):
    return env.get('VALO_HOST_FORWARD_LOGS') == '1' or env.get('VALO_WORKER_TOPOLOGY') == 'replit-autoscale-web'


def _pump_child_logs(name, pipe, log_file, forward):
    try:
        while True:
            chunk = pipe.readline()
            if not chunk:
                break
            try:
                log_file.write(chunk)
                log_file.flush()
            except Exception:
                pass
            if forward:
                try:
                    # Forward child output to stderr so stdout stays strictly JSON lifecycle events.
                    sys.stderr.buffer.write(f'[{name}] '.encode('utf-8') + chunk)
                    sys.stderr.buffer.flush()
                except Exception:
                    pass
    finally:
        try:
            pipe.close()
        except Exception:
            pass
        try:
            log_file.close()
        except Exception:
            pass


def supervise(commands, cwd, env, state, stopped, grace=STOP_GRACE_SECONDS, restart_delay=5, poll=0.2,
              environments=None, graces=None):
    children, history, logs, pump_threads, identities = {}, {name: deque() for name in commands}, {}, {}, {}
    clean = True
    forward_logs = _should_forward_logs(env)
    def start(name):
        log = state / (name + '-private.log')
        require(not log.is_symlink(), 'HOST_LOG_LINK_FORBIDDEN')
        if log.exists() and log.stat().st_size >= MAX_LOG_BYTES:
            rotated = state / (name + '-private.log.1')
            require(not rotated.is_symlink(), 'HOST_LOG_LINK_FORBIDDEN')
            log.replace(rotated)
        log_file = log.open('ab')
        guarded = [sys.executable, str(Path(__file__).with_name('parent_guard.py')), str(os.getpid()), *commands[name]]
        child_env = (environments or {}).get(name, env)
        if forward_logs:
            child = subprocess.Popen(guarded, cwd=cwd, env=child_env, stdin=subprocess.DEVNULL,
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True, close_fds=True)
            t = threading.Thread(target=_pump_child_logs, args=(name, child.stdout, log_file, True), daemon=True)
            t.start()
            pump_threads[name] = t
        else:
            logs[name] = log_file
            child = subprocess.Popen(guarded, cwd=cwd, env=child_env, stdin=subprocess.DEVNULL,
                                     stdout=log_file, stderr=log_file, start_new_session=True, close_fds=True)
        children[name] = child
        identity = process_identity(children[name].pid)
        require(identity is not None and identity['group'] == identity['pid'], 'HOST_PROCESS_IDENTITY_UNCONFIRMED')
        identities[name] = identity
        record_children(state, list(identities.values()))
        print(json.dumps({'event': 'runtime_host.started', 'service': name}), flush=True)
    try:
        for name in commands: start(name)
        while not stopped.wait(poll):
            for name, child in list(children.items()):
                if child.poll() is None: continue
                # An orphaned worker must finish its drain before a replacement supervisor starts.
                clean_exit = stop_group(child, (graces or {}).get(name, grace))
                require(clean_exit, 'HOST_DRAIN_FAILED')
                if name in logs:
                    logs.pop(name).close()
                if name in pump_threads:
                    pump_threads.pop(name).join(timeout=2)
                now = time.monotonic()
                while history[name] and now - history[name][0] > RESTART_WINDOW_SECONDS: history[name].popleft()
                require(len(history[name]) < MAX_RESTARTS, 'HOST_RESTART_BUDGET_EXHAUSTED')
                history[name].append(now)
                print(json.dumps({'event': 'runtime_host.restart', 'service': name, 'attempt': len(history[name])}), flush=True)
                if stopped.wait(restart_delay): break
                start(name)
    finally:
        # In the order they started: the web app, then the API, before the worker supervisor, whose
        # existing drain budget is 80 seconds.
        for name, child in children.items():
            try: clean = stop_group(child, (graces or {}).get(name, grace)) and clean
            except Exception: clean = False
        for log in logs.values(): log.close()
        for t in pump_threads.values(): t.join(timeout=2)
        if clean: record_children(state, [])
    require(clean, 'HOST_SHUTDOWN_UNCONFIRMED')


def run(path, env, stopped, replit=False):
    import fcntl
    os.umask(0o077)
    config = runtime_configuration(path, env)
    if env.get('VALO_WORKER_TOPOLOGY') == AUTOSCALE_TOPOLOGY:
        require(replit and config['mode'] in ('production', 'staging') and env.get('VALO_WORKER_REPLICAS') == '0',
                'AUTOSCALE_PAUSED_WORKER_CONFIGURATION_REQUIRED')
    child_env = process_environment(env)
    state = Path(config['stateDirectory'])
    lock_path = state / 'runtime-host.lock'
    require(not lock_path.is_symlink(), 'HOST_LOCK_LINK_FORBIDDEN')
    with lock_path.open('a') as lock:
        try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: raise RuntimeError('RUNTIME_HOST_ALREADY_RUNNING') from None
        root = Path(config['sourceRoot'])
        # The ports and the build are checked before the release gate runs, and nothing starts without them.
        commands = runtime_commands(root, env)
        environments = {name: web_environment(env) if name == 'web' else process_environment(env, name)
                        for name in commands}
        if config['mode'] in GATES:
            # Keep worker heartbeat and alert files in the private state directory, outside the verified release tree.
            operations_dir = str(state / 'operations')
            for name in ('api', 'worker'):
                if name in environments:
                    environments[name]['VALO_OPERATIONS_DIR'] = operations_dir
        graces = STOP_GRACES
        if replit:
            from replit_release import HOST_ENV, ingress_configuration, ingress_command, select
            launched = production_gate(config, child_env, read_launch=True)
            ingress = ingress_configuration(env, launched)
            commands['api'].append('--loopback')
            # Only the ingress is on the API socket. It reduces the provider-verified chain to one address.
            environments['api']['VALO_TRUSTED_PROXY_CIDRS'] = '127.0.0.1/32'
            environments['ingress'] = select(env, HOST_ENV)
            commands = {'ingress': ingress_command(state, env, ingress), **commands}
            graces = {'ingress': WEB_STOP_GRACE_SECONDS, **STOP_GRACES}
        else:
            production_gate(config, child_env)
        # A reused Replit host may still have the Reserved VM journal (ingress, web, API and worker)
        # when its next release selects paused Autoscale. The recorded process identities still govern cleanup.
        recover_previous(state, maximum_services=len(SERVICES) + int(replit))
        supervise(commands, root / 'artifacts/api-server', child_env, state, stopped, environments=environments,
                  graces=graces)


if __name__ == '__main__':
    stopped = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stopped.set())
    signal.signal(signal.SIGINT, lambda *_: stopped.set())
    try:
        require(len(sys.argv) == 2, 'HOST_CONFIG_PATH_REQUIRED')
        run(Path(sys.argv[1]), dict(os.environ), stopped)
    except Exception as error:
        print(f'RUNTIME_HOST_FAILED:{error_code(error)}', file=sys.stderr)
        sys.exit(1)

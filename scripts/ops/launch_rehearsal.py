"""Start the pinned production host. Autoscale runs only the web app, API and ingress.
Database creation, migrations and launch approval belong to the separate operator commands.
"""
import json
import os
from pathlib import Path
import signal
import sys
import tempfile
import threading
from recovery_archive import require
from runtime_host import run


def launch(replit_target=None):
    os.umask(0o077)
    root = Path(__file__).resolve().parents[2]
    env = dict(os.environ)
    mode = 'staging' if env.get('VALO_ENVIRONMENT') == 'staging' else 'production'
    if mode == 'staging':
        require(env.get('NODE_ENV') == 'production' and not env.get('VALO_RUNTIME_ACTIVATION'),
                'EXPLICIT_STAGING_REQUIRED')
    else:
        require(env.get('NODE_ENV') == 'production' and env.get('VALO_RUNTIME_ACTIVATION') == 'private-rehearsal-v1',
                'EXPLICIT_REHEARSAL_REQUIRED')
    if replit_target is not None:
        from replit_source import verify_source
        from replit_release import release_target, serving_environment
        verify_source(root, env.get('VALO_RELEASE_SHA', ''), env.get('VALO_RELEASE_SOURCE_SHA256', ''))
        require(release_target(root) == replit_target, 'REPLIT_RELEASE_PROFILE_MISMATCH')
        env = serving_environment(env, autoscale=replit_target == 'autoscale')
    # runtime_configuration verifies the compiled manifest once before any process starts.
    # Deployment starts without workspace recovery files or a dependency on Git metadata.
    require(not (root / 'generated-artifacts').exists(), 'CLEAN_PRODUCTION_APP_REQUIRED')
    state = Path(tempfile.gettempdir()) / ('valo-staging-runtime' if mode == 'staging' else 'valo-production-runtime')
    if not state.exists(): state.mkdir(mode=0o700)
    require(state == state.resolve() and state.is_dir() and state.stat().st_uid == os.getuid() and
            not state.stat().st_mode & 0o077, 'PRIVATE_HOST_STATE_REQUIRED')
    config = state / 'configuration.json'
    require(not config.is_symlink(), 'HOST_CONFIG_LINK_FORBIDDEN')
    config.write_text(json.dumps({'version': 1, 'sourceRoot': str(root), 'stateDirectory': str(state),
                                 'releaseSha': env['VALO_RELEASE_SHA'], 'mode': mode}))
    config.chmod(0o600)
    stopped = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stopped.set())
    signal.signal(signal.SIGINT, lambda *_: stopped.set())
    run(config, env, stopped, replit=replit_target is not None)


if __name__ == '__main__':
    try:
        targets = {(): None, ('--replit',): 'vm', ('--replit-autoscale',): 'autoscale'}
        args = tuple(sys.argv[1:])
        require(args in targets, 'REHEARSAL_COMMAND_INVALID')
        launch(targets[args])
    except Exception as error:
        from replit_release import failure_code
        print('PRODUCTION_REHEARSAL_START_FAILED ' + failure_code(error), file=sys.stderr)
        sys.exit(1)

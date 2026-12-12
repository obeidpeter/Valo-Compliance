import json
import os
import re
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import runtime_host as host


class RuntimeConfigTest(unittest.TestCase):
    def test_backup_credentials_and_startup_hooks_do_not_reach_runtime(self):
        env = {'NODE_ENV': 'production', 'DATABASE_URL': 'synthetic-db', 'AWS_SECRET_ACCESS_KEY': 'synthetic-b2',
               'RESTIC_PASSWORD_FILE': 'private', 'VALO_RESTIC_PASSWORD': 'private', 'VALO_BACKUP_MONITOR_URL': 'private',
               'NODE_OPTIONS': '--require unsafe', 'LD_PRELOAD': 'unsafe'}
        self.assertEqual(host.process_environment(env), {'NODE_ENV': 'production', 'DATABASE_URL': 'synthetic-db'})

    def test_each_service_login_reaches_only_the_process_that_uses_it(self):
        env = {'NODE_ENV': 'production', 'DATABASE_URL': 'synthetic-db',
               'VALO_DRAFTER_DATABASE_URL': 'synthetic-drafting', 'VALO_REVIEWER_DATABASE_URL': 'synthetic-review',
               'VALO_PUBLISHER_DATABASE_URL': 'synthetic-publishing', 'VALO_MIGRATION_DATABASE_URL': 'synthetic-migrating',
               'VALO_DRAFTER_LOGIN_PASSWORD': 'private',
               'VALO_REVIEWER_LOGIN_PASSWORD': 'private', 'VALO_PUBLISHER_LOGIN_PASSWORD': 'private',
               'VALO_WORKSPACE_LOGIN_PASSWORD': 'private', 'VALO_SERVICE_LOGIN_PASSWORD': 'private'}
        serving = {'NODE_ENV': 'production', 'DATABASE_URL': 'synthetic-db'}
        # Drafting's connection reaches the worker alone; review's, the publisher's and the migration
        # command's, and any login's password, neither.
        self.assertEqual(host.process_environment(env, 'worker'), {**serving, 'VALO_DRAFTER_DATABASE_URL': 'synthetic-drafting'})
        self.assertEqual(host.process_environment(env, 'api'), serving)
        self.assertEqual(host.process_environment(env), serving)

    def test_the_web_app_gets_its_own_configuration_and_the_apis_loopback_address_only(self):
        env = {'PATH': '/usr/bin', 'NODE_ENV': 'production', 'PORT': '8080', 'VALO_WEB_PORT': '3000',
               'VALO_TRUSTED_ORIGIN': 'https://valo.example', 'CLERK_PUBLISHABLE_KEY': 'synthetic-publishable',
               'DATABASE_URL': 'synthetic-db', 'VALO_CUSTOMER_DATABASE_URL': 'synthetic-customer-db',
               'VALO_DRAFTER_DATABASE_URL': 'synthetic-drafting', 'CLERK_SECRET_KEY': 'synthetic',
               'SESSION_SECRET': 'synthetic', 'AI_INTEGRATIONS_OPENAI_API_KEY': 'synthetic',
               'VALO_RESTIC_PASSWORD': 'private', 'NODE_OPTIONS': '--require unsafe',
               'VALO_API_INTERNAL_ORIGIN': 'https://elsewhere.example', 'NEXT_TELEMETRY_DISABLED': '0'}
        # Only what the web server reads; the API's address is this host's loopback, from PORT, whatever
        # else the host's environment says.
        self.assertEqual(host.web_environment(env), {
            'PATH': '/usr/bin', 'NODE_ENV': 'production', 'VALO_TRUSTED_ORIGIN': 'https://valo.example',
            'CLERK_PUBLISHABLE_KEY': 'synthetic-publishable', 'NEXT_TELEMETRY_DISABLED': '1',
            'VALO_API_INTERNAL_ORIGIN': 'http://127.0.0.1:8080'})
        self.assertEqual(host.web_environment({**env, 'VALO_PAGE_TIMING': 'on'})['VALO_PAGE_TIMING'], 'on')

    def test_each_host_mode_runs_its_own_profile_and_no_other(self):
        for mode, env in (('development', {'NODE_ENV': 'development'}),
                          ('development', {'NODE_ENV': 'development', 'VALO_ENVIRONMENT': 'development'}),
                          ('staging', {'NODE_ENV': 'production', 'VALO_ENVIRONMENT': 'staging', 'REPLIT_DEPLOYMENT': '1'}),
                          ('production', {'NODE_ENV': 'production'}),
                          ('production', {'NODE_ENV': 'production', 'VALO_ENVIRONMENT': 'production'})):
            host.require_mode(mode, env)
        # A staging host's environment must name staging, and a production or development host's must not.
        for mode, env in (('staging', {'NODE_ENV': 'production'}),
                          ('staging', {'NODE_ENV': 'development', 'VALO_ENVIRONMENT': 'staging'}),
                          ('staging', {'NODE_ENV': 'staging'}),
                          ('production', {'NODE_ENV': 'production', 'VALO_ENVIRONMENT': 'staging'}),
                          ('production', {'NODE_ENV': 'production', 'VALO_ENVIRONMENT': 'Staging'}),
                          ('production', {'NODE_ENV': 'staging'}),
                          ('development', {'NODE_ENV': 'development', 'VALO_ENVIRONMENT': 'staging'})):
            with self.assertRaisesRegex(Exception, 'EXPLICIT_LINUX_HOST_MODE_REQUIRED', msg=f'{mode} {env}'):
                host.require_mode(mode, env)
        with self.assertRaisesRegex(Exception, 'DEPLOYED_DEVELOPMENT_FORBIDDEN'):
            host.require_mode('development', {'NODE_ENV': 'development', 'REPLIT_DEPLOYMENT_ID': 'synthetic'})
        with self.assertRaisesRegex(Exception, 'HOST_RELEASE_REQUIRED'):
            host.require_mode('preview', {'NODE_ENV': 'production'})

    def test_a_staging_host_checks_its_release_as_production_does(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d).resolve(); source = root/'source'; state = root/'state'
            source.mkdir(); state.mkdir(); state.chmod(0o700)
            config, sha = root/'runtime.json', 'b' * 40
            config.write_text(json.dumps({'version': 1, 'sourceRoot': str(source), 'stateDirectory': str(state),
                                          'releaseSha': sha, 'mode': 'staging'}))
            config.chmod(0o600)
            env = {'NODE_ENV': 'production', 'VALO_ENVIRONMENT': 'staging', 'VALO_RELEASE_SHA': sha}
            with patch('release_manifest.verify') as verify:
                self.assertEqual(host.runtime_configuration(config, env)['mode'], 'staging')
                verify.assert_called_once_with(source, sha)
                with self.assertRaisesRegex(Exception, 'PINNED_HOST_RELEASE_REQUIRED'):
                    host.runtime_configuration(config, {**env, 'VALO_RELEASE_SHA': 'c' * 40})
                with self.assertRaisesRegex(Exception, 'EXPLICIT_LINUX_HOST_MODE_REQUIRED'):
                    host.runtime_configuration(config, {**env, 'VALO_ENVIRONMENT': ''})

    def test_each_deployed_mode_runs_its_own_activation_and_development_none(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); gate = root/'artifacts/api-server/dist/production-preflight.mjs'
            gate.parent.mkdir(parents=True); gate.write_text('')
            for mode, option, refusal in (('production', '--activate-rehearsal', 'PRODUCTION_ACTIVATION_NOT_APPROVED'),
                                          ('staging', '--activate-staging', 'STAGING_ACTIVATION_REFUSED')):
                with patch.object(host.subprocess, 'run', return_value=subprocess.CompletedProcess([], 1)) as call:
                    with self.assertRaisesRegex(Exception, refusal):
                        host.production_gate({'mode': mode, 'sourceRoot': str(root)}, {'NODE_ENV': 'production'})
                    self.assertEqual(call.call_args.args[0][1:], [str(gate), option])
                with patch.object(host.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0)):
                    host.production_gate({'mode': mode, 'sourceRoot': str(root)}, {'NODE_ENV': 'production'})
            with patch.object(host.subprocess, 'run') as call:
                host.production_gate({'mode': 'development', 'sourceRoot': str(root)}, {'NODE_ENV': 'development'})
                call.assert_not_called()

    def test_the_ports_are_whole_numbers_and_differ(self):
        for api, web in (('8080', '8080'), ('8080', None), (None, '3000'), ('8080', '0'), ('8080', '65536'),
                         ('8080', '03000'), ('8080', '3000 '), ('8080', '3_000'), ('8080', ''), ('80.8', '3000')):
            env = {k: v for k, v in {'PORT': api, 'VALO_WEB_PORT': web}.items() if v is not None}
            with self.assertRaisesRegex(Exception, 'HOST_PORTS_INVALID', msg=str(env)):
                host.web_environment(env)
        self.assertEqual(host.web_environment({'PORT': '1', 'VALO_WEB_PORT': '65535'})['VALO_API_INTERNAL_ORIGIN'],
                         'http://127.0.0.1:1')

    def test_the_built_web_app_starts_first_on_the_loopback_address(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d).resolve(); dist = root / 'artifacts/api-server/dist'; web = root / 'artifacts/valo'
            dist.mkdir(parents=True); (web / '.next').mkdir(parents=True)
            for name in ('index.mjs', 'export-supervisor.mjs', 'export-worker.mjs'): (dist / name).write_text('synthetic')
            next_bin = web / 'node_modules/next/dist/bin/next'; next_bin.parent.mkdir(parents=True); next_bin.write_text('synthetic')
            env = {'PORT': '8080', 'VALO_WEB_PORT': '3000'}
            with self.assertRaisesRegex(Exception, 'BUILT_WEB_REQUIRED'): host.runtime_commands(root, env)
            (web / '.next/BUILD_ID').write_text('synthetic')
            commands = host.runtime_commands(root, env)
            self.assertEqual(tuple(commands), host.SERVICES)
            self.assertEqual(host.SERVICES, ('web', 'api', 'worker'))
            self.assertEqual(commands['web'], ['node', str(next_bin), 'start', str(web), '--hostname', '127.0.0.1', '--port', '3000'])
            self.assertEqual(commands['api'], ['node', str(dist / 'index.mjs')])
            self.assertEqual(commands['worker'], ['node', str(dist / 'export-supervisor.mjs')])
            with self.assertRaisesRegex(Exception, 'HOST_PORTS_INVALID'): host.runtime_commands(root, {'PORT': '8080'})
            next_bin.unlink()
            with self.assertRaisesRegex(Exception, 'BUILT_WEB_REQUIRED'): host.runtime_commands(root, env)
            next_bin.write_text('synthetic')
            # A build that is a link to another folder is not the release's build.
            (web / '.next').rename(root / 'elsewhere'); (web / '.next').symlink_to(root / 'elsewhere')
            with self.assertRaisesRegex(Exception, 'BUILT_WEB_REQUIRED'): host.runtime_commands(root, env)
            (web / '.next').unlink(); (root / 'elsewhere').rename(web / '.next')
            (dist / 'export-worker.mjs').unlink()
            with self.assertRaisesRegex(Exception, 'BUILT_RUNTIME_REQUIRED'): host.runtime_commands(root, env)

    def test_a_release_without_the_web_apps_build_or_port_starts_nothing(self):
        previous = os.umask(0o077); os.umask(previous); self.addCleanup(os.umask, previous)  # run() sets it
        with tempfile.TemporaryDirectory() as d:
            base = Path(d).resolve(); root = base / 'release'; state = base / 'state'
            root.mkdir(); state.mkdir(mode=0o700)
            git = ['git', '-c', 'user.name=synthetic', '-c', 'user.email=synthetic@example.invalid']
            subprocess.run(['git', 'init', '-q', str(root)], check=True)
            (root / 'README').write_text('synthetic')
            subprocess.run([*git, '-C', str(root), 'add', 'README'], check=True)
            subprocess.run([*git, '-C', str(root), 'commit', '-q', '-m', 'synthetic'], check=True)
            sha = subprocess.run(['git', '-C', str(root), 'rev-parse', 'HEAD'], capture_output=True, text=True, check=True).stdout.strip()
            config = base / 'runtime.json'
            config.write_text(json.dumps({'version': 1, 'sourceRoot': str(root), 'stateDirectory': str(state),
                                          'releaseSha': sha, 'mode': 'development'}))
            config.chmod(0o600)
            dist = root / 'artifacts/api-server/dist'; dist.mkdir(parents=True)
            for name in ('index.mjs', 'export-supervisor.mjs', 'export-worker.mjs'): (dist / name).write_text('synthetic')
            env = {'PATH': os.environ['PATH'], 'NODE_ENV': 'development', 'PORT': '8080', 'VALO_WEB_PORT': '3000'}
            with patch.object(host, 'supervise') as supervise:
                with self.assertRaisesRegex(Exception, 'BUILT_WEB_REQUIRED'): host.run(config, env, threading.Event())
                web = root / 'artifacts/valo'; (web / '.next').mkdir(parents=True); (web / '.next/BUILD_ID').write_text('synthetic')
                next_bin = web / 'node_modules/next/dist/bin/next'; next_bin.parent.mkdir(parents=True); next_bin.write_text('synthetic')
                with self.assertRaisesRegex(Exception, 'HOST_PORTS_INVALID'):
                    host.run(config, {**env, 'VALO_WEB_PORT': '8080'}, threading.Event())
                supervise.assert_not_called()
                host.run(config, env, threading.Event())
                commands, cwd = supervise.call_args.args[:2]
                self.assertEqual(tuple(commands), host.SERVICES)
                self.assertEqual(cwd, root / 'artifacts/api-server')
                kwargs = supervise.call_args.kwargs
                self.assertEqual(kwargs['graces'], host.STOP_GRACES)
                self.assertEqual(host.STOP_GRACES, {'web': host.WEB_STOP_GRACE_SECONDS})
                self.assertEqual(kwargs['environments']['web'], host.web_environment(env))
                self.assertEqual(kwargs['environments']['api'], host.process_environment(env, 'api'))
            self.assertEqual(sorted(p.name for p in state.iterdir()), ['runtime-host.lock'])

    def test_the_host_unit_gives_every_group_its_grace_to_stop(self):
        unit = (Path(host.__file__).parent / 'systemd/valo-runtime.service').read_text()
        allowed = int(re.search(r'^TimeoutStopSec=(\d+)$', unit, re.M).group(1))
        # The supervisor stops its groups one after another, each within its grace and the wait after a kill.
        needed = sum(host.STOP_GRACES.get(name, host.STOP_GRACE_SECONDS) + host.KILL_CONFIRM_SECONDS for name in host.SERVICES)
        self.assertEqual(needed, 210)
        self.assertGreater(allowed, needed)

    def test_production_gate_never_uses_configuration_only_or_overrides_mode(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d); gate=root/'artifacts/api-server/dist/production-preflight.mjs';gate.parent.mkdir(parents=True);gate.write_text('')
            with patch.object(host.subprocess, 'run', return_value=subprocess.CompletedProcess([], 2)) as call:
                with self.assertRaisesRegex(Exception, 'PRODUCTION_ACTIVATION_NOT_APPROVED'):
                    host.production_gate({'mode': 'production', 'sourceRoot': str(root)}, {'NODE_ENV': 'production'})
                self.assertNotIn('--configuration-only', call.call_args.args[0])
                self.assertEqual(call.call_args.kwargs['env']['NODE_ENV'], 'production')


@unittest.skipUnless(sys.platform == 'linux', 'Linux parent-death supervision')
class ProcessSupervisionTest(unittest.TestCase):
    def test_outer_manager_loss_signals_the_real_service(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);ready=root/'ready';stopped=root/'stopped'
            service=root/'service.py'
            service.write_text("import pathlib,signal,time,sys\nready,stopped=map(pathlib.Path,sys.argv[1:])\ndef stop(*_):\n stopped.write_text('drained');sys.exit(0)\nsignal.signal(signal.SIGTERM,stop);ready.write_text('ready')\nwhile True:time.sleep(.01)\n")
            manager=root/'manager.py'
            manager.write_text("import sys,threading\nfrom pathlib import Path\nsys.path.insert(0,sys.argv[1])\nfrom runtime_host import supervise\nsupervise({'worker':[sys.executable,sys.argv[2],sys.argv[3],sys.argv[4]]},Path(sys.argv[5]),{},Path(sys.argv[5]),threading.Event())\n")
            parent=subprocess.Popen([sys.executable,str(manager),str(Path(host.__file__).parent),str(service),str(ready),str(stopped),str(root)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            try:
                until=time.monotonic()+8
                while not ready.exists() and time.monotonic()<until:time.sleep(.02)
                self.assertTrue(ready.exists())
                parent.kill();parent.wait()
                until=time.monotonic()+5
                while not stopped.exists() and time.monotonic()<until:time.sleep(.02)
                self.assertEqual(stopped.read_text(),'drained')
            finally:
                if parent.poll() is None:parent.kill();parent.wait()

    def test_reused_pid_is_never_signalled(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);record={'pid':123456,'group':123456,'startTicks':'1','uid':os.getuid()}
            path=root/'runtime-children.json';path.write_text(json.dumps([record]));path.chmod(0o600)
            with patch.object(host,'process_identity',return_value={**record,'startTicks':'2'}),patch.object(host.os,'killpg') as kill:
                host.recover_previous(root,grace=.01)
                kill.assert_not_called()

    def test_real_child_crash_restarts_then_drains_on_shutdown(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d); marker=root/'runs'
            script=root/'child.py'
            script.write_text("import pathlib,signal,time,sys\np=pathlib.Path(sys.argv[1]);n=int(p.read_text())+1 if p.exists() else 1;p.write_text(str(n))\nif n==1:sys.exit(1)\nsignal.signal(signal.SIGTERM,lambda *_:sys.exit(0))\nwhile True:time.sleep(.01)\n")
            stop=threading.Event(); failures=[]
            def run():
                try:host.supervise({'worker':[sys.executable,str(script),str(marker)]},root,dict(os.environ),root,stop,grace=2,restart_delay=.01,poll=.01)
                except Exception as error:failures.append(error)
            thread=threading.Thread(target=run);thread.start()
            try:
                until=time.monotonic()+8
                while time.monotonic()<until and (not marker.exists() or marker.read_text()!='2'):time.sleep(.02)
                self.assertEqual(marker.read_text(),'2')
            finally:stop.set();thread.join(5)
            self.assertFalse(thread.is_alive());self.assertEqual(failures,[])

    def test_real_children_start_with_their_own_environments(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            script=root/'child.py'
            script.write_text("import os,pathlib,signal,time,sys\npathlib.Path(sys.argv[1]).write_text(os.environ.get('VALO_DRAFTER_DATABASE_URL','absent'))\nsignal.signal(signal.SIGTERM,lambda *_:sys.exit(0))\nwhile True:time.sleep(.01)\n")
            env={**os.environ,'VALO_DRAFTER_DATABASE_URL':'synthetic-drafting'}
            seen={name:root/(name+'.seen') for name in ('api','worker')}
            commands={name:[sys.executable,str(script),str(path)] for name,path in seen.items()}
            stop=threading.Event(); failures=[]
            def run():
                try:host.supervise(commands,root,env,root,stop,grace=2,restart_delay=.01,poll=.01,
                                   environments={name:host.process_environment(env,name) for name in commands})
                except Exception as error:failures.append(error)
            thread=threading.Thread(target=run);thread.start()
            try:
                until=time.monotonic()+8
                while time.monotonic()<until and not all(p.exists() and p.read_text() for p in seen.values()):time.sleep(.02)
                self.assertEqual(seen['worker'].read_text(),'synthetic-drafting')
                self.assertEqual(seen['api'].read_text(),'absent')
            finally:stop.set();thread.join(5)
            self.assertFalse(thread.is_alive());self.assertEqual(failures,[])

    def test_the_journal_holds_one_record_for_each_service(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); path = root / 'runtime-children.json'
            records = [{'pid': 4194000 + n, 'group': 4194000 + n, 'startTicks': '1', 'uid': os.getuid()} for n in range(4)]
            with patch.object(host, 'process_identity', return_value=None), patch.object(host, 'group_alive', return_value=False), \
                    patch.object(host.os, 'killpg') as kill:
                path.write_text(json.dumps(records[:3])); path.chmod(0o600)
                host.recover_previous(root, grace=.01)
                path.write_text(json.dumps(records)); path.chmod(0o600)
                with self.assertRaisesRegex(Exception, 'HOST_PROCESS_JOURNAL_INVALID'): host.recover_previous(root, grace=.01)
                kill.assert_not_called()

    def test_real_children_start_and_stop_in_order_the_web_app_first(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); events = root / 'events'
            script = root / 'child.py'
            script.write_text("import pathlib,signal,time,sys\nname,events=sys.argv[1],pathlib.Path(sys.argv[2])\n"
                              "def note(word):\n with events.open('a') as f: f.write(word+' '+name+'\\n')\n"
                              "def stop(*_):\n note('stopped');sys.exit(0)\n"
                              "signal.signal(signal.SIGTERM,stop);note('started')\nwhile True:time.sleep(.01)\n")
            commands = {name: [sys.executable, str(script), name, str(events)] for name in host.SERVICES}
            stop = threading.Event(); failures = []
            def run():
                try: host.supervise(commands, root, dict(os.environ), root, stop, grace=2, restart_delay=.01, poll=.01)
                except Exception as error: failures.append(error)
            # The order the supervisor starts them in is its own start events'; how soon each child is ready
            # depends on the machine. Each is stopped only once the one before it has ended, so the order
            # they stop in is theirs.
            with patch.object(host, 'print', create=True) as printed:
                thread = threading.Thread(target=run); thread.start()
                try:
                    until = time.monotonic() + 8
                    while time.monotonic() < until and (not events.exists() or events.read_text().count('started') < 3): time.sleep(.02)
                finally: stop.set(); thread.join(10)
            self.assertFalse(thread.is_alive()); self.assertEqual(failures, [])
            started = [event['service'] for event in (json.loads(call.args[0]) for call in printed.call_args_list)
                       if event['event'] == 'runtime_host.started']
            self.assertEqual(started, list(host.SERVICES))
            lines = events.read_text().split()
            self.assertEqual(sorted(lines[1::2][:3]), sorted(host.SERVICES))
            self.assertEqual([lines[i + 1] for i in range(0, len(lines), 2) if lines[i] == 'stopped'], list(host.SERVICES))

    def test_the_web_app_is_stopped_after_its_own_shorter_grace(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); ready = root / 'ready'
            # A web app that ignores the stop signal: the supervisor ends it after the web app's grace, not
            # the API's, and does not call that a clean stop.
            stubborn = [sys.executable, '-c', f"import pathlib,signal,time;signal.signal(signal.SIGTERM,signal.SIG_IGN);pathlib.Path({str(ready)!r}).write_text('ready');time.sleep(60)"]
            stop = threading.Event(); failures = []
            def run():
                try: host.supervise({'web': stubborn}, root, dict(os.environ), root, stop, grace=60, restart_delay=.01,
                                    poll=.01, graces={'web': .3})
                except Exception as error: failures.append(error)
            thread = threading.Thread(target=run); thread.start()
            until = time.monotonic() + 8
            while not ready.exists() and time.monotonic() < until: time.sleep(.02)
            self.assertTrue(ready.exists())
            started = time.monotonic(); stop.set(); thread.join(20)
            self.assertFalse(thread.is_alive())
            self.assertLess(time.monotonic() - started, 10)
            self.assertEqual(len(failures), 1); self.assertRegex(str(failures[0]), 'HOST_SHUTDOWN_UNCONFIRMED')

    def test_restart_budget_fails_closed_for_real_crash_loop(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaisesRegex(Exception, 'HOST_RESTART_BUDGET_EXHAUSTED'):
                host.supervise({'worker':[sys.executable,'-c','raise SystemExit(1)']},d,dict(os.environ),Path(d),threading.Event(),grace=1,restart_delay=.01,poll=.01)

    def test_forced_exit_is_not_reported_as_clean_drain(self):
        child=subprocess.Popen([sys.executable,'-c','import signal,time;signal.signal(signal.SIGTERM,signal.SIG_IGN);print("ready",flush=True);time.sleep(30)'],stdout=subprocess.PIPE,start_new_session=True)
        try:
            self.assertEqual(child.stdout.readline().strip(),b'ready')
            self.assertFalse(host.stop_group(child,grace=.05))
        finally:
            if child.poll() is None: os.killpg(child.pid,signal.SIGKILL)
            child.wait();child.stdout.close()


if __name__ == '__main__': unittest.main()

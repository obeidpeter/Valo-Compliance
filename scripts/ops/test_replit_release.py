import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from contextlib import ExitStack
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import unittest
from unittest.mock import patch

import replit_release as release
import replit_preview as preview
import runtime_host as host


ENV = {'NODE_ENV': 'production', 'VALO_ENVIRONMENT': 'production', 'REPLIT_DEPLOYMENT': '1',
       'VALO_TRUSTED_ORIGIN': 'https://valo.example', 'VALO_TRUSTED_PROXY_CIDRS': '192.0.2.2/32',
       'VALO_SERVICE_DATABASE_URL': 'postgres://valo_service_login:synthetic@db.invalid/valo?sslmode=require',
       'VALO_CUSTOMER_DATABASE_URL': 'postgres://valo_workspace_login:synthetic@db.invalid/valo',
       'VALO_DRAFTER_DATABASE_URL': 'postgres://valo_drafter_login:synthetic@db.invalid/valo',
       'VALO_MIGRATION_DATABASE_URL': 'owner-only', 'DATABASE_URL': 'provider-owner',
       'PGPASSWORD': 'provider-owner', 'VALO_UNRECOGNIZED_TOKEN': 'other-private',
       'REPLIT_DB_URL': 'provider-owner', 'VALO_RELEASE_SOURCE_SHA256': 'a' * 64, 'VALO_RELEASE_SHA': 'b' * 40}


class ReleaseTest(unittest.TestCase):
    def test_preview_uses_only_its_private_socket_and_never_deployment_credentials(self):
        from urllib.parse import parse_qs, urlsplit
        env = {**ENV, 'REPLIT_DEV_DOMAIN': 'fixture-01.test.replit.dev',
               'DATABASE_URL': 'production-owner', 'CLERK_SECRET_KEY': 'sk_test_fixture',
               'CLERK_PUBLISHABLE_KEY': 'pk_test_fixture', 'CLERK_PROXY_URL': 'https://future.replit.app/api/__clerk'}
        with self.assertRaisesRegex(Exception, 'REFUSES_DEPLOYMENT'):
            preview.preview_environments(env, Path('/private/socket'), 'session')
        del env['REPLIT_DEPLOYMENT']
        with self.assertRaisesRegex(Exception, 'WORKSPACE_PROFILE'):
            preview.preview_environments(env, Path('/private/socket'), 'session')
        del env['VALO_ENVIRONMENT']
        base, api, web = preview.preview_environments(env, Path('/private/socket'), 'session')
        for name, role in [('DATABASE_URL', 'valo_service_login'), ('VALO_CUSTOMER_DATABASE_URL', 'valo_workspace_login')]:
            url = urlsplit(api[name])
            self.assertEqual((url.username, url.path, parse_qs(url.query)['host']), (role, '/valo_preview', ['/private/socket']))
        self.assertEqual(base['VALO_WORKER_REPLICAS'], '0')
        self.assertEqual(web['VALO_API_INTERNAL_ORIGIN'], 'http://127.0.0.1:8080')
        for service in (base, web, api):
            self.assertNotIn('CLERK_PROXY_URL', service)
        for name in ('DATABASE_URL', 'CLERK_SECRET_KEY', 'VALO_MIGRATION_DATABASE_URL'):
            self.assertNotIn(name, web)
        self.assertNotIn('VALO_MIGRATION_DATABASE_URL', api)
        active, working_api, _ = preview.preview_environments(env, Path('/private/socket'), 'session', worker=True)
        working_api['VALO_PRIVACY_KEYRING'] = 'isolated-test-ring'
        with patch.object(preview.shutil, 'which', return_value='/fixture/chromium'):
            worker = preview.worker_environment(working_api)
        self.assertEqual(active['VALO_WORKER_REPLICAS'], '1')
        self.assertEqual(worker['VALO_WORKER_TOPOLOGY'], preview.PREVIEW_WORKER)
        self.assertEqual(worker['VALO_PREVIEW_EXPORT_DIRECTORY'], str(Path('/private/exports')))
        self.assertEqual(worker['DATABASE_URL'], api['DATABASE_URL'])
        self.assertEqual(worker['VALO_PRIVACY_KEYRING'], 'isolated-test-ring')
        self.assertFalse(set(worker) & {'SESSION_SECRET','CLERK_SECRET_KEY','VALO_MIGRATION_DATABASE_URL',
                                        'PAYSTACK_SECRET_KEY','VALO_WORKER_MONITOR_URL'})
        with self.assertRaisesRegex(Exception, 'TEST_SIGNIN'):
            preview.preview_environments({**env, 'CLERK_SECRET_KEY': 'sk_live_fixture'}, Path('/private/socket'), 'session')

    def test_autoscale_scopes_runtime_and_refuses_a_worker_configuration(self):
        with patch.object(release.shutil, 'which', side_effect=AssertionError('Autoscale requested a worker binary')):
            serving = release.serving_environment(ENV, autoscale=True)
            self.assertEqual(serving['VALO_WORKER_TOPOLOGY'], 'replit-autoscale-web')
            self.assertEqual(serving['VALO_WORKER_REPLICAS'], '0')
            self.assertEqual(host.web_environment(serving)['VALO_WORKER_TOPOLOGY'], release.AUTOSCALE_TOPOLOGY)
            self.assertEqual(serving['DATABASE_URL'], ENV['VALO_SERVICE_DATABASE_URL'])
            self.assertEqual(serving['VALO_CUSTOMER_DATABASE_URL'], ENV['VALO_CUSTOMER_DATABASE_URL'])
            for name in ('VALO_WORKER_HEALTH_PORT', 'VALO_DRAFTER_DATABASE_URL', 'CHROMIUM_EXECUTABLE_PATH',
                         'VALO_EXTERNAL_MONITORING', 'VALO_WORKER_MONITOR_URL', 'VALO_OPERATIONS_MONITOR_URL'):
                self.assertNotIn(name, serving)
            for key, value in (('VALO_WORKER_TOPOLOGY', 'replit-reserved-vm-same-app'), ('VALO_WORKER_REPLICAS', '1'),
                               ('VALO_WORKER_HEALTH_PORT', '8082'), ('VALO_EXTERNAL_MONITORING', 'healthchecks'),
                               ('VALO_WORKER_MONITOR_URL', 'worker'), ('VALO_OPERATIONS_MONITOR_URL', 'operations')):
                with self.assertRaisesRegex(Exception, 'AUTOSCALE_PAUSED_WORKER_CONFIGURATION_REQUIRED'):
                    release.serving_environment({**ENV, key: value}, autoscale=True)
            with self.assertRaisesRegex(Exception, 'REPLIT_RELEASE_PROFILE_MISMATCH'):
                release.serving_environment({**ENV, 'VALO_WORKER_TOPOLOGY': release.AUTOSCALE_TOPOLOGY})

    def test_autoscale_schedules_only_web_and_api_behind_the_ingress(self):
        profile = Path(release.__file__).resolve().parents[2] / 'deploy/replit/autoscale.toml'
        config = tomllib.loads(profile.read_text())
        workflow, = config['workflows']['workflow']
        self.assertEqual(workflow['name'], config['workflows']['runButton'])
        self.assertEqual(workflow['tasks'], [{'task': 'shell.exec', 'args': ' '.join(config['run'])}])
        self.assertEqual(config['deployment']['run'], ['python3', 'scripts/ops/launch_rehearsal.py', '--replit-autoscale'])
        env = release.serving_environment(ENV, autoscale=True)
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            api = root / 'artifacts/api-server/dist/index.mjs'
            web = root / 'artifacts/valo'
            build = web / '.next/BUILD_ID'
            next_cli = web / 'node_modules/next/dist/bin/next'
            for path in (api, build, next_cli):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('test')
            # No worker or supervisor executable exists in this fixture.
            commands = host.runtime_commands(root, env)
            self.assertEqual(list(commands), ['web', 'api'])

    def test_private_database_bindings_and_port_contract(self):
        profile = Path(release.__file__).resolve().parents[2] / 'deploy/replit/reserved-vm.toml'
        config = tomllib.loads(profile.read_text())
        self.assertEqual(config['ports'], [{'localPort': 3000, 'externalPort': 80}])
        self.assertEqual(config['deployment']['deploymentTarget'], 'vm')
        self.assertEqual(config['deployment']['run'], ['python3', 'scripts/ops/launch_rehearsal.py', '--replit'])
        with patch.object(release.shutil, 'which', return_value='/nix/store/synthetic/chromium'):
            serving = release.serving_environment(ENV)
            self.assertEqual(serving['DATABASE_URL'], ENV['VALO_SERVICE_DATABASE_URL'])
            for name in ('VALO_SERVICE_DATABASE_URL', 'PGPASSWORD', 'REPLIT_DB_URL', 'VALO_UNRECOGNIZED_TOKEN',
                         'VALO_MIGRATION_DATABASE_URL', 'VALO_RELEASE_SOURCE_SHA256'):
                self.assertNotIn(name, serving)
            for service in ('api', 'worker'):
                self.assertNotIn('provider-owner', host.process_environment(serving, service).values())
            for child in (host.web_environment(serving), release.select(serving, release.HOST_ENV)):
                self.assertFalse(any('DATABASE_URL' in name for name in child))
            self.assertEqual(serving['VALO_WORKER_HEALTH_PORT'], '8082')
            self.assertEqual(len({config['ports'][0]['localPort'], int(serving['PORT']), int(serving['VALO_WEB_PORT']),
                                  int(serving['VALO_WORKER_HEALTH_PORT'])}), 4)
            for value in ('', 'postgres://db_owner@db.invalid/valo',
                          ENV['VALO_SERVICE_DATABASE_URL'] + '&user=db_owner'):
                with self.assertRaisesRegex(Exception, 'RESTRICTED_DATABASE_BINDING_REQUIRED'):
                    release.serving_environment({**ENV, 'VALO_SERVICE_DATABASE_URL': value})
            with self.assertRaisesRegex(Exception, 'REPLIT_PRODUCTION_DEPLOYMENT_REQUIRED'):
                release.serving_environment({**ENV, 'REPLIT_DEPLOYMENT': ''})

    def test_build_checks_pins_twice_and_spares_credentials(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        profile = root / '.replit'
        profile.write_text('[deployment]\ndeploymentTarget = "vm"\n')
        order = []
        with patch('replit_source.verify_source', side_effect=lambda *args: order.append('pins')) as check, \
             patch.object(release.subprocess, 'run', side_effect=lambda *args, **kwargs: (
                 order.append('command'), subprocess.CompletedProcess(args, 0))[1]) as run, \
             patch('release_manifest.record_verified_build', side_effect=lambda *args: order.append('manifest')):
            release.build(root, {**ENV, 'VALO_WORKER_TOPOLOGY': release.AUTOSCALE_TOPOLOGY,
                                 'CLERK_PUBLISHABLE_KEY': 'pk_test_fixture',
                                 'CLERK_PROXY_URL': 'https://future.replit.app/api/__clerk'})
            self.assertEqual(order, ['pins', 'command', 'command', 'command', 'pins', 'manifest'])
            self.assertEqual(len({str(args) for args in check.call_args_list}), 1)
            for call in run.call_args_list:
                self.assertNotIn('DATABASE_URL', call.kwargs['env'])
                self.assertNotIn('VALO_SERVICE_DATABASE_URL', call.kwargs['env'])
                self.assertNotIn('CLERK_PROXY_URL', call.kwargs['env'])
                self.assertNotIn('VALO_WORKER_TOPOLOGY', call.kwargs['env'])
            self.assertIn('--frozen-lockfile', run.call_args_list[0].args[0])
            run.reset_mock()
            profile.write_text('[deployment]\ndeploymentTarget = "autoscale"\n')
            release.build(root, {**ENV, 'VALO_WORKER_TOPOLOGY': 'replit-reserved-vm-same-app'})
            self.assertEqual(run.call_args.kwargs['env']['VALO_WORKER_TOPOLOGY'], release.AUTOSCALE_TOPOLOGY)
            self.assertEqual(run.call_args.kwargs['env']['VALO_ENVIRONMENT'], 'production')
            release.build(root, {**ENV, 'VALO_ENVIRONMENT': 'staging'})
            self.assertEqual(run.call_args.kwargs['env']['VALO_ENVIRONMENT'], 'staging')
            self.assertEqual(run.call_args.kwargs['env']['VALO_WORKER_TOPOLOGY'], release.AUTOSCALE_TOPOLOGY)
            with self.assertRaisesRegex(Exception, 'REPLIT_PRODUCTION_DEPLOYMENT_REQUIRED'):
                release.build(root, {**ENV, 'VALO_ENVIRONMENT': 'development'})
            with self.assertRaisesRegex(Exception, 'REFUSES_DEPLOYMENT'):
                release.build(root, ENV, workspace_worker=True)
            release.build(root, {'REPLIT_DEV_DOMAIN': 'fixture.test.replit.dev'}, workspace_worker=True)
            self.assertEqual(run.call_args.kwargs['env']['VALO_WORKER_TOPOLOGY'], preview.PREVIEW_WORKER)
            self.assertEqual(run.call_args.kwargs['env']['VALO_ENVIRONMENT'], 'development')
            run.side_effect = None
            run.return_value = subprocess.CompletedProcess([], 1)
            with self.assertRaisesRegex(Exception, 'FROZEN_INSTALL_EXIT_1'):
                release.build(root, ENV)

    def test_gate_read_requires_matching_real_boolean_fields(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            gate = root / 'artifacts/api-server/dist/production-preflight.mjs'
            gate.parent.mkdir(parents=True)
            gate.write_text('')
            config = {'mode': 'production', 'sourceRoot': str(root)}
            for launched in (False, True):
                report = {'runtimeReady': True, 'launchReady': launched, 'customerTrafficEnabled': launched}
                for value in (launched, str(launched), not launched):
                    report['customerTrafficEnabled'] = value
                    result = subprocess.CompletedProcess([], 0, stdout=b'{}\n' + json.dumps(report).encode())
                    with patch.object(host.subprocess, 'run', return_value=result):
                        if value is launched:
                            self.assertIs(host.production_gate(config, {}, read_launch=True), launched)
                        else:
                            with self.assertRaisesRegex(Exception, 'PRODUCTION_ACTIVATION_NOT_APPROVED'):
                                host.production_gate(config, {}, read_launch=True)
            staging_config = {'mode': 'staging', 'sourceRoot': str(root)}
            staging_ok = subprocess.CompletedProcess(
                [], 0, stdout=b'{}\n' + json.dumps({'profile': 'staging', 'runtimeReady': True, 'launchReady': False}).encode())
            with patch.object(host.subprocess, 'run', return_value=staging_ok):
                self.assertIs(host.production_gate(staging_config, {}, read_launch=True), True)
            for bad in ({'profile': 'staging', 'runtimeReady': True, 'launchReady': True},
                        {'profile': 'production', 'runtimeReady': True, 'launchReady': False},
                        {'profile': 'staging', 'runtimeReady': False, 'launchReady': False}):
                bad_result = subprocess.CompletedProcess([], 0, stdout=b'{}\n' + json.dumps(bad).encode())
                with patch.object(host.subprocess, 'run', return_value=bad_result):
                    with self.assertRaisesRegex(Exception, 'STAGING_ACTIVATION_REFUSED'):
                        host.production_gate(staging_config, {}, read_launch=True)
            staging_serving = release.serving_environment({**ENV, 'VALO_ENVIRONMENT': 'staging'}, autoscale=True)
            self.assertEqual(staging_serving['VALO_ENVIRONMENT'], 'staging')
            self.assertEqual(host.web_environment(staging_serving)['VALO_ENVIRONMENT'], 'staging')

    def test_gateway_rejects_ambiguous_configuration(self):
        for ranges in ('', '0.0.0.0/0', '10.0.0.1/banana', '::/0'):
            with self.assertRaisesRegex(Exception, 'REPLIT_INGRESS_PROXY_RANGES_REQUIRED'):
                release.ingress_configuration({**ENV, 'VALO_TRUSTED_PROXY_CIDRS': ranges}, False)
        for origin in ('http://valo.example', 'https://name:password@valo.example', 'https://valo.example/other'):
            with self.assertRaisesRegex(Exception, 'REPLIT_SITE_ORIGIN_REQUIRED'):
                release.ingress_configuration({**ENV, 'VALO_TRUSTED_ORIGIN': origin}, False)

    @unittest.skipUnless(os.name == 'posix', 'the release supervisor uses Linux process groups and flock')
    def test_supervisor_scopes_each_listener_and_requires_activation_first(self):
        previous = os.umask(0o077)
        self.addCleanup(os.umask, previous)
        with tempfile.TemporaryDirectory() as d:
            state = Path(d)
            config = {'stateDirectory': d, 'sourceRoot': d, 'mode': 'production'}
            with patch.object(release.shutil, 'which', side_effect=lambda name, **kwargs: '/bin/' + name):
                env = release.serving_environment(ENV)
                commands = {'web': ['next'], 'api': ['node', 'index.mjs'], 'worker': ['node', 'export-supervisor.mjs']}
                with patch.object(host, 'runtime_configuration', return_value=config), \
                     patch.object(host, 'runtime_commands', return_value=commands), \
                     patch.object(host, 'production_gate', side_effect=RuntimeError('gate refused')) as gate, \
                     patch.object(host, 'supervise') as supervise:
                    with self.assertRaisesRegex(RuntimeError, 'gate refused'):
                        host.run(state / 'unused', env, threading.Event(), replit=True)
                    supervise.assert_not_called()
                    self.assertFalse((state / 'ingress.json').exists())
                    gate.side_effect = None
                    gate.return_value = False
                    host.run(state / 'unused', env, threading.Event(), replit=True)
                    scheduled = supervise.call_args.args[0]
                    self.assertEqual(list(scheduled), ['ingress', 'web', 'api', 'worker'])
                    self.assertEqual(scheduled['api'], ['node', 'index.mjs', '--loopback'])
                    children = supervise.call_args.kwargs['environments']
                    self.assertEqual(children['api']['VALO_TRUSTED_PROXY_CIDRS'], '127.0.0.1/32')
                    self.assertEqual(children['worker']['VALO_WORKER_HEALTH_PORT'], '8082')
                    self.assertFalse(any('DATABASE_URL' in name for name in children['ingress']))
                    self.assertFalse(any('DATABASE_URL' in name for name in children['web']))
                    config_json = json.loads((state / 'ingress.json').read_text())
                    public = config_json['apps']['http']['servers']['valo']
                    self.assertEqual(public['trusted_proxies']['ranges'], ['192.0.2.2/32'])


class Upstream(BaseHTTPRequestHandler):
    def do_GET(self):
        service = self.server.service
        body = json.dumps({'service': service, 'path': self.path, 'host': self.headers['Host'],
                           'client': self.headers['X-Forwarded-For'], 'scheme': self.headers['X-Forwarded-Proto'],
                           'forwarded': self.headers['Forwarded']}).encode()
        self.send_response(503 if service == 'api' and self.server.rehearsal and self.path != '/api/healthz' else 200)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


class RealIngressTest(unittest.TestCase):
    def setUp(self):
        self.caddy = shutil.which('caddy')
        if not self.caddy:
            if os.environ.get('VALO_REQUIRE_REPLIT_INGRESS') == '1':
                self.fail('The Replit ingress test requires Caddy 2.9 or later.')
            self.skipTest('Caddy unavailable')
        self.api = self.start_upstream('api')
        self.web = self.start_upstream('web')

    def start_upstream(self, name):
        server = ThreadingHTTPServer(('127.0.0.1', 0), Upstream)
        server.service = name
        server.rehearsal = True
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return server

    @unittest.skipUnless(sys.platform == 'linux', 'the real host uses Linux process groups')
    def test_autoscale_host_lifecycle_with_the_worker_paused(self):
        from release_manifest import record_verified_build
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            state = root / 'state'
            state.mkdir(mode=0o700)
            # Representative web and API executables. The existing profile integration tests exercise the
            # database-bound gate; this fixture reports a verified private rehearsal and exercises the host.
            server = """
                import('node:http').then(({createServer}) => {
                    const api = process.argv.includes('--loopback');
                    const port = api ? process.env.PORT : process.argv[process.argv.indexOf('--port') + 1];
                    const server = createServer((req, res) => {
                        res.writeHead(api && req.url !== '/api/healthz' ? 503 : 200);
                        res.end(api ? 'api' : 'web');
                    }).listen(Number(port), '127.0.0.1');
                    process.on('SIGTERM', () => server.close());
                });
            """
            refused_worker = "throw Error('Unexpected worker process in autoscale');"
            files = {'artifacts/api-server/dist/index.mjs': server,
                     'artifacts/valo/node_modules/next/dist/bin/next': server,
                     'artifacts/api-server/dist/export-supervisor.mjs': refused_worker,
                     'artifacts/api-server/dist/export-worker.mjs': refused_worker,
                     'artifacts/api-server/dist/production-preflight.mjs':
                         "console.log(JSON.stringify({runtimeReady:true,launchReady:false,customerTrafficEnabled:false}));",
                     'artifacts/valo/.next/BUILD_ID': 'fixture', 'pnpm-lock.yaml': 'fixture',
                     'lib/db/drizzle/meta/_journal.json': '{}', 'lib/db/drizzle/pg-boss-development.sql': '',
                     'docs/specification/master-execution-prompt.txt': 'fixture'}
            for name, contents in files.items():
                file = root / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(contents)
            record_verified_build(root, ENV['VALO_RELEASE_SHA'])
            config = state / 'configuration.json'
            config.write_text(json.dumps({'version': 1, 'sourceRoot': d, 'stateDirectory': str(state),
                                          'releaseSha': ENV['VALO_RELEASE_SHA'], 'mode': 'production'}))
            config.chmod(0o600)
            with ExitStack() as sockets:
                ports = []
                for _ in range(4):
                    sock = sockets.enter_context(socket.socket())
                    sock.bind(('127.0.0.1', 0))
                    ports.append(sock.getsockname()[1])
            ingress, api, web, worker = ports
            # A Reserved VM leaves four group records on an interrupted shutdown. Reuse that state
            # directory to ensure an Autoscale start can recover it before recording its three services.
            old_groups = []
            for _ in range(4):
                with subprocess.Popen([sys.executable, '-c', 'pass'], start_new_session=True) as previous:
                    old_groups.append(host.process_identity(previous.pid))
            host.record_children(state, old_groups)
            fragment = """
import os, signal, sys, threading
from pathlib import Path
import replit_release, runtime_host
replit_release.INGRESS_PORT, replit_release.API_PORT, replit_release.WEB_PORT, replit_release.WORKER_HEALTH_PORT = map(int, sys.argv[2:])
stopped = threading.Event()
signal.signal(signal.SIGTERM, lambda *_: stopped.set())
runtime_host.run(Path(sys.argv[1]), replit_release.serving_environment(os.environ, autoscale=True), stopped, replit=True)
"""
            fixture_env = {**ENV, 'PATH': os.environ['PATH'], 'HOME': d, 'VALO_RUNTIME_ACTIVATION': 'private-rehearsal-v1'}
            manager = subprocess.Popen([sys.executable, '-B', '-c', fragment, str(config), *map(str, ports)],
                                       cwd=Path(host.__file__).parent, env=fixture_env,
                                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            journal = state / 'runtime-children.json'
            def request(port, path):
                end = time.monotonic() + 15
                while True:
                    try:
                        return connected_request(port, path)
                    except OSError:
                        if manager.poll() is not None or time.monotonic() > end:
                            self.fail(f'Autoscale service on port {port} failed to listen')
                        time.sleep(.05)
            def connected_request(port, path):
                connection = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
                try:
                    connection.request('GET', path)
                    response = connection.getresponse()
                    return response.status, response.read()
                finally:
                    connection.close()
            try:
                self.assertEqual(request(ingress, '/api/healthz'), (200, b'api'))
                self.assertEqual(request(ingress, '/'), (503, b'api'))
                self.assertEqual(request(web, '/'), (200, b'web'))
                with socket.socket() as probe:
                    self.assertNotEqual(probe.connect_ex(('127.0.0.1', worker)), 0)
                pids = [entry['pid'] for entry in json.loads(journal.read_text())]
                self.assertEqual(len(pids), 3)
            finally:
                manager.terminate()
                try:
                    stdout, stderr = manager.communicate(timeout=20)
                except subprocess.TimeoutExpired:
                    manager.kill()
                    manager.communicate()
                    self.fail('Autoscale host failed to stop')
            self.assertEqual(manager.returncode, 0, stderr)
            self.assertEqual([json.loads(line)['service'] for line in stdout.splitlines()], ['ingress', 'web', 'api'])
            self.assertEqual(json.loads(journal.read_text()), [])
            self.assertFalse(any(host.group_alive(pid) for pid in pids))

    def test_autoscale_first_request_waits_for_the_cold_web_server(self):
        cold = ThreadingHTTPServer(('127.0.0.1', 0), Upstream, bind_and_activate=False)
        cold.server_bind()
        cold.service, cold.rehearsal = 'web', False
        self.addCleanup(cold.server_close)
        with tempfile.TemporaryDirectory() as d, socket.socket() as available:
            available.bind(('127.0.0.1', 0))
            port = available.getsockname()[1]
            available.close()
            env = {**ENV, 'VALO_WORKER_TOPOLOGY': release.AUTOSCALE_TOPOLOGY}
            with patch.multiple(release, API_PORT=self.api.server_port, WEB_PORT=cold.server_port, INGRESS_PORT=port):
                configuration = release.ingress_configuration(env, launched=True)
            configuration['apps']['http']['servers']['valo']['listen'] = [f'127.0.0.1:{port}']
            args = release.ingress_command(Path(d), os.environ, configuration)
            local_env = {**os.environ, 'HOME': d, 'APPDATA': d, 'XDG_DATA_HOME': d, 'XDG_CONFIG_HOME': d}
            with subprocess.Popen(args, env=local_env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as gateway:
                try:
                    end = time.monotonic() + 8
                    while True:
                        try:
                            with socket.create_connection(('127.0.0.1', port), timeout=.2): break
                        except OSError:
                            if gateway.poll() is not None or time.monotonic() > end:
                                self.fail('Autoscale ingress did not start')
                            time.sleep(.05)
                    def start_web():
                        cold.server_activate()
                        cold.serve_forever()
                    web_thread = threading.Timer(.35, start_web)
                    web_thread.daemon = True
                    web_thread.start()
                    connection = http.client.HTTPConnection('127.0.0.1', port, timeout=6)
                    try:
                        connection.request('GET', '/')
                        response = connection.getresponse()
                        self.assertEqual(response.status, 200)
                        self.assertEqual(json.loads(response.read())['service'], 'web')
                    finally:
                        connection.close()
                        cold.shutdown()
                        web_thread.join(2)
                finally:
                    gateway.terminate()
                    gateway.wait(timeout=5)

    def test_health_launch_routing_and_known_proxy_chain(self):
        for launched in (False, True):
            self.api.rehearsal = not launched
            with tempfile.TemporaryDirectory() as d:
                def request(path):
                    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=2)
                    try:
                        conn.request('GET', path, headers={'Host': 'external.example', 'X-Forwarded-For': '198.51.100.9',
                                                           'Forwarded': 'for=198.51.100.9', 'X-Forwarded-Proto': 'http'})
                        response = conn.getresponse()
                        return response.status, json.loads(response.read())
                    finally:
                        conn.close()

                with socket.socket() as available:
                    available.bind(('127.0.0.1', 0))
                    port = available.getsockname()[1]
                # Both cases use the release's actual config, with ephemeral loopback addresses for this test.
                ranges = '127.0.0.1/32' if launched else ENV['VALO_TRUSTED_PROXY_CIDRS']
                with patch.multiple(release, API_PORT=self.api.server_port, WEB_PORT=self.web.server_port, INGRESS_PORT=port):
                    configuration = release.ingress_configuration({**ENV, 'VALO_TRUSTED_PROXY_CIDRS': ranges}, launched)
                configuration['apps']['http']['servers']['valo']['listen'] = [f'127.0.0.1:{port}']
                args = release.ingress_command(Path(d), os.environ, configuration)
                # Keep Caddy's local data/config outside the operator's own Caddy directory.
                local_env = {**os.environ, 'HOME': d, 'APPDATA': d, 'XDG_DATA_HOME': d, 'XDG_CONFIG_HOME': d}
                with subprocess.Popen(args, env=local_env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as gateway:
                    try:
                        end = time.monotonic() + 8
                        while True:
                            try:
                                health_status, health = request('/api/healthz')
                                break
                            except OSError:
                                if gateway.poll() is not None or time.monotonic() > end:
                                    self.fail('Caddy did not start the release ingress.')
                                time.sleep(0.05)
                        self.assertEqual((health_status, health['service']), (200, 'api'))
                        self.assertEqual(health['client'], '198.51.100.9' if launched else '127.0.0.1')
                        self.assertEqual((health['host'], health['scheme'], health['forwarded']), ('valo.example', 'https', None))
                        for path in ('/', '/_next/static/example.js', '/guides', '/api', '/api/__clerk/endpoint'):
                            status, body = request(path)
                            service = 'api' if not launched or path in ('/api', '/api/__clerk/endpoint') else 'web'
                            self.assertEqual((status, body['service'], body['path']), (200 if launched else 503, service, path))
                    finally:
                        gateway.terminate()
                        gateway.wait(timeout=5)

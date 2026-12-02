import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import tomllib
import unittest
from unittest.mock import patch

import replit_release as release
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
        root = Path('synthetic')
        order = []
        with patch('replit_source.verify_source', side_effect=lambda *args: order.append('pins')) as check, \
             patch.object(release.subprocess, 'run', side_effect=lambda *args, **kwargs: (
                 order.append('command'), subprocess.CompletedProcess(args, 0))[1]) as run, \
             patch('release_manifest.record_verified_build', side_effect=lambda *args: order.append('manifest')):
            release.build(root, ENV)
            self.assertEqual(order, ['pins', 'command', 'command', 'command', 'pins', 'manifest'])
            self.assertEqual(len({str(args) for args in check.call_args_list}), 1)
            for call in run.call_args_list:
                self.assertNotIn('DATABASE_URL', call.kwargs['env'])
                self.assertNotIn('VALO_SERVICE_DATABASE_URL', call.kwargs['env'])
            self.assertIn('--frozen-lockfile', run.call_args_list[0].args[0])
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

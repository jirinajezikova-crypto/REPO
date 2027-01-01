import importlib.util
import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import urlopen


spec = importlib.util.spec_from_file_location('check_fixture_bridge', Path(__file__).resolve().parents[1] / 'bridge.py')
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class CheckTest(unittest.TestCase):
    def test_paired_receiver_gets_coarse_status_without_account_data(self):
        requests = []
        state = [200, {'user': 'fixture-account', 'privateField': 'fixture-private'}]

        class Upstream(BaseHTTPRequestHandler):
            def log_message(self, *_args): pass
            def do_GET(self):
                requests.append((self.path, self.headers.get('Authorization')))
                status, result = state
                payload = json.dumps(result).encode()
                self.send_response(status)
                self.send_header('Content-Length', str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        with ThreadingHTTPServer(('127.0.0.1', 0), Upstream) as upstream, \
             ThreadingHTTPServer(('127.0.0.1', 0), bridge.Handler) as receiver:
            servers = [upstream, receiver]
            workers = [threading.Thread(target=server.serve_forever, daemon=True) for server in servers]
            for worker in workers:
                worker.start()
            base = f'http://127.0.0.1:{receiver.server_port}'
            try:
                with patch.object(bridge, 'loopback', object(), create=True), \
                     patch.object(bridge, 'TV', '127.0.0.1', create=True), \
                     patch.object(bridge, 'prefix', '/fixture/', create=True), \
                     patch.object(bridge, 'auth', 'Basic synthetic', create=True), \
                     patch.object(bridge, 'account_user', 'fixture-account', create=True), \
                     patch.object(bridge, 'UPSTREAM', upstream.server_address):
                    with self.assertRaises(HTTPError) as denied:
                        urlopen(base + '/others/check', timeout=3)
                    with denied.exception as response:
                        self.assertEqual(response.code, 403)
                    self.assertEqual(requests, [], 'pairing must be verified before contacting TubeHaus')
                    for status, payload, expected in (
                        (200, state[1], 'ready'),
                        (200, {'user': 'other-account'}, 'account'),
                        (200, {'user': 'fixture-account '}, 'account'),
                        (200, {}, 'account'),
                        (401, {}, 'account'),
                        (503, {}, 'unavailable'),
                    ):
                        with self.subTest(status=status, expected=expected):
                            state[:] = [status, payload]
                            with urlopen(base + '/fixture/check', timeout=3) as response:
                                self.assertEqual(json.load(response), {'tubeBridge': 1, 'upstream': expected})
                    self.assertEqual(requests, [('/api/p/auth/me', 'Basic synthetic')] * 6)
            finally:
                for server, worker in zip(servers, workers):
                    server.shutdown()
                    worker.join(3)

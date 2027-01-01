import importlib.util
import json
import threading
import time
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
    def test_slow_account_check_returns_unavailable_then_recovers(self):
        mode = ['slow_header']
        body = b'{"user":"fixture-account"}'
        class Upstream(BaseHTTPRequestHandler):
            protocol_version = 'HTTP/1.1'
            def log_message(self, *_args): pass
            def do_GET(self):
                behavior = mode[0]
                if behavior == 'slow_header':
                    header = (b'HTTP/1.1 200 OK\r\nContent-Length: ' + str(len(body)).encode() +
                              b'\r\nConnection: close\r\n\r\n')
                    try:
                        for byte in header[:20]:
                            self.wfile.write(bytes([byte]))
                            self.wfile.flush()
                            time.sleep(.04)
                        self.wfile.write(header[20:] + body)
                    except (BrokenPipeError, ConnectionResetError):
                        pass
                    return
                if behavior == 'mixed': time.sleep(.3)
                self.send_response(200)
                self.send_header('Connection', 'close')
                if behavior == 'slow_chunk': self.send_header('Transfer-Encoding', 'chunked')
                else: self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                try:
                    if behavior == 'slow_body':
                        for byte in body:
                            self.wfile.write(bytes([byte]))
                            self.wfile.flush()
                            time.sleep(.04)
                    elif behavior == 'slow_chunk':
                        for _ in range(25):
                            self.wfile.write(b'0')
                            self.wfile.flush()
                            time.sleep(.04)
                        self.wfile.write(('%x\r\n' % len(body)).encode() + body + b'\r\n0\r\n\r\n')
                    elif behavior == 'mixed':
                        self.wfile.write(body[:1])
                        self.wfile.flush()
                        time.sleep(.8)
                        self.wfile.write(body[1:])
                    else:
                        self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError):
                    pass

        with (ThreadingHTTPServer(('127.0.0.1', 0), Upstream) as upstream,
              ThreadingHTTPServer(('127.0.0.1', 0), bridge.Handler) as receiver):
            servers = (upstream, receiver)
            workers = [threading.Thread(target=server.serve_forever, daemon=True) for server in servers]
            for worker in workers: worker.start()
            url = f'http://127.0.0.1:{receiver.server_port}/fixture/check'
            def check():
                with urlopen(url, timeout=2) as response: return json.load(response)
            try:
                with (patch.object(bridge, 'loopback', object(), create=True),
                      patch.object(bridge, 'TV', '127.0.0.1', create=True),
                      patch.object(bridge, 'prefix', '/fixture/', create=True),
                      patch.object(bridge, 'auth', 'Basic synthetic', create=True),
                      patch.object(bridge, 'account_user', 'fixture-account', create=True),
                      patch.object(bridge, 'UPSTREAM', upstream.server_address),
                      patch.object(bridge, 'CHECK_TIMEOUT', .2, create=True)):
                    for behavior in ('slow_header', 'slow_body', 'slow_chunk', 'mixed'):
                        with self.subTest(behavior=behavior):
                            mode[0] = behavior
                            timeout = .4 if behavior == 'mixed' else .2
                            with patch.object(bridge, 'CHECK_TIMEOUT', timeout):
                                start = time.monotonic()
                                self.assertEqual(check(), {'tubeBridge': 1, 'upstream': 'unavailable'})
                                self.assertLess(time.monotonic() - start, .6 if behavior == 'mixed' else .75)
                    mode[0] = 'ready'
                    self.assertEqual(check(), {'tubeBridge': 1, 'upstream': 'ready'})
            finally:
                for server in servers: server.shutdown()
                for worker in workers: worker.join(2)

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
                        (200, {'user': 'fixture-account', 'private': 'x' * 17000}, 'unavailable'),
                        (200, {}, 'account'),
                        (401, {}, 'account'),
                        (503, {}, 'unavailable'),
                    ):
                        with self.subTest(status=status, expected=expected):
                            state[:] = [status, payload]
                            with urlopen(base + '/fixture/check', timeout=3) as response:
                                self.assertEqual(json.load(response), {'tubeBridge': 1, 'upstream': expected})
                    self.assertEqual(requests, [('/api/p/auth/me', 'Basic synthetic')] * 7)
            finally:
                for server, worker in zip(servers, workers):
                    server.shutdown()
                    worker.join(3)

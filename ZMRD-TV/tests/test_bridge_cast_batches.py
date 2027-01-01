"""Cast batching over the paired bridge with a synthetic TubeHaus upstream."""
import importlib.util
import io
import json
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from urllib.error import HTTPError
from urllib.request import Request, urlopen


spec = importlib.util.spec_from_file_location('batch_bridge', Path(__file__).resolve().parents[1] / 'bridge.py')
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class CastBatchTest(unittest.TestCase):
    def test_forwarded_body_keeps_the_existing_size_limit(self):
        limit = bridge.RESPONSE_MAX_BYTES
        self.assertEqual(len(bridge.read_bounded_body(io.BytesIO(b'x' * limit), limit, 30)), limit)
        with self.assertRaises(ValueError):
            bridge.read_bounded_body(io.BytesIO(b'x' * (limit + 1)), limit, 30)

    def test_slow_reply_bodies_time_out_without_shortening_cast_wait(self):
        mode = ['drip']
        class Upstream(BaseHTTPRequestHandler):
            protocol_version = 'HTTP/1.1'
            def log_message(self, *_args): pass
            def do_POST(self):
                self.rfile.read(int(self.headers['Content-Length']))
                self.do_GET()
            def do_GET(self):
                behavior = mode[0]
                body = (b'{"seq":1,"cmds":[]}' if '/cast/wait?' in self.path else b'{"title":"Clip"}')
                if behavior == 'wait': time.sleep(.3)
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
                self.send_response(200)
                self.send_header('Connection', 'close')
                if behavior in ('chunked', 'slow_chunk_header'): self.send_header('Transfer-Encoding', 'chunked')
                else: self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                try:
                    if behavior == 'drip':
                        for byte in body:
                            self.wfile.write(bytes([byte]))
                            self.wfile.flush()
                            time.sleep(.04)
                    elif behavior == 'silent':
                        self.wfile.write(body[:1])
                        self.wfile.flush()
                        time.sleep(.6)
                        self.wfile.write(body[1:])
                    elif behavior == 'chunked':
                        for part in (body[:4], body[4:]):
                            self.wfile.write(('%x\r\n' % len(part)).encode() + part + b'\r\n')
                        self.wfile.write(b'0\r\n\r\n')
                    elif behavior == 'slow_chunk_header':
                        for _ in range(25):
                            self.wfile.write(b'0')
                            self.wfile.flush()
                            time.sleep(.04)
                        self.wfile.write(('%x\r\n' % len(body)).encode() + body + b'\r\n0\r\n\r\n')
                    else:
                        self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError):
                    pass

        with (ThreadingHTTPServer(('127.0.0.1', 0), Upstream) as upstream,
              ThreadingHTTPServer(('127.0.0.1', 0), bridge.Handler) as receiver):
            servers = (upstream, receiver)
            workers = [threading.Thread(target=s.serve_forever, daemon=True) for s in servers]
            for worker in workers: worker.start()
            base = f'http://127.0.0.1:{receiver.server_port}/fixture'
            cast = base + '/cast/wait?since=0&music=1&compact=1'
            metadata = base + '/api/v1/videos/abcdefghi01?local=true&fast=1'
            post_state = base + '/cast/state'
            def request(url):
                return urlopen(Request(url, data=b'{}') if url == post_state else url, timeout=2)
            try:
                with (patch.object(bridge, 'loopback', object(), create=True),
                      patch.object(bridge, 'TV', '127.0.0.1', create=True),
                      patch.object(bridge, 'prefix', '/fixture/', create=True),
                      patch.object(bridge, 'auth', 'Basic fixture', create=True),
                      patch.object(bridge, 'UPSTREAM', upstream.server_address),
                      patch.object(bridge, 'RESPONSE_BODY_TIMEOUT', .15, create=True)):
                    for behavior in ('drip', 'silent'):
                        for url in (cast, metadata, post_state):
                            with self.subTest(behavior=behavior, url=url):
                                mode[0] = behavior
                                start = time.monotonic()
                                with self.assertRaises(HTTPError) as failure: request(url)
                                with failure.exception as response: self.assertEqual(response.code, 502)
                                self.assertLess(time.monotonic() - start, 1.0)
                    mode[0] = 'slow_chunk_header'
                    start = time.monotonic()
                    with self.assertRaises(HTTPError) as failure: request(cast)
                    with failure.exception as response: self.assertEqual(response.code, 502)
                    self.assertLess(time.monotonic() - start, .75)
                    with patch.object(bridge, 'RESPONSE_HEADER_TIMEOUT', .15, create=True):
                        for url in (cast, metadata, post_state):
                            with self.subTest(behavior='slow_header', url=url):
                                mode[0] = 'slow_header'
                                start = time.monotonic()
                                with self.assertRaises(HTTPError) as failure: request(url)
                                with failure.exception as response: self.assertEqual(response.code, 502)
                                self.assertLess(time.monotonic() - start, .75)
                    # A long poll may wait for a command before sending headers.
                    mode[0] = 'wait'
                    with request(cast) as response: self.assertEqual(json.load(response)['seq'], 1)
                    mode[0] = 'chunked'
                    with request(cast) as response: self.assertEqual(json.load(response)['seq'], 1)
                    with request(post_state) as response: self.assertEqual(json.load(response)['title'], 'Clip')
                    mode[0] = 'ok'
                    with request(metadata) as response: self.assertEqual(json.load(response)['title'], 'Clip')
            finally:
                for server in servers: server.shutdown()
                for worker in workers: worker.join(2)

    def test_opt_in_keeps_the_last_selection_and_following_controls(self):
        queue = ['abcdefghi01'] * 500
        old = {'cmd': {'type': 'music', 'queue': queue, 'index': 0}}
        latest = {'cmd': {'type': 'music', 'queue': ['abcdefghi01', 'abcdefghi02'],
                          'index': 1, 'paused': True}}
        trailing = [{'cmd': {'type': 'seek', 'd': 17}}, {'cmd': {'type': 'pause'}}]
        payload = {'seq': 40, 'cmds': [old] * 30 + [latest] + trailing, 'extra': 'kept'}
        raw = json.dumps(payload).encode()
        self.assertGreater(len(raw), 160000)
        seen = []

        class Upstream(BaseHTTPRequestHandler):
            def log_message(self, *_args): pass
            def do_GET(self):
                seen.append((urlsplit(self.path), self.headers.get('Authorization')))
                self.send_response(200)
                self.send_header('Content-Length', str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        with ThreadingHTTPServer(('127.0.0.1', 0), Upstream) as upstream, \
             ThreadingHTTPServer(('127.0.0.1', 0), bridge.Handler) as receiver:
            servers = [upstream, receiver]
            workers = [threading.Thread(target=s.serve_forever, daemon=True) for s in servers]
            for worker in workers: worker.start()
            try:
                with patch.object(bridge, 'loopback', object(), create=True), \
                     patch.object(bridge, 'TV', '127.0.0.1', create=True), \
                     patch.object(bridge, 'prefix', '/fixture/', create=True), \
                     patch.object(bridge, 'auth', 'Basic fixture', create=True), \
                     patch.object(bridge, 'UPSTREAM', upstream.server_address):
                    root = f'http://127.0.0.1:{receiver.server_port}/fixture/cast/wait?since=3&music=1'
                    with urlopen(root, timeout=3) as response:
                        self.assertEqual(response.read(), raw, 'older clients keep the original reply')
                    with urlopen(root + '&compact=1', timeout=3) as response:
                        result = response.read()
                    self.assertLess(len(result), 150000)
                    self.assertEqual(json.loads(result), {'seq': 40, 'cmds': [latest] + trailing, 'extra': 'kept'})
                    self.assertEqual(len(seen), 2)
                    self.assertEqual(seen[0][0], seen[1][0], 'compact is a bridge option, not an upstream parameter')
                    self.assertEqual(parse_qs(seen[1][0].query)['since'], ['3'])
                    self.assertEqual(seen[1][1], 'Basic fixture')
            finally:
                for server, worker in zip(servers, workers):
                    server.shutdown()
                    worker.join(3)

    def test_no_valid_selection_or_oversized_suffix_is_left_unchanged(self):
        compact = bridge.compact_cast_reply
        controls = {'seq': 4, 'cmds': [{'cmd': {'type': 'pause'}}] * 129}
        invalid = {'seq': 5, 'cmds': [{'cmd': {'type': 'music', 'queue': ['bad'], 'index': 0}}] * 129}
        latest = {'seq': 6, 'cmds': [{'cmd': {'type': 'play', 'id': 'abcdefghi01'}}] + controls['cmds']}
        for payload in (controls, invalid, latest):
            raw = json.dumps(payload).encode()
            self.assertEqual(compact(raw), raw)
        self.assertEqual(compact(b'not-json'), b'not-json')
        deeply_nested = b'[' * 2000 + b'0' + b']' * 2000
        self.assertEqual(compact(deeply_nested), deeply_nested)
        with patch.object(bridge.json, 'loads', side_effect=RecursionError):
            self.assertEqual(compact(deeply_nested), deeply_nested)

    def test_a_later_invalid_selection_cannot_hide_the_last_valid_one(self):
        older = {'cmd': {'type': 'play', 'id': 'abcdefghi01'}}
        valid = {'cmd': {'type': 'play', 'id': 'abcdefghi02'}}
        invalid = {'cmd': {'type': 'music', 'queue': ['bad'], 'index': 0}}
        controls = [{'cmd': {'type': 'seek', 'to': 20}}, {'cmd': {'type': 'stop'}}]
        payload = {'seq': 21, 'cmds': [older] * 129 + [valid, invalid] + controls}
        result = bridge.compact_cast_reply(json.dumps(payload).encode())
        self.assertEqual(json.loads(result)['cmds'], [valid, invalid] + controls)
        raw = json.dumps(payload).encode()
        with patch.object(bridge.json, 'dumps', side_effect=RecursionError):
            self.assertEqual(bridge.compact_cast_reply(raw), raw)


if __name__ == '__main__':
    unittest.main()

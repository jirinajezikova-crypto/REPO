"""Cast batching over the paired bridge with a synthetic TubeHaus upstream."""
import importlib.util
import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen


spec = importlib.util.spec_from_file_location('batch_bridge', Path(__file__).resolve().parents[1] / 'bridge.py')
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class CastBatchTest(unittest.TestCase):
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

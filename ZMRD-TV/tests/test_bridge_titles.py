import importlib.util
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import urlopen


spec = importlib.util.spec_from_file_location('title_fixture_bridge', Path(__file__).resolve().parents[1] / 'bridge.py')
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class BridgeTitlesTest(unittest.TestCase):
    def test_paired_tv_can_resolve_one_title_without_exposing_other_metadata(self):
        requests = []

        class Upstream(BaseHTTPRequestHandler):
            def log_message(self, *_args): pass
            def do_GET(self):
                requests.append((self.path, self.headers.get('Authorization')))
                video = self.path.split('/')[4].split('?')[0]
                response = {'videoId': video, 'title': 'Český název', 'private': 'not for TV'}
                if video == 'abcdefghi02': response['videoId'] = 'abcdefghi03'
                body = json.dumps(response).encode()
                self.send_response(200)
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        with (ThreadingHTTPServer(('127.0.0.1', 0), Upstream) as upstream,
              ThreadingHTTPServer(('127.0.0.1', 0), bridge.Handler) as receiver):
            runners = [threading.Thread(target=server.serve_forever, daemon=True) for server in (upstream, receiver)]
            for runner in runners: runner.start()
            base = 'http://127.0.0.1:%d/' % receiver.server_port

            def get(path):
                with urlopen(base + path, timeout=2) as response:
                    return json.load(response)

            def rejected(path, status):
                with self.assertRaises(HTTPError) as failure: get(path)
                with failure.exception as response: self.assertEqual(response.code, status)

            try:
                with (patch.object(bridge, 'loopback', object(), create=True),
                      patch.object(bridge, 'TV', '127.0.0.1', create=True),
                      patch.object(bridge, 'prefix', '/paired/', create=True),
                      patch.object(bridge, 'auth', 'Basic fixture', create=True),
                      patch.object(bridge, 'UPSTREAM', upstream.server_address),
                      patch.object(bridge, 'tv_titles', bridge.TvTitles())):
                    rejected('wrong/tv/title?id=abcdefghi01', 403)
                    rejected('paired/tv/title?id=bad', 400)
                    rejected('paired/tv/title?id=abcdefghi01&extra=1', 400)
                    self.assertEqual(requests, [])
                    expected = {'id': 'abcdefghi01', 'title': 'Český název'}
                    self.assertEqual(get('paired/tv/title?id=abcdefghi01'), expected)
                    self.assertEqual(get('paired/tv/title?id=abcdefghi01'), expected)
                    self.assertEqual(requests, [('/api/v1/videos/abcdefghi01?fast=1&fields=videoId%2Ctitle', 'Basic fixture')])
                    rejected('paired/tv/title?id=abcdefghi02', 502)
                    with bridge.tv_titles.slot:
                        self.assertEqual(get('paired/tv/title?id=abcdefghi01'), expected)
                        rejected('paired/tv/title?id=abcdefghi04', 503)
            finally:
                for server in (upstream, receiver): server.shutdown()
                for runner in runners: runner.join(2)


if __name__ == '__main__': unittest.main()

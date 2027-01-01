import importlib.util
import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("catalog_fixture_bridge", Path(__file__).resolve().parents[1] / "bridge.py")
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class TvCatalogTest(unittest.TestCase):
    def test_paired_tv_catalog_paginates_music_and_keeps_video_playlists_separate(self):
        root = "tizen://dir/tube-bridge/"
        requests = []
        track = {"videoId": "abcdefghi01", "title": "Jedna", "artist": "Interpret", "lengthSeconds": 120}
        payloads = {
            "/api/p/yt/lib": {"playlists": {"audio": {"title": "Hudba", "music": True},
                                          "video": {"title": "Klipy"},
                                          "clips": {"title": "Videoklipy", "music": False}}},
            "/api/p/yt/pl?id=audio": {"items": [track] * 30},
            "/api/p/yt/music/search?q=A%26B&hl=cs&region=CZ": {"songs": [track]},
        }

        class Upstream(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def do_GET(self):
                if self.headers.get("Authorization") != "Basic fixture":
                    return self.send_error(403)
                requests.append(self.path)
                if self.path not in payloads:
                    return self.send_error(404)
                data = json.dumps(payloads[self.path]).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        with (ThreadingHTTPServer(("127.0.0.1", 0), Upstream) as upstream,
              ThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler) as receiver):
            servers = (upstream, receiver)
            workers = [threading.Thread(target=server.serve_forever, daemon=True) for server in servers]
            for worker in workers:
                worker.start()

            def browse(view, start=0, prefix="paired"):
                params = urlencode({"view": view, "start": start})
                base = f"http://127.0.0.1:{receiver.server_port}/{prefix}/tv/catalog"
                with urlopen(f"{base}?{params}", timeout=4) as response:
                    return json.load(response)

            try:
                with (patch.object(bridge, "loopback", object(), create=True),
                      patch.object(bridge, "TV", "127.0.0.1", create=True),
                      patch.object(bridge, "prefix", "/paired/", create=True),
                      patch.object(bridge, "auth", "Basic fixture", create=True),
                      patch.object(bridge, "UPSTREAM", upstream.server_address)):
                    for view, prefix, status in ((root + "music", "different", 403),
                                                 (root + "video/likes", "paired", 400),
                                                 ("http://example.invalid/foo", "paired", 400)):
                        with self.assertRaises(HTTPError) as failure:
                            browse(view, prefix=prefix)
                        with failure.exception as response:
                            self.assertEqual(response.code, status)
                    self.assertFalse(requests)
                    music = browse(root + "music")["files"]
                    video = browse(root + "video")["files"]
                    self.assertEqual([row["label"] for row in music], ["Oblíbené", "Poslechnout znovu", "Hudba"])
                    self.assertEqual([row["label"] for row in video], ["Odběry", "Trendy", "Klipy", "Videoklipy"])
                    self.assertEqual(browse(root + "music/playlist/video")["files"], [])
                    self.assertNotIn("/api/p/yt/pl?id=video", requests)

                    first = browse(music[2]["file"])
                    last = browse(music[2]["file"], 28)
                    self.assertEqual(first["limits"], {"start": 0, "end": 28, "total": 30})
                    self.assertEqual(last["limits"], {"start": 28, "end": 30, "total": 30})
                    self.assertEqual(first["files"][0]["artist"], ["Interpret"])
                    self.assertEqual(first["files"][0]["duration"], 120)
                    self.assertTrue(first["files"][0]["file"].endswith("/abcdefghi01"))
                    self.assertTrue(last["files"][1]["file"].endswith("/abcdefghi01/29"))
                    found, = browse(root + "music/search?q=A%26B")["files"]
                    self.assertTrue(found["file"].endswith("/abcdefghi01?q=A%26B"))
            finally:
                for server, worker in zip(servers, workers):
                    server.shutdown()
                    worker.join(3)

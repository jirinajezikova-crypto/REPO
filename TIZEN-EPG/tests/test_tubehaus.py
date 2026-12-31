from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

import epg_server as bridge
import tubehaus


class TubeHausTest(unittest.TestCase):
    def setUp(self):
        requests = self.requests = []
        started = self.started = threading.Event()
        resume = self.resume = threading.Event()
        same = "abcdefghi01"
        entries = {
            "/api/p/yt/lib": {"playlists": {
                "my-music": {"title": "Hudba", "music": True, "count": 4, "first": same},
                "clip-set": {"title": "Klipy", "music": False, "count": 1},
            }},
            "/api/p/yt/pl?id=my-music": {"items": [
                {"videoId": same, "title": "Jedna", "artist": "Interpret", "lengthSeconds": 210},
                {"id": "abcdefghi02", "title": "Druhá", "len": 180},
                {"id": "abcdefghi03", "title": "Živě", "live": True},
                {"videoId": same, "title": "Jedna", "artist": "Interpret", "lengthSeconds": 210},
            ]},
            "/api/p/yt/pl?id=clip-set": {"items": [{"id": "abcdefghiv1", "title": "Klip"}]},
            "/api/p/yt/feed": {"items": [{"id": "abcdefghiv2", "title": "Odběr"}]},
            "/api/p/yt/music/search?q=A%26B&hl=cs&region=CZ": {"songs": [{"id": same, "title": "Píseň A&B"}]},
            "/api/v1/search?type=video&q=A%26B": [{"videoId": "abcdefghiv1", "title": "Klip A&B"}],
        }

        class TubeHausFixture(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                requests.append((self.path, bool(self.headers.get("Authorization"))))
                if self.path == "/redirect":
                    self.send_response(302)
                    self.send_header("Location", "/untrusted")
                    self.end_headers()
                    return
                if self.path == "/slow":
                    started.set()
                    if not resume.wait(5):
                        self.send_error(503)
                        return
                    body = b"{}"
                    self.send_response(200)
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                if self.path not in entries:
                    self.send_error(404)
                    return
                body = json.dumps(entries[self.path]).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        fixture = ThreadingHTTPServer(("127.0.0.1", 0), TubeHausFixture)
        runner = threading.Thread(target=fixture.serve_forever, daemon=True)
        runner.start()
        self.addCleanup(fixture.server_close)
        self.addCleanup(runner.join, 2)
        self.addCleanup(fixture.shutdown)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        account = Path(temp.name, "fixtures.json")
        account.write_text(json.dumps({"account": ["fixture", "synthetic"]}))
        self.catalog = tubehaus.Catalog(f"http://127.0.0.1:{fixture.server_port}", str(account))
        for obj, name, value in ((tubehaus, "catalog", self.catalog), (bridge, "tv_cmds", []),
                                 (bridge, "kodi_audio_playlist", []), (bridge, "kodi_playlist", [])):
            stub = patch.object(obj, name, value)
            stub.start()
            self.addCleanup(stub.stop)

    def rpc(self, method, **params):
        return bridge.handle_jsonrpc_one({"jsonrpc": "2.0", "id": 7, "method": method, "params": params})

    def test_music_album_and_tracks_lazy_and_cached(self):
        album, = self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]
        self.assertEqual(album["title"], "Hudba")
        self.assertEqual(self.requests, [("/api/p/yt/lib", True)])
        songs = self.rpc("AudioLibrary.GetSongs", filter={"albumid": album["albumid"]})["result"]["songs"]
        self.assertEqual([song["title"] for song in songs], ["Jedna", "Druhá", "Jedna"])
        self.assertNotEqual(songs[0]["songid"], songs[2]["songid"])
        self.rpc("Player.Open", item={"songid": songs[1]["songid"]})
        command = bridge.tv_cmds[-1]
        self.assertEqual((command["action"], command["kind"], command["position"]), ("tube_play", "music", 1))
        self.assertEqual(command["items"][0]["duration"], 210)
        self.rpc("Player.Open", item={"songid": songs[2]["songid"]})
        self.assertEqual(bridge.tv_cmds[-1]["position"], 2)
        self.assertEqual(len(self.requests), 2)

    def test_files_video_and_independent_audio_queue(self):
        folders = self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video")["result"]["files"]
        clip = next(f for f in folders if f["label"] == "Klipy")
        file, = self.rpc("Files.GetDirectory", directory=clip["file"])["result"]["files"]
        self.rpc("Player.Open", item={"file": file["file"]})
        self.assertEqual(bridge.tv_cmds[-1]["kind"], "video")
        self.rpc("Player.Open", item={"path": clip["file"]})
        self.assertEqual(bridge.tv_cmds[-1]["items"][0]["title"], "Klip")
        album, = self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]
        self.rpc("Playlist.Add", playlistid=1, item={"file": file["file"]})
        self.rpc("Playlist.Add", playlistid=0, item={"albumid": album["albumid"]})
        self.rpc("Player.Open", item={"playlistid": 0, "position": 1})
        self.assertEqual(bridge.tv_cmds[-1]["items"][1]["title"], "Druhá")
        self.rpc("Playlist.Clear", playlistid=0)
        self.assertEqual(self.rpc("Playlist.GetItems", playlistid=1)["result"]["limits"]["total"], 1)

    def test_no_upstream_redirects_and_bad_path_not_forwarded(self):
        with self.assertRaises(tubehaus.Unavailable):
            self.catalog.fetch("/redirect")
        self.assertEqual(self.requests, [("/redirect", True)])
        bad = self.rpc("Player.Open", item={"file": "tizen://tube/video/playlist/../play/abcdefghiv1"})
        self.assertEqual(bad["error"]["code"], -32602)
        self.assertEqual(len(self.requests), 1)

    def test_disabled_catalog_leaves_existing_video_sources(self):
        self.catalog.base = ""
        source = self.rpc("Files.GetSources", media="video")["result"]["sources"][-1]
        self.assertEqual(source["label"], "IPTV : TV Stanice")
        self.assertEqual(self.rpc("Files.GetSources", media="music")["result"]["sources"], [])
        self.assertEqual(self.requests, [])

    def test_search_is_separate_for_music_and_video_and_results_are_playable(self):
        for kind, expected in (("music", "Píseň A&B"), ("video", "Klip A&B")):
            result = self.rpc("Files.GetDirectory", directory=f"tizen://dir/tube/{kind}/search?q=A%26B")
            file, = result["result"]["files"]
            self.assertEqual(file["title"], expected)
            self.rpc("Player.Open", item={"file": file["file"]})
            cmd = bridge.tv_cmds[-1]
            self.assertEqual((cmd["kind"], cmd["items"][0]["title"]), (kind, expected))
        self.assertEqual(len(self.requests), 2)
        with patch.object(bridge, "tv_state", {"page": "tube"}):
            self.rpc("Input.SendText", text="A&B")
            self.assertEqual(bridge.tv_cmds[-1]["action"], "tube_search")

    def test_concurrent_views_share_an_inflight_request(self):
        with ThreadPoolExecutor(max_workers=4) as pool:
            leader = pool.submit(self.catalog.fetch, "/slow")
            try:
                self.assertTrue(self.started.wait(2))
                pending = self.catalog.inflight["/slow"]
                waiting = threading.Event()
                result = pending.result

                def observe_wait():
                    waiting.set()
                    return result(timeout=2)

                with patch.object(pending, "result", side_effect=observe_wait):
                    started = threading.Barrier(4)

                    def view():
                        started.wait(2)
                        return self.catalog.fetch("/slow")

                    followers = [pool.submit(view) for _ in range(3)]
                    started.wait(2)
                    # Observe followers reaching the pending result before releasing the upstream.
                    self.assertTrue(waiting.wait(2))
                    self.resume.set()
                    self.assertEqual([f.result(timeout=2) for f in followers], [{}, {}, {}])
            finally:
                self.resume.set()
            self.assertEqual(leader.result(timeout=2), {})
        self.assertEqual(self.requests, [("/slow", True)])

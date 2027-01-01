from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hashlib
from concurrent.futures import ThreadPoolExecutor
import io
import json
import shutil
from pathlib import Path
import tempfile
import subprocess
import sys
import threading
import unittest
import urllib.error
import urllib.request
from types import SimpleNamespace
from unittest.mock import patch

import epg_server as bridge
import tubehaus


class TubeHausTest(unittest.TestCase):
    def setUp(self):
        music = patch.object(tubehaus, "YATSE_MUSIC", True)
        music.start()
        self.addCleanup(music.stop)
        requests = self.requests = []
        started = self.started = threading.Event()
        resume = self.resume = threading.Event()
        outage = self.outage = threading.Event()
        errors = self.endpoint_errors = {}
        same = "abcdefghi01"
        entries = self.payloads = {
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
            "/api/p/yt/mstate": {},
            "/api/p/yt/music/search?q=A%26B&hl=cs&region=CZ": {"songs": [{"id": same, "title": "Píseň A&B"}]},
            "/api/v1/search?type=video&q=A%26B": [{"videoId": "abcdefghiv1", "title": "Klip A&B"}],
        }

        class TubeHausFixture(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                requests.append((self.path, bool(self.headers.get("Authorization"))))
                if outage.is_set() and self.path.startswith("/api/"):
                    self.send_error(503)
                    return
                if self.path in errors:
                    self.send_error(errors[self.path])
                    return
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

    def test_tv_first_mode_hides_yatse_music_without_disabling_tv_browsing(self):
        with patch.object(tubehaus, "YATSE_MUSIC", False):
            sources = self.rpc("Files.GetSources", media="video")["result"]["sources"]
            self.assertIn("TUBEHAUS : Videa", [row["label"] for row in sources])
            self.assertNotIn("TUBEHAUS : Hudba", [row["label"] for row in sources])
            self.assertEqual(self.rpc("AudioLibrary.GetSongs")["result"]["songs"], [])
            self.assertEqual(self.requests, [])
            for kind, pid in (("music", "my-music"), ("video", "clip-set")):
                reply = self.rpc("Files.GetDirectory", directory=f"tizen://dir/tube/{kind}", tizenCompact=True)
                self.assertTrue(reply["result"]["files"])
                uri = f"tizen://dir/tube/{kind}/playlist/{pid}"
                self.assertEqual(self.rpc("Player.Open", item={"file": uri})["result"], "OK")
                self.assertEqual(bridge.tv_cmds[-1]["kind"], kind)

    def test_android_intent_cancels_pending_selection_and_validates_current_command(self):
        old = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        entered, release = threading.Event(), threading.Event()
        original = self.catalog.entries
        def slow(*args, **kwargs):
            entered.set()
            if not release.wait(4): raise TimeoutError("fixture was not released")
            return original(*args, **kwargs)
        with patch.object(bridge, "tv_local_order", {}), patch.object(bridge, "tv_local_intent", ""), \
             patch.object(self.catalog, "entries", side_effect=slow), \
             bridge.Server(("127.0.0.1", 0), bridge.Handler) as server:
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            base = f"http://127.0.0.1:{server.server_port}"
            def post(path, data):
                with urllib.request.urlopen(base + path, data=json.dumps(data).encode(), timeout=3) as response:
                    return json.load(response)
            try:
                with ThreadPoolExecutor(max_workers=1) as pool:
                    pending = pool.submit(self.rpc, "Player.Open", item={"file": old})
                    try:
                        self.assertTrue(entered.wait(2))
                        self.assertTrue(post("/tv/intent", {"intent": "1700000000000-2"})["ok"])
                    finally:
                        release.set()
                    self.assertIn("error", pending.result(timeout=3))
                self.assertEqual(bridge.tv_cmds, [])
                self.assertEqual(self.rpc("Player.Open", item={"file": "tizen://play?title=New"})["result"], "OK")
                cmd = bridge.tv_cmds[-1]
                check = {"intent": "1700000000000-2", "version": cmd["intentVersion"], "epoch": cmd["intentEpoch"]}
                self.assertEqual(cmd["tvLocalIntent"], check["intent"])
                self.assertTrue(post("/tv/intent", {"intent": check["intent"]})["ok"])
                self.assertFalse(post("/tv/intent", {"intent": "1700000000000-1"})["ok"])
                self.assertTrue(post("/tv/intent/validate", check)["ok"])
                self.assertFalse(post("/tv/intent/validate", dict(check, epoch="previous-server"))["ok"])
                self.assertTrue(post("/tv/intent", {"intent": "1700000000001-1"})["ok"])
                self.assertFalse(post("/tv/intent", {"intent": "1700000000000-3"})["ok"])
                self.assertFalse(post("/tv/intent/validate", check)["ok"])
            finally:
                release.set()
                server.shutdown()
                runner.join(2)

    @unittest.skipUnless(shutil.which("node"), "Node is required for the EPG-to-TV contract test")
    def test_kodi_song_and_clip_commands_pass_from_http_through_the_tv_player(self):
        fixture = Path(bridge.__file__).resolve().parents[1] / "TIZEN.ER/tests/tube-contract-check.js"
        with bridge.Server(("127.0.0.1", 0), bridge.Handler) as server:
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            base = f"http://127.0.0.1:{server.server_port}"

            def read(path, data=None):
                with urllib.request.urlopen(base + path, data=data, timeout=3) as response:
                    return json.load(response)

            def rpc(method, **params):
                payload = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
                return read("/jsonrpc", json.dumps(payload).encode())["result"]

            def select(item):
                since = bridge.tv_cmd_seq
                self.assertEqual(rpc("Player.Open", item=item), "OK")
                command, = read(f"/tv/poll?since={since}")["cmds"]
                return command

            try:
                album, = rpc("AudioLibrary.GetAlbums")["albums"]
                songs = rpc("AudioLibrary.GetSongs", filter={"albumid": album["albumid"]})["songs"]
                music = select({"songid": songs[1]["songid"]})
                video, = rpc("Files.GetDirectory", directory="tizen://dir/tube/video/playlist/clip-set")["files"]
                clip = select({"file": video["file"]})
                subprocess.run(["node", str(fixture)],
                               input=json.dumps({"music": music, "video": clip}),
                               text=True, check=True, timeout=10)
            finally:
                server.shutdown()
                runner.join(2)

    def test_equal_album_sort_values_keep_pages_stable_after_the_upstream_reorders(self):
        playlists = self.payloads["/api/p/yt/lib"]["playlists"]
        playlists["another"] = {"title": "Hudba", "music": True}
        now = [1000]
        for sort in ({}, {"method": "title"}, {"method": "title", "order": "descending"}):
            with self.subTest(sort=sort), patch.object(tubehaus.time, "monotonic", side_effect=lambda: now[0]):
                before = self.rpc("AudioLibrary.GetAlbums", sort=sort)["result"]["albums"]
                page_a = self.rpc("AudioLibrary.GetAlbums", sort=sort, limits={"end": 1})["result"]["albums"]
                self.payloads["/api/p/yt/lib"]["playlists"] = dict(reversed(list(playlists.items())))
                playlists = self.payloads["/api/p/yt/lib"]["playlists"]
                now[0] += 61
                page_b = self.rpc("AudioLibrary.GetAlbums", sort=sort, limits={"start": 1, "end": 2})["result"]["albums"]
                self.assertEqual(len(before), 2)
                self.assertEqual(page_a + page_b, before)
                self.assertNotEqual(page_a[0]["albumid"], page_b[0]["albumid"])

    def test_repeated_music_refresh_preserves_ids_and_reuses_available_titles(self):
        self.payloads["/api/p/yt/lib"]["playlists"]["history"] = {"title": "Jiný seznam", "music": True}
        self.payloads["/api/p/yt/pl?id=history"] = {"items": [
            "abcdefghi01", {"videoId": "abcdefghi04", "videoTitle": "Název", "duration": 180},
        ]}
        first = self.rpc("AudioLibrary.GetSongs")["result"]
        second = self.rpc("AudioLibrary.GetSongs")["result"]
        self.assertEqual(first, second)
        songs = first["songs"]
        self.assertEqual(len({song["songid"] for song in songs}), len(songs))
        row = next(song for song in songs if song["album"] == "Jiný seznam" and song["track"] == 1)
        self.assertEqual((row["title"], row["artist"]), ("Jedna", ["Interpret"]))
        self.assertTrue(any(song["title"] == "Název" and song["duration"] == 180 for song in songs))

    def test_music_metadata_follows_the_song_into_album_and_artist_views(self):
        self.payloads["/api/p/yt/lib"]["playlists"]["other"] = {"title": "Další výběr", "music": True}
        self.payloads["/api/p/yt/pl?id=other"] = {"items": ["abcdefghi01", "abcdefghi01"]}
        albumid = tubehaus.media_id("tube-album", "other")
        cold, *_ = self.rpc("AudioLibrary.GetSongs", filter={"albumid": albumid})["result"]["songs"]
        self.assertEqual(cold["title"], "abcdefghi01")
        self.rpc("AudioLibrary.GetArtists")
        detail = self.rpc("AudioLibrary.GetSongDetails", songid=cold["songid"])["result"]["songdetails"]
        self.assertEqual((detail["title"], detail["artist"]), ("Jedna", ["Interpret"]))
        all_songs = self.rpc("AudioLibrary.GetSongs")["result"]["songs"]
        tracks = [song for song in all_songs if song["album"] == "Další výběr"]
        self.assertEqual([(s["title"], s["artist"], s["duration"]) for s in tracks],
                         [("Jedna", ["Interpret"], 210)] * 2)
        self.assertNotEqual(tracks[0]["songid"], tracks[1]["songid"])
        artistid = tracks[0]["artistid"][0]
        self.assertEqual(detail, tracks[0])
        upstream_before = list(self.requests)
        self.assertEqual(self.rpc("AudioLibrary.GetSongs", filter={"albumid": albumid})["result"]["songs"], tracks)
        self.assertEqual(self.rpc("AudioLibrary.GetSongs", filter={"albumid": albumid, "artistid": artistid})
                         ["result"]["songs"], tracks)
        self.assertEqual([album["albumid"] for album in self.rpc("AudioLibrary.GetAlbums",
                         filter={"albumid": albumid, "artistid": artistid})["result"]["albums"]], [albumid])
        directory = "tizen://dir/tube/music/playlist/other"
        for compact in (False, True):
            files = self.rpc("Files.GetDirectory", media="music", directory=directory,
                             tizenCompact=compact)["result"]["files"]
            self.assertEqual([(row["label"], row["artist"], row["duration"]) for row in files],
                             [("Jedna", ["Interpret"], 210)] * 2)
            self.assertEqual([row["file"] for row in files], [row["file"] for row in tracks])
            self.assertEqual("title" in files[0], not compact)
        self.assertEqual(self.requests, upstream_before)

    def test_optional_unique_music_playlists_keep_first_ids_without_deduplicating_client_queues(self):
        self.payloads["/api/p/yt/pl?id=my-music"]["items"][0] = "abcdefghi01"
        self.payloads["/api/p/yt/lib"]["playlists"]["other"] = {"title": "Další hudba", "music": True}
        self.payloads["/api/p/yt/pl?id=other"] = {"items": ["abcdefghi01"]}
        self.payloads["/api/p/yt/pl?id=clip-set"]["items"] = ["abcdefghiv1"] * 2
        self.payloads["/api/p/yt/mstate"] = {"likes": [], "recent": ["abcdefghi01"] * 2}
        self.payloads["/api/p/yt/music/mix?list=RDAMVMabcdefghi01&v=abcdefghi01&hl=cs&region=CZ"] = {"songs": []}
        albumid = tubehaus.media_id("tube-album", "my-music")
        def songs():
            return self.rpc("AudioLibrary.GetSongs", filter={"albumid": albumid})["result"]["songs"]
        first, middle, repeated = songs()
        self.assertNotEqual(first["songid"], repeated["songid"])

        self.catalog.unique_music_playlists = True
        self.assertEqual(songs(), [first, middle])
        all_songs = self.rpc("AudioLibrary.GetSongs")["result"]["songs"]
        self.assertEqual(sum(row["file"].endswith("/play/abcdefghi01") for row in all_songs), 3)
        music = self.rpc("Files.GetDirectory", media="music", directory="tizen://dir/tube/music/playlist/my-music")
        self.assertEqual([row["file"] for row in music["result"]["files"]], [first["file"], middle["file"]])
        self.assertEqual(music["result"]["files"][0]["title"], "Jedna")
        direct = self.catalog.play(repeated["file"])
        self.assertEqual(direct["position"], 0)
        self.assertEqual([row["libraryId"] for row in direct["items"]], [first["songid"], middle["songid"]])
        explicit = tubehaus.play_queue([first["file"], repeated["file"], first["file"]], 1)
        self.assertEqual([row["libraryId"] for row in explicit["items"]],
                         [first["songid"], repeated["songid"], first["songid"]])
        self.assertEqual(len(self.catalog.entries("music", "recent")), 1)
        self.assertEqual(len(self.catalog.entries("video", "playlist", "clip-set")), 2)

    def test_equal_song_and_artist_sort_values_do_not_repeat_across_refreshed_pages(self):
        playlists = self.payloads["/api/p/yt/lib"]["playlists"]
        playlists["another"] = {"title": "Jiný seznam", "music": True}
        self.payloads["/api/p/yt/pl?id=my-music"]["items"] = [
            {"id": "abcdefghi01", "title": "Stejný název", "artist": "Interpret"},
        ]
        self.payloads["/api/p/yt/pl?id=another"] = {"items": [
            {"id": "abcdefghi02", "title": "Stejný název", "artist": "INTERPRET"},
        ]}
        now = [1000]
        with patch.object(tubehaus.time, "monotonic", side_effect=lambda: now[0]):
            for order in ("ascending", "descending"):
                for key, method in (("songs", "title"), ("artists", "artist")):
                    with self.subTest(key=key, order=order):
                        rpc = "AudioLibrary.Get" + key.title()
                        sort = {"method": method, "order": order}
                        id_key = "songid" if key == "songs" else "artistid"
                        now[0] += 61
                        playlists["another"]["updated"] = now[0]
                        first = self.rpc(rpc, sort=sort, limits={"end": 1})["result"][key][0]
                        now[0] += 61
                        playlists["my-music"]["updated"] = now[0]
                        second = self.rpc(rpc, sort=sort, limits={"start": 1, "end": 2})["result"][key][0]
                        self.assertNotEqual(first[id_key], second[id_key])

    def test_unsorted_song_pages_do_not_overlap_after_a_playlist_timestamp_changes(self):
        playlists = self.payloads["/api/p/yt/lib"]["playlists"]
        playlists["other"] = {"title": "Another", "music": True}
        self.payloads["/api/p/yt/pl?id=other"] = {"items": [{"id": "abcdefghi04", "title": "Fourth"}]}
        now = [1000]
        with patch.object(tubehaus.time, "monotonic", side_effect=lambda: now[0]):
            first = self.rpc("AudioLibrary.GetSongs", limits={"end": 1})["result"]["songs"]
            recently_added = self.rpc("AudioLibrary.GetRecentlyAddedSongs")["result"]["songs"]
            self.assertEqual(recently_added[0]["title"], "Fourth")
            playlists["my-music"]["updated"] = now[0]
            now[0] += 61
            rest = self.rpc("AudioLibrary.GetSongs", limits={"start": 1})["result"]["songs"]
            self.assertEqual(len({song["songid"] for song in first + rest}), 4)
            self.assertEqual(first + rest, self.rpc("AudioLibrary.GetSongs")["result"]["songs"])
            recently_added = self.rpc("AudioLibrary.GetRecentlyAddedSongs")["result"]["songs"]
            self.assertEqual(recently_added[0]["title"], "Jedna")

    def test_missing_track_titles_resolve_without_changing_ids_or_bulk_fetching(self):
        items = [f"sample{n:05}" for n in range(14)]
        self.payloads["/api/p/yt/pl?id=my-music"]["items"] = items
        metadata_paths = [f"/api/v1/videos/{mid}?fast=1&fields=videoId%2Ctitle" for mid in items]
        for path, mid in zip(metadata_paths, items):
            self.payloads[path] = {"videoId": mid, "title": "Název " + mid}
        original = self.rpc("AudioLibrary.GetSongs")["result"]["songs"]
        self.assertEqual([song["title"] for song in original], items)
        self.assertFalse(any(path.startswith("/api/v1/videos/") for path, _ in self.requests))
        page = self.rpc("AudioLibrary.GetSongs", limits={"end": 4})["result"]["songs"]
        self.assertEqual([song["title"] for song in page], ["Název " + items[0], "Název " + items[1], *items[2:4]])
        self.assertEqual([song["songid"] for song in page], [song["songid"] for song in original[:4]])
        detail = self.rpc("AudioLibrary.GetSongDetails", songid=original[-1]["songid"])["result"]["songdetails"]
        self.assertEqual(detail["title"], "Název " + items[-1])
        self.assertEqual(detail["songid"], original[-1]["songid"])
        after = self.rpc("AudioLibrary.GetSongs")["result"]["songs"]
        self.assertEqual(after[-1]["title"], detail["title"])
        compact, = self.rpc("Files.GetDirectory", directory="tizen://dir/tube/music/playlist/my-music",
                            tizenCompact=True, limits={"start": 13, "end": 14})["result"]["files"]
        self.assertEqual(compact["label"], detail["title"])
        self.assertEqual([path for path, _ in self.requests if path.startswith("/api/v1/videos/")],
                         [metadata_paths[0], metadata_paths[1], metadata_paths[-1]])

    def test_catalog_keeps_one_account_until_the_server_restarts(self):
        auth_file = Path(self.catalog.auth_file)
        creds = self.catalog._account_credential()
        auth_file.write_text(json.dumps({"account": ["next-fixture", "not-a-real-password"]}))
        with patch.object(self.catalog.opener, "open", wraps=self.catalog.opener.open) as request:
            self.rpc("AudioLibrary.GetAlbums")
            self.rpc("AudioLibrary.GetSongs")
            self.assertTrue(all(call.args[0].get_header("Authorization") == "Basic " + creds
                                for call in request.call_args_list))
        restarted = tubehaus.Catalog(self.catalog.base, str(auth_file))
        self.assertNotEqual(restarted._account_credential(), creds)
        self.assertEqual(restarted.cache, {})
        self.assertEqual(restarted.songs, {})
        self.assertEqual(restarted.music_hints, {})

    def test_missing_titles_do_not_take_the_lookup_budget_on_every_refresh(self):
        mids = ["abcdefghi01", "abcdefghi02", "abcdefghi03"]
        self.payloads["/api/p/yt/pl?id=my-music"]["items"] = mids
        paths = [f"/api/v1/videos/{mid}?fast=1&fields=videoId%2Ctitle" for mid in mids]
        self.payloads[paths[2]] = {"videoId": mids[2], "title": "Doplněný název"}
        now = [1000]
        with patch.object(tubehaus.time, "monotonic", side_effect=lambda: now[0]):
            def songs():
                return self.rpc("AudioLibrary.GetSongs")["result"]["songs"]
            first = songs()
            self.assertEqual([row["title"] for row in first], mids)
            second = songs()
            self.assertEqual([row["title"] for row in second], [*mids[:2], "Doplněný název"])
            self.assertEqual([row["songid"] for row in first], [row["songid"] for row in second])
            self.assertEqual([path for path, _ in self.requests if path.startswith("/api/v1/videos/")], paths)
            self.payloads[paths[0]] = {"videoId": mids[0], "title": "Nyní dostupná"}
            now[0] += 61
            self.assertEqual(songs()[0]["title"], "Nyní dostupná")

    def test_music_album_and_tracks_lazy_and_cached(self):
        album, = self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]
        self.assertEqual(album["title"], "Hudba")
        self.assertEqual(self.requests, [("/api/p/yt/lib", True), ("/api/p/yt/mstate", True)])
        songs = self.rpc("AudioLibrary.GetSongs", filter={"albumid": album["albumid"]})["result"]["songs"]
        self.assertEqual([song["title"] for song in songs], ["Jedna", "Druhá", "Jedna"])
        self.assertNotEqual(songs[0]["songid"], songs[2]["songid"])
        self.rpc("Player.Open", item={"songid": songs[1]["songid"]})
        command = bridge.tv_cmds[-1]
        self.assertEqual((command["action"], command["kind"], command["position"]), ("tube_play", "music", 1))
        self.assertEqual(command["items"][0]["duration"], 210)
        self.rpc("Player.Open", item={"songid": songs[2]["songid"]})
        self.assertEqual(bridge.tv_cmds[-1]["position"], 2)
        self.assertEqual(len(self.requests), 3)

    def test_untyped_playlists_are_listed_only_in_the_matching_media_catalog(self):
        self.payloads["/api/p/yt/lib"]["playlists"].update({
            "HPgenerated": {"title": "Untyped HP video"},
            "PLuntyped": {"title": "Untyped video"},
            "HPexplicit-video": {"title": "Explicit video", "music": False},
        })
        albums = self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]
        self.assertEqual({row["title"] for row in albums}, {"Hudba"})
        def folders(kind):
            result = self.rpc("Files.GetDirectory", media=kind, directory="tizen://dir/tube/" + kind)["result"]
            return {row["label"] for row in result["files"] if "/playlist/" in row["file"]}
        self.assertEqual(folders("music"), {"Hudba"})
        self.assertEqual(folders("video"), {"Klipy", "Untyped HP video", "Untyped video", "Explicit video"})
        self.assertEqual(self.requests, [("/api/p/yt/lib", True), ("/api/p/yt/mstate", True)])

    def test_tv_music_root_expands_feed_without_changing_yatse_folders(self):
        music = "tizen://dir/tube/music"
        full = self.rpc("Files.GetDirectory", directory=music)["result"]["files"]
        compact = self.rpc("Files.GetDirectory", directory=music, tizenCompact=True,
                           limits={"start": 0, "end": 28})["result"]
        self.assertEqual(full[0]["file"], music + "/music-feed")
        self.assertEqual([row["file"] for row in compact["files"][:7]], [
            music + "/recommended", music + "/recent", music + "/likes", music + "/recent-albums",
            music + "/suggested-playlists", music + "/charts", music + "/recent-searches",
        ])
        self.assertEqual(compact["files"][7]["file"], music + "/playlist/my-music")
        self.assertEqual(compact["limits"]["total"], 8)
        self.assertEqual(self.requests, [("/api/p/yt/lib", True)])

    def test_music_discovery_lists_generated_mixes_lazily_and_plays_them_as_audio(self):
        topic = "/api/p/yt/topic?key=music&hl=cs&region=CZ"
        self.payloads[topic] = {"shelves": [
            {"items": [{"playlistId": "VLRDsample", "title": "Mix z TubeHaus", "videoId": "abcdefghi01"},
                       {"playlistId": "RDsample", "title": "Druhý výskyt"},
                       {"videoId": "abcdefghi01"}, {"playlistId": "../other"}]},
        ]}
        endpoint = "/api/p/yt/music/mix?list=RDsample&hl=cs&region=CZ"
        self.payloads[endpoint] = {"songs": [
            {"videoId": "abcdefghi01", "title": "Jedna"},
            {"videoId": "abcdefghi02", "title": "Druhá"},
        ]}
        root = "tizen://dir/tube/"
        for media in ("video", "music"):
            files = self.rpc("Files.GetDirectory", media=media, directory=root + media)["result"]["files"]
            feed = [row for row in files if row["file"].endswith("/music-feed")]
            self.assertEqual([row["label"] for row in feed], ["MUSIC FEED / DOPORUČENÉ"] if media == "music" else [])
            if feed:
                subfolders = self.rpc("Files.GetDirectory", directory=feed[0]["file"])["result"]["files"]
                self.assertIn(root + "music/suggested-playlists", [row["file"] for row in subfolders])
        self.assertEqual(self.requests, [("/api/p/yt/lib", True)])
        self.assertEqual(self.rpc("Files.GetDirectory", directory=root + "video/discover")["result"]["files"], [])
        discover = root + "music/discover"
        mix, = self.rpc("Files.GetDirectory", directory=discover, tizenCompact=True)["result"]["files"]
        self.assertEqual((mix["label"], mix["file"]), ("Mix z TubeHaus", root + "music/mix/RDsample"))
        self.assertEqual(mix["coverId"], "abcdefghi01")
        full, = self.rpc("Files.GetDirectory", directory=discover)["result"]["files"]
        self.assertEqual(full["art"]["thumb"], bridge.kodi_image_uri(tubehaus.uri("abcdefghi01")))
        self.assertNotIn("coverId", full)
        self.assertEqual(self.requests[-1], (topic, True))
        rows = self.rpc("Files.GetDirectory", directory=mix["file"])["result"]["files"]
        self.assertEqual([row["label"] for row in rows], ["Jedna", "Druhá"])
        self.assertEqual(self.requests[-1], (endpoint, True))
        self.assertEqual(self.rpc("Player.Open", item={"file": rows[1]["file"]})["result"], "OK")
        cmd = bridge.tv_cmds[-1]
        self.assertEqual((cmd["kind"], cmd["position"]), ("music", 1))
        self.assertEqual([row["id"] for row in cmd["items"]], ["abcdefghi01", "abcdefghi02"])
        self.assertEqual(self.rpc("Player.Open", item={"path": mix["file"]})["result"], "OK")
        self.assertEqual(bridge.tv_cmds[-1]["position"], 0)
        self.assertEqual(self.rpc("Player.Open", item={"file": mix["file"]}, tizenOpenTicket="1700000000000-1")
                         ["result"], "OK")
        self.assertEqual((bridge.tv_cmds[-1]["position"], bridge.tv_cmds[-1]["openTicket"]), (0, "1700000000000-1"))
        self.assertIsNone(tubehaus.play_queue([rows[1]["file"]], 0, kind="video"))
        self.assertEqual(tubehaus.play_queue([rows[1]["file"]], 0)["kind"], "music")

    def test_recommended_playlists_include_only_music_pin_and_music_topic_mixes(self):
        self.payloads["/api/p/yt/lib"]["playlists"].update({
            "HPmusic": {"title": "NOW-FAVOURITE", "music": True, "updated": 1, "first": "abcdefghi02"},
            "HPvideo": {"title": "NOW-FAVOURITE", "music": False, "updated": 2},
            "HPuntyped": {"title": "NOW-FAVOURITE", "updated": 3},
        })
        topic = "/api/p/yt/topic?key=music&hl=cs&region=CZ"
        self.payloads[topic] = {"shelves": [{"items": [{"playlistId": "RDmusic", "title": "Mix"}]}]}
        root = "tizen://dir/tube/music"
        files = self.rpc("Files.GetDirectory", directory=root + "/suggested-playlists")["result"]["files"]
        self.assertEqual([row["file"] for row in files], [root + "/playlist/HPmusic", root + "/mix/RDmusic"])
        self.assertEqual(files[0]["art"]["thumb"], bridge.kodi_image_uri(tubehaus.uri("abcdefghi02")))
        self.assertEqual(self.requests, [("/api/p/yt/lib", True), (topic, True)])
        self.payloads["/api/p/yt/pl?id=HPmusic"] = {"items": [{"id": "abcdefghi02", "title": "Favorit"}]}
        self.assertEqual(self.rpc("Player.Open", item={"file": files[0]["file"]})["result"], "OK")
        self.assertEqual((bridge.tv_cmds[-1]["kind"], bridge.tv_cmds[-1]["items"][0]["title"]), ("music", "Favorit"))

    def test_youtube_music_and_video_charts_require_matching_media_and_play_from_public_playlist(self):
        root = "tizen://dir/tube/"
        # IDs fixed in the reference addon: global songs and global music videos.
        ids = {"music": "PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i", "video": "PL4fGSI1pDJn6t3TXLGiiJdD-sZbrG3tG0"}
        for kind, other in (("music", "video"), ("video", "music")):
            files = self.rpc("Files.GetDirectory", directory=root + kind + "/charts")["result"]["files"]
            paths = [row["file"] for row in files]
            self.assertIn(root + kind + "/chart/" + ids[kind], paths)
            self.assertTrue(all(not path.endswith(ids[other]) for path in paths))
            self.assertEqual(self.rpc("Files.GetDirectory", directory=root + kind + "/chart/" + ids[other])
                             ["result"]["files"], [])
            self.assertIsNone(tubehaus.play_folder(root + kind + "/chart/" + ids[other]))
            self.assertTrue(files[0]["art"]["thumb"])
        self.assertEqual(self.requests, [], "opening either chart menu does not load a playlist")
        for kind, pid in ids.items():
            endpoint = "/api/v1/playlists/" + pid
            self.payloads[endpoint] = {"videos": [
                {"videoId": "abcdefghi01", "title": "First"},
                {"videoId": "abcdefghi02", "title": "Second"},
            ]}
            chart = root + kind + "/chart/" + pid
            declared = self.rpc("Files.GetDirectory", directory=chart, media=kind)["result"]["files"]
            self.assertEqual([row["type"] for row in declared], ["song" if kind == "music" else "musicvideo"] * 2)
            self.assertEqual(self.rpc("Player.Open", item={"file": declared[1]["file"]})["result"], "OK")
            self.assertEqual((bridge.tv_cmds[-1]["kind"], bridge.tv_cmds[-1]["position"]), (kind, 1))
            self.assertEqual(self.rpc("Player.Open", item={"path": chart})["result"], "OK")
            self.assertEqual((bridge.tv_cmds[-1]["kind"], bridge.tv_cmds[-1]["position"]), (kind, 0))
            self.assertEqual(self.requests.count((endpoint, True)), 1)

    def test_music_mix_can_use_playlist_tracks_when_the_mix_endpoint_has_no_songs(self):
        self.payloads["/api/p/yt/music/mix?list=RDsample&hl=cs&region=CZ"] = {"songs": []}
        self.payloads["/api/v1/playlists/RDsample"] = {"videos": [{"videoId": "abcdefghi01", "title": "Objev"}]}
        reply = self.rpc("Files.GetDirectory", directory="tizen://dir/tube/music/mix/RDsample")
        self.assertEqual([row["label"] for row in reply["result"]["files"]], ["Objev"])

    def test_personalized_mix_uses_recent_music_and_preserves_its_album_id(self):
        music = "tizen://dir/tube/music"
        state = "/api/p/yt/mstate"
        recent, liked, suggestion = "abcdefghi01", "abcdefghi02", "abcdefghi04"
        self.payloads[state] = {"recent": [{"id": recent, "title": "Naposledy"}], "likes": [{"id": liked, "title": "Líbí"}]}
        for seed in (recent, liked):
            endpoint = f"/api/p/yt/music/mix?list=RDAMVM{seed}&v={seed}&hl=cs&region=CZ"
            self.payloads[endpoint] = {"songs": [{"id": seed}, {"id": suggestion, "title": "Tip"}, {"id": suggestion}]}
        albums = self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]
        by_name = {album["title"]: album["albumid"] for album in albums}
        mix_id = by_name["Rychlý výběr · TubeHaus"]
        self.assertEqual(set(by_name), {"Hudba", "Rychlý výběr · TubeHaus",
                                        "Poslechnout znovu · TubeHaus", "Oblíbené · TubeHaus"})
        root = self.rpc("Files.GetDirectory", directory=music)["result"]["files"]
        self.assertNotIn(music + "/recommended", [row["file"] for row in root])
        feed = self.rpc("Files.GetDirectory", directory=music + "/music-feed")["result"]["files"]
        self.assertIn(music + "/recommended", [row["file"] for row in feed])
        compact = self.rpc("Files.GetDirectory", directory=music, tizenCompact=True)["result"]["files"]
        saved = next(row for row in compact if row["file"].endswith("/my-music"))
        self.assertEqual(saved["coverId"], recent)
        self.assertEqual(self.requests, [("/api/p/yt/lib", True), (state, True)])
        for seed, title in ((recent, "Naposledy"), (liked, "Nový poslech")):
            folder, = self.rpc("Files.GetDirectory", directory=music + "/recommended")["result"]["files"]
            self.assertEqual(folder["label"], "Mix podle: " + title)
            self.assertEqual(folder["file"], music + "/mix/RDAMVM" + seed)
            self.assertEqual(folder["thumbnail"], bridge.kodi_image_uri(tubehaus.uri(seed)))
            track, = self.rpc("Files.GetDirectory", directory=folder["file"])["result"]["files"]
            self.assertEqual(track["title"], "Tip")
            self.assertEqual(self.requests[-1][0], f"/api/p/yt/music/mix?list=RDAMVM{seed}&v={seed}&hl=cs&region=CZ")
            self.assertEqual(self.rpc("Player.Open", item={"file": track["file"]})["result"], "OK")
            self.assertEqual((bridge.tv_cmds[-1]["kind"], bridge.tv_cmds[-1]["items"][0]["id"]), ("music", suggestion))
            self.assertEqual(self.rpc("Player.Open", item={"path": music + "/recommended"})["result"], "OK")
            self.assertEqual(bridge.tv_cmds[-1]["items"][0]["id"], suggestion)
            song, = self.rpc("AudioLibrary.GetSongs", filter={"albumid": mix_id})["result"]["songs"]
            self.assertEqual(song["file"], track["file"])
            self.assertEqual(self.rpc("Player.Open", item={"songid": song["songid"]})["result"], "OK")
            self.assertEqual(bridge.tv_cmds[-1]["items"][0]["libraryId"], song["songid"])
            self.assertEqual(self.rpc("AudioLibrary.GetAlbumDetails", albumid=mix_id)["result"]["albumdetails"]["albumid"], mix_id)
            self.payloads[state]["recent"] = [{"id": liked, "title": "Nový poslech"}]
            self.catalog.cache.pop(state)
        self.payloads[state]["recent"] = []
        self.assertNotIn(mix_id, [a["albumid"] for a in self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]])
        self.assertEqual(self.rpc("Files.GetDirectory", directory=music + "/recommended")["result"]["files"], [])

    def test_failed_quick_picks_do_not_hide_other_music_or_trigger_global_backoff(self):
        seed = "abcdefghi01"
        mix = f"/api/p/yt/music/mix?list=RDAMVM{seed}&v={seed}&hl=cs&region=CZ"
        self.payloads["/api/p/yt/mstate"] = {"recent": [seed]}
        self.endpoint_errors[mix] = 503
        now = [1000]
        with patch.object(tubehaus, "time", SimpleNamespace(monotonic=lambda: now[0])):
            albums = self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]
            quick_id = next(a["albumid"] for a in albums if a["title"].startswith("Rychlý výběr"))
            songs = self.rpc("AudioLibrary.GetSongs")["result"]["songs"]
            self.assertEqual({row["album"] for row in songs}, {"Hudba", "Poslechnout znovu · TubeHaus"})
            self.assertTrue(self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video/feed")["result"]["files"])
            self.assertEqual(self.rpc("AudioLibrary.GetSongs", filter={"albumid": quick_id})["error"]["code"], -32100)
            self.assertEqual(self.requests.count((mix, True)), 1)
            del self.endpoint_errors[mix]
            self.payloads[mix] = {"songs": [{"id": "abcdefghi04", "title": "Tip"}]}
            now[0] += tubehaus.RETRY_DELAY + 1
            song, = self.rpc("AudioLibrary.GetSongs", filter={"albumid": quick_id})["result"]["songs"]
            self.assertEqual(song["title"], "Tip")

    def test_unavailable_recent_album_preserves_last_good_tracks(self):
        pid = "MPREtest"
        endpoint = f"/api/p/yt/music/album?id={pid}&hl=cs&region=CZ"
        self.payloads["/api/p/yt/mstate"] = {"opened": [{"kind": "album", "id": pid, "title": "Album"}]}
        self.payloads[endpoint] = {"songs": [{"id": "abcdefghi04", "title": "Track"}]}
        now = [1000]
        with patch.object(tubehaus, "time", SimpleNamespace(monotonic=lambda: now[0])):
            result = self.rpc("AudioLibrary.GetSongs")["result"]
            self.assertIn("Track", [row["title"] for row in result["songs"]])
            self.endpoint_errors[endpoint] = 404
            now[0] += tubehaus.CATALOG_FRESH_SECONDS + 1
            self.assertEqual(self.rpc("AudioLibrary.GetSongs")["result"], result)
            now[0] += 600
            songs = self.rpc("AudioLibrary.GetSongs")["result"]["songs"]
            self.assertEqual({row["album"] for row in songs}, {"Hudba"})
            self.assertTrue(self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video/feed")["result"]["files"])

    def test_saved_playlist_order_stays_stable_across_song_pages_with_history(self):
        first, second = "my-music", "other"
        playlists = self.payloads["/api/p/yt/lib"]["playlists"]
        playlists[first]["updated"] = 2
        playlists[second] = {"title": "Other", "music": True, "updated": 1}
        self.payloads["/api/p/yt/pl?id=my-music"] = {"items": [{"id": "abcdefghi01", "title": "First"}]}
        self.payloads["/api/p/yt/pl?id=other"] = {"items": [{"id": "abcdefghi02", "title": "Second"}]}
        self.payloads["/api/p/yt/mstate"] = {"likes": [{"id": "abcdefghi04", "title": "Liked"}]}
        first_scan = self.rpc("AudioLibrary.GetSongs")["result"]["songs"]
        page_a = self.rpc("AudioLibrary.GetSongs", limits={"end": 1})["result"]["songs"]
        playlists[second]["updated"] = 3
        self.catalog.cache.pop("/api/p/yt/lib")
        page_b = self.rpc("AudioLibrary.GetSongs", limits={"start": 1})["result"]["songs"]
        self.assertEqual(page_a + page_b, first_scan)
        self.assertEqual(len({song["songid"] for song in page_a + page_b}), 3)
        recent = self.rpc("AudioLibrary.GetRecentlyAddedSongs")["result"]["songs"]
        self.assertEqual([row["title"] for row in recent], ["Second", "First", "Liked"])

    def test_recent_music_albums_use_opened_music_history_and_play_tracks_as_audio(self):
        self.payloads["/api/p/yt/mstate"] = {"opened": [
            {"kind": "album", "id": "MPREfixture", "title": "Recent album"},
            {"kind": "album", "id": "MPREfixture", "title": "Repeated"},
            {"kind": "artist", "id": "ArtistFixture", "title": "Artist"},
            {"kind": "video", "id": "abcdefghi01", "title": "Video"},
        ], "searches": [{"id": "A&B"}, {"id": "a&b"}, {"id": ""}]}
        endpoint = "/api/p/yt/music/album?id=MPREfixture&hl=cs&region=CZ"
        self.payloads[endpoint] = {"tracks": [{"videoId": "abcdefghi02", "title": "Album song"}] * 2}
        root = "tizen://dir/tube/music"
        files = self.rpc("Files.GetDirectory", directory=root + "/music-feed", tizenCompact=True)["result"]["files"]
        self.assertEqual([row["label"] for row in files], [
            "Rychlý výběr", "Poslechnout znovu", "Oblíbené", "Nedávná alba / interpreti",
            "Doporučené playlisty", "Žebříčky YouTube Music", "Nedávná hledání",
        ])
        self.assertEqual(self.requests, [], "opening the feed only lists folders")
        album, artist = self.rpc("Files.GetDirectory", directory=root + "/recent-albums")["result"]["files"]
        self.assertEqual((artist["label"], artist["file"]), ("Artist", root + "/artist/ArtistFixture"))
        self.payloads["/api/p/yt/music/artist?id=ArtistFixture&hl=cs&region=CZ"] = {
            "songs": [{"videoId": "abcdefghi04", "title": "Artist song"}],
        }
        self.assertEqual(self.rpc("Player.Open", item={"path": artist["file"]})["result"], "OK")
        self.assertEqual((bridge.tv_cmds[-1]["kind"], bridge.tv_cmds[-1]["items"][0]["id"]), ("music", "abcdefghi04"))
        search, = self.rpc("Files.GetDirectory", directory=root + "/recent-searches")["result"]["files"]
        self.assertEqual((search["label"], search["file"]), ("A&B", root + "/search?q=A%26B"))
        song, = self.rpc("Files.GetDirectory", directory=search["file"])["result"]["files"]
        self.assertEqual(song["title"], "Píseň A&B")
        self.assertEqual((album["label"], album["file"]), ("Recent album", root + "/album/MPREfixture"))
        song, = self.rpc("Files.GetDirectory", directory=album["file"])["result"]["files"]
        self.assertEqual(song["title"], "Album song")
        albums = self.rpc("AudioLibrary.GetRecentlyAddedAlbums")["result"]["albums"]
        self.assertEqual([row["title"] for row in albums], ["Hudba", "Recent album"])
        library_song, = self.rpc("AudioLibrary.GetSongs", filter={"albumid": albums[1]["albumid"]})["result"]["songs"]
        self.assertEqual(library_song["file"], song["file"])
        self.assertEqual(self.rpc("Player.Open", item={"albumid": albums[1]["albumid"]})["result"], "OK")
        self.assertEqual(bridge.tv_cmds[-1]["items"][0]["libraryId"], library_song["songid"])
        self.assertEqual(self.rpc("Player.Open", item={"path": album["file"]})["result"], "OK")
        self.assertEqual((bridge.tv_cmds[-1]["kind"], bridge.tv_cmds[-1]["items"][0]["id"]), ("music", "abcdefghi02"))
        video = self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video/album/MPREfixture")["result"]["files"]
        self.assertEqual(video, [])

    def test_music_album_filter_matches_tracks_from_the_selected_artist(self):
        self.payloads["/api/p/yt/lib"]["playlists"]["other"] = {"title": "Další", "music": True}
        self.payloads["/api/p/yt/pl?id=other"] = {"items": [
            {"id": "abcdefghi04", "title": "Jiná", "artist": "Druhý interpret"},
        ]}
        albums = self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]
        self.assertEqual(len(albums), 2)
        self.assertEqual(self.requests, [("/api/p/yt/lib", True), ("/api/p/yt/mstate", True)])
        artists = self.rpc("AudioLibrary.GetArtists")["result"]["artists"]
        artist = next(row for row in artists if row["artist"] == "Druhý interpret")
        for method in ("AudioLibrary.GetAlbums", "AudioLibrary.GetRecentlyAddedAlbums"):
            result = self.rpc(method, filter={"artistid": artist["artistid"]})["result"]
            self.assertEqual([row["title"] for row in result["albums"]], ["Další"])
            self.assertEqual(result["limits"]["total"], 1)
        self.assertEqual(self.rpc("AudioLibrary.GetAlbums", filter={"artistid": -1})["result"]["albums"], [])

    def test_named_artist_and_album_filters_limit_results_before_pagination(self):
        self.payloads["/api/p/yt/lib"]["playlists"]["other"] = {"title": "Příběhy", "music": True}
        self.payloads["/api/p/yt/pl?id=other"] = {"items": [
            {"id": "abcdefghi04", "title": "Jiná", "artist": "Žofie"},
            {"id": "abcdefghi05", "title": "Další", "artist": "Žofie"},
            {"id": "abcdefghi06", "title": "Ostatní", "artist": "Interpret"},
        ]}
        page = self.rpc("AudioLibrary.GetSongs", filter={"artist": "Z\u030cOFIE", "album": "příběhy"},
                        limits={"start": 1, "end": 2})["result"]
        self.assertEqual([row["title"] for row in page["songs"]], ["Další"])
        self.assertEqual(page["limits"], {"start": 1, "end": 2, "total": 2})
        for method, key in (("AudioLibrary.GetSongs", "songs"), ("AudioLibrary.GetAlbums", "albums"),
                            ("AudioLibrary.GetArtists", "artists")):
            self.assertEqual(self.rpc(method, filter={"artist": "Nikdo"})["result"][key], [])
        albums = self.rpc("AudioLibrary.GetAlbums", filter={"artist": "žofie"})["result"]["albums"]
        self.assertEqual([a["title"] for a in albums], ["Příběhy"])
        self.assertEqual(self.rpc("AudioLibrary.GetSongs", filter={"artist": "Žofie", "artistid": -1})
                         ["result"]["songs"], [])

    def test_genre_scope_uses_catalog_genre_and_unmatched_filter_skips_upstream(self):
        for method, key, filters in (
            ("AudioLibrary.GetSongs", "songs", {"genreid": 77}),
            ("AudioLibrary.GetAlbums", "albums", {"genre": "Rock"}),
            ("AudioLibrary.GetArtists", "artists", {"songgenreid": 77}),
            ("AudioLibrary.GetArtists", "artists", {"songgenre": "Rock"}),
        ):
            page = self.rpc(method, filter=filters)["result"]
            self.assertEqual(page, {key: [], "limits": {"start": 0, "end": 0, "total": 0}})
        self.assertEqual(self.requests, [])
        albums = self.rpc("AudioLibrary.GetAlbums", filter={"genre": "tubehaus"})["result"]["albums"]
        self.assertEqual([a["title"] for a in albums], ["Hudba"])
        artists = self.rpc("AudioLibrary.GetArtists", filter={"songgenreid": 1})["result"]["artists"]
        self.assertIn("Interpret", [row["artist"] for row in artists])

    def test_artist_of_an_already_listed_song_does_not_load_the_whole_library(self):
        first, *_ = self.rpc("AudioLibrary.GetSongs")["result"]["songs"]
        with patch.object(self.catalog, "albums", side_effect=AssertionError("known song should skip album scan")):
            reply = self.rpc("AudioLibrary.GetArtists", filter={"songid": first["songid"]})["result"]
            self.assertEqual(reply["limits"], {"start": 0, "end": 1, "total": 1})
            row, = reply["artists"]
            self.assertEqual((row["artistid"], row["artist"], row["thumbnail"]),
                             (first["artistid"][0], first["artist"][0], first["thumbnail"]))
            self.assertEqual(self.rpc("AudioLibrary.GetArtists", filter={"songid": first["songid"], "artist": "Nikdo"})
                             ["result"]["artists"], [])
        self.assertEqual(self.rpc("AudioLibrary.GetArtists", filter={"songid": -1})["result"]["artists"], [])

    def test_artist_page_renders_only_the_returned_artist_and_keeps_its_first_cover(self):
        self.payloads["/api/p/yt/pl?id=my-music"]["items"] = [
            {"id": f"sample{n:05}", "title": f"Skladba {n}", "artist": "Druhý" if n % 2 else "První"}
            for n in range(100)
        ]
        with patch.object(bridge, "kodi_image_uri", wraps=bridge.kodi_image_uri) as image:
            result = self.rpc("AudioLibrary.GetArtists", sort={"method": "label"}, limits={"end": 1})["result"]
            self.assertEqual(image.call_count, 1)
        self.assertEqual(result["limits"], {"start": 0, "end": 1, "total": 2})
        artist, = result["artists"]
        self.assertEqual(artist["artist"], "Druhý")
        self.assertIn("sample00001", artist["thumbnail"])
        self.assertEqual(artist["art"]["thumb"], artist["thumbnail"])
        detail = self.rpc("AudioLibrary.GetArtistDetails", artistid=artist["artistid"])["result"]
        self.assertEqual(detail["artistdetails"], artist)
        self.assertEqual(len(self.requests), 3)

    def test_music_pages_and_artists_reuse_normalized_tracks_until_a_playlist_refresh(self):
        path = "/api/p/yt/pl?id=my-music"
        self.payloads[path]["items"] = [
            {"id": f"sample{n:05}", "title": f"Skladba {n:04}", "artist": "Interpret"}
            for n in range(4613)
        ]
        now = [1000]
        with (patch.object(tubehaus.time, "monotonic", side_effect=lambda: now[0]),
              patch.object(self.catalog, "_normalize_entries", wraps=self.catalog._normalize_entries) as normalize):
            first = self.rpc("AudioLibrary.GetSongs", limits={"start": 0, "end": 1000})["result"]
            last = self.rpc("AudioLibrary.GetSongs", limits={"start": 4000, "end": 5000})["result"]
            self.assertEqual(first["limits"]["total"], 4613)
            self.assertEqual(last["limits"], {"start": 4000, "end": 4613, "total": 4613})
            self.assertEqual(last["songs"][-1]["track"], 4613)
            self.assertEqual(self.rpc("AudioLibrary.GetArtists")["result"]["artists"][0]["artist"], "Interpret")
            self.assertEqual(normalize.call_count, 1)
            self.payloads[path]["items"] = [{"id": "abcdefghi04", "title": "Nová"}]
            now[0] += 61
            fresh = self.rpc("AudioLibrary.GetSongs")["result"]["songs"]
            self.assertEqual([row["title"] for row in fresh], ["Nová"])
            self.assertEqual(normalize.call_count, 2)

    def test_artist_sort_uses_the_performer_and_does_not_reorder_playback(self):
        self.payloads["/api/p/yt/pl?id=my-music"]["items"] = [
            {"id": "abcdefghi01", "title": "A skladba", "artist": "Zpěvák"},
            {"id": "abcdefghi02", "title": "Z skladba", "artist": "Alena"},
            {"id": "abcdefghi03", "title": "B skladba", "artist": "alena"},
        ]
        first = self.rpc("AudioLibrary.GetSongs", sort={"method": "artist", "order": "ascending"},
                         limits={"end": 2})["result"]
        self.assertEqual([(song["title"], song["track"]) for song in first["songs"]],
                         [("Z skladba", 2), ("B skladba", 3)])
        self.assertEqual(first["limits"]["total"], 3)
        result = self.rpc("AudioLibrary.GetSongs", sort={"method": "artist", "order": "descending"})["result"]
        self.assertEqual(result["songs"][0]["title"], "A skladba")
        self.assertEqual(self.rpc("Player.Open", item={"songid": first["songs"][0]["songid"]})["result"], "OK")
        self.assertEqual(bridge.tv_cmds[-1]["position"], 1)
        self.assertEqual([item["id"] for item in bridge.tv_cmds[-1]["items"]],
                         ["abcdefghi01", "abcdefghi02", "abcdefghi03"])

    def test_song_pages_render_only_selected_artwork_and_keep_original_track_numbers(self):
        self.payloads["/api/p/yt/pl?id=my-music"]["items"] = [
            {"id": f"sample{n:05}", "title": f"Skladba {n:03}", "artist": "První" if n % 2 == 0 else "Druhý"}
            for n in reversed(range(150))
        ]
        with patch.object(bridge, "kodi_image_uri", wraps=bridge.kodi_image_uri) as render_image:
            result = self.rpc("AudioLibrary.GetSongs", sort={"method": "title", "order": "descending"},
                              filter={"artistid": tubehaus.media_id("tube-artist", "První")},
                              limits={"start": 14, "end": 17})["result"]
            self.assertEqual(render_image.call_count, 3)
        self.assertEqual(result["limits"], {"start": 14, "end": 17, "total": 75})
        songs = result["songs"]
        self.assertEqual([(song["title"], song["track"]) for song in songs],
                         [("Skladba 120", 30), ("Skladba 118", 32), ("Skladba 116", 34)])
        self.assertTrue(all(song["thumbnail"] == song["art"]["thumb"] for song in songs))
        self.assertEqual(self.rpc("AudioLibrary.GetSongDetails", songid=songs[0]["songid"])["result"]["songdetails"], songs[0])
        self.assertEqual(self.rpc("Player.Open", item={"songid": songs[0]["songid"]})["result"], "OK")
        self.assertEqual(bridge.tv_cmds[-1]["position"], 29)
        self.assertEqual(bridge.tv_cmds[-1]["items"][29]["id"], "sample00120")
        self.assertEqual(self.requests, [("/api/p/yt/lib", True), ("/api/p/yt/mstate", True),
                                         ("/api/p/yt/pl?id=my-music", True)])

    def test_music_availability_is_independent_of_video_catalogs_and_upstream(self):
        flag = "library.hascontent(music)"
        with patch.object(bridge, "get_csfd_cache", side_effect=AssertionError("video catalog must not be read")):
            result = self.rpc("XBMC.GetInfoBooleans", booleans=[flag])["result"]
            self.assertEqual(result, {flag: True})
            self.assertTrue(self.catalog.music_rpc_health()["availability"]["enabled"])
            self.catalog.base = ""
            self.assertEqual(self.rpc("XBMC.GetInfoBooleans", booleans=[flag])["result"], {flag: False})
            self.assertFalse(self.catalog.music_rpc_health()["availability"]["enabled"])
        self.assertEqual(self.requests, [])

    def test_music_rpc_health_tracks_recent_pages_and_errors_without_request_data(self):
        self.assertEqual(self.catalog.music_rpc_health(), {})
        self.rpc("AudioLibrary.GetAlbums")
        self.rpc("AudioLibrary.GetArtists", limits={"end": 1})
        self.rpc("AudioLibrary.GetSongs", limits={"start": 1, "end": 2})
        stats = self.catalog.music_rpc_health()
        self.assertEqual({key: (row["returned"], row["total"]) for key, row in stats.items()},
                         {"albums": (1, 1), "artists": (1, 2), "songs": (1, 3)})
        self.assertTrue(all(set(row) == {"returned", "total", "ageSeconds"} for row in stats.values()))
        self.outage.set()
        self.catalog.cache.clear()
        self.assertIn("error", self.rpc("AudioLibrary.GetSongs"))
        self.assertEqual(self.catalog.music_rpc_health()["songs"]["errorCode"], -32100)

    def test_music_trace_distinguishes_album_and_queue_reads_without_exposing_content(self):
        self.rpc("AudioLibrary.GetSongs", filter={"album": "Hudba"})
        self.rpc("AudioLibrary.GetSongs", filter={"album": "Private missing album"})
        self.rpc("Playlist.GetItems", playlistid=0)
        first, empty, queue = self.catalog.music_trace_health()
        self.assertEqual((first["view"], first["albumFilter"], first["returned"]), ("library", True, 3))
        self.assertEqual((first["duplicateIds"], first["duplicateFiles"], first["repeatedRecordings"]), (0, 0, 1))
        self.assertEqual((first["repeatedWithinPlaylists"], first["sortMethod"]), (1, "default"))
        self.assertEqual((empty["view"], empty["total"], empty["returned"]), ("library", 0, 0))
        self.assertEqual((queue["view"], queue["returned"]), ("queue", 0))
        self.payloads["/api/p/yt/lib"]["playlists"]["other"] = {"title": "ExampleAlbumTitle_938", "music": True}
        self.payloads["/api/p/yt/pl?id=other"] = {"items": ["abcdefghi01"]}
        self.catalog.cache.pop("/api/p/yt/lib")
        self.rpc("AudioLibrary.GetSongs", sort={"method": "Private order"})
        across_albums = self.catalog.music_trace_health()[-1]
        self.assertEqual((across_albums["repeatedRecordings"], across_albums["repeatedWithinPlaylists"]), (2, 1))
        self.assertEqual(across_albums["sortMethod"], "other")
        encoded = json.dumps(self.catalog.music_trace_health())
        for value in ("Hudba", "Private", "ExampleAlbumTitle_938", "abcdefghi", "tizen://"):
            self.assertNotIn(value, encoded)
        for _ in range(17):
            self.rpc("Playlist.GetItems", playlistid=0)
        self.assertEqual({entry["view"] for entry in self.catalog.music_trace_health()}, {"queue"})
        self.assertEqual(len(self.catalog.music_trace_health()), 16)

    def test_music_health_distinguishes_configuration_auth_and_an_empty_account(self):
        self.assertEqual(tubehaus.Catalog().music_health(), {
            "state": "disabled", "missing": ["TUBEHAUS_URL", "TUBEHAUS_AUTH_FILE"]})
        missing = tubehaus.Catalog(self.catalog.base, self.catalog.auth_file + ".not-present")
        with self.assertRaises(tubehaus.Unavailable):
            missing.albums()
        self.assertEqual(missing.music_health(), {"state": "unavailable", "reason": "account_file"})
        self.assertEqual(self.requests, [])

        rejected = tubehaus.Catalog(self.catalog.base, self.catalog.auth_file)
        failure = urllib.error.HTTPError(self.catalog.base + "/api/p/yt/lib", 401, "fixture secret", {}, None)
        with patch.object(rejected.opener, "open", side_effect=failure) as attempt:
            for _ in range(2):
                with self.assertRaises(tubehaus.Unavailable):
                    rejected.albums()
                self.assertEqual(rejected.music_health(), {"state": "unavailable", "reason": "authentication"})
            self.assertEqual(attempt.call_count, 1, "retry delay preserves the failure reason")

        del self.payloads["/api/p/yt/lib"]["playlists"]["my-music"]
        self.payloads["/api/p/yt/mstate"] = {"likes": [], "recent": []}
        self.assertEqual(self.catalog.albums(), [])
        self.assertEqual(self.catalog.music_health(), {"state": "empty", "albums": 0})
        self.assertEqual(self.requests, [("/api/p/yt/lib", True), ("/api/p/yt/mstate", True)])

    def test_operator_audit_separates_identical_ids_from_a_song_in_two_albums(self):
        self.payloads["/api/p/yt/lib"]["playlists"]["other"] = {"title": "Hudba", "music": True}
        self.payloads["/api/p/yt/pl?id=other"] = {"items": ["abcdefghi01", "abcdefghi04"]}
        script = Path(bridge.__file__).with_name("check_tubehaus.py")
        with bridge.Server(("127.0.0.1", 0), bridge.Handler) as server:
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            cmd = [sys.executable, str(script), f"http://127.0.0.1:{server.server_port}", "--audit"]
            try:
                run = subprocess.run(cmd + ["--page-sizes", "2", "3"], capture_output=True, text=True, timeout=8)
                self.assertEqual(run.returncode, 0, run.stderr)
                audit = json.loads(run.stdout)
                self.assertEqual(audit["identityAuditPageSizes"], [2, 3])
                library_pages = [(entry["start"], entry["end"]) for entry in self.catalog.music_trace_health()
                                 if entry["view"] == "library"]
                self.assertEqual(library_pages, [(0, 1), (0, 2), (2, 4), (4, 5), (0, 3), (3, 5)])
                report = audit["identityAudit"]
                self.assertEqual(report["albums"]["repeatedAlbumNames"], 1)
                self.assertEqual(report["songs"]["recordingsInMultipleAlbums"], 1)
                self.assertEqual(report["songs"]["repeatedWithinAlbums"], 1)
                self.assertEqual(report["songs"]["albumsWithRepeats"], 1)
                self.assertEqual(report["songs"]["titlesStillIds"], 1)
                self.assertEqual(report["songs"]["rows"], 5)
                self.assertEqual(report["songs"]["duplicateIds"], 0)
                self.assertTrue(report["songs"]["sameIds"])
                self.assertTrue(report["songs"]["sameOrder"])
                self.assertTrue(report["albums"]["sameIds"])
                self.assertNotIn("abcdefghi04", run.stdout)
                ambiguous = subprocess.run(cmd[:-1] + ["--playlist", "Hudba"], capture_output=True, text=True, timeout=5)
                self.assertEqual(ambiguous.returncode, 1, ambiguous.stderr)
                self.assertEqual(json.loads(ambiguous.stdout), {
                    "state": "ambiguous_or_missing_playlist", "albumMatches": 2, "folderMatches": 2})
            finally:
                server.shutdown()
                runner.join(2)

    def test_operator_check_reports_music_even_if_the_first_album_is_empty(self):
        self.payloads["/api/p/yt/lib"]["playlists"]["empty"] = {"title": "First", "music": True, "updated": 1}
        self.payloads["/api/p/yt/pl?id=empty"] = {"items": []}
        script = Path(bridge.__file__).with_name("check_tubehaus.py")
        with bridge.Server(("127.0.0.1", 0), bridge.Handler) as server:
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            cmd = [sys.executable, str(script), f"http://127.0.0.1:{server.server_port}"]
            try:
                ready = subprocess.run(cmd, capture_output=True, text=True, timeout=5)
                self.assertEqual(ready.returncode, 0, ready.stderr)
                result = json.loads(ready.stdout)
                self.assertEqual(result["state"], "ready")
                self.assertEqual(result["albums"], 2)
                self.assertEqual(result["songs"], 3)
                self.assertEqual(result["artists"], 2)
                self.assertTrue(result["musicInSharedFiles"])
                self.assertTrue(result["videoInSharedFiles"])
                self.assertNotIn("Interpret", ready.stdout)
                self.assertNotIn("Jedna", ready.stdout)
                self.assertEqual(bridge.tv_cmds, [])
                single = subprocess.run(cmd + ["--playlist", "Hudba"], capture_output=True, text=True, timeout=5)
                self.assertEqual(single.returncode, 0, single.stdout)
                audit = json.loads(single.stdout)
                self.assertEqual(audit["state"], "matching_playlist")
                self.assertTrue(audit["sameFiles"])
                self.assertEqual(audit["library"]["duplicateIds"], 0)
                for view in ("library", "files"):
                    self.assertEqual(audit[view]["rows"], 3)
                    self.assertEqual(audit[view]["duplicateFiles"], 0)
                    self.assertEqual(audit[view]["repeatedRecordings"], 1)
                for private_text in ("Hudba", "abcdefghi01", "Interpret"):
                    self.assertNotIn(private_text, single.stdout)
                self.assertEqual(bridge.tv_cmds, [])
                self.catalog.base = ""
                disabled = subprocess.run(cmd, capture_output=True, text=True, timeout=5)
                self.assertEqual(disabled.returncode, 1)
                self.assertEqual(json.loads(disabled.stdout), {"state": "disabled", "missing": ["TUBEHAUS_URL"]})
            finally:
                server.shutdown()
                runner.join(2)

    def test_music_library_uses_favorites_and_history_without_playlists_or_an_active_tv(self):
        del self.payloads["/api/p/yt/lib"]["playlists"]["my-music"]
        favorite = {"id": "abcdefghi01", "title": "Skladba", "artist": "Interpret", "len": 200}
        self.payloads["/api/p/yt/mstate"] = {"likes": [favorite], "recent": [favorite, favorite]}
        mix = "/api/p/yt/music/mix?list=RDAMVMabcdefghi01&v=abcdefghi01&hl=cs&region=CZ"
        self.payloads[mix] = {"songs": []}
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()

            def rpc(method, **params):
                request = json.dumps({"jsonrpc": "2.0", "id": 2, "method": method, "params": params}).encode()
                with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/jsonrpc", data=request, timeout=3) as response:
                    return json.load(response)["result"]

            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/health", timeout=2) as response:
                    health = json.load(response)
                    self.assertEqual(health["tubehausMusic"], {"state": "unchecked"})
                    self.assertFalse(health["tubehausMusicOptions"]["uniqueMusicPlaylists"])
                with patch.object(self.catalog, "unique_music_playlists", True):
                    with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/health", timeout=2) as response:
                        self.assertTrue(json.load(response)["tubehausMusicOptions"]["uniqueMusicPlaylists"])
                self.assertEqual(self.requests, [], "the health check must not contact TubeHaus")
                self.assertEqual(rpc("Player.GetActivePlayers"), [])
                self.assertEqual(rpc("XBMC.GetInfoBooleans", booleans=["Library.HasContent(Music)"]),
                                 {"Library.HasContent(Music)": True})
                albums = rpc("AudioLibrary.GetAlbums")["albums"]
                with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/health", timeout=2) as response:
                    health = json.load(response)
                    self.assertEqual(health["tubehausMusic"], {"state": "ready", "albums": 3})
                    self.assertEqual(health["tubehausMusicRequests"]["albums"]["returned"], 3)
                self.assertEqual([album["title"] for album in albums], ["Oblíbené · TubeHaus", "Poslechnout znovu · TubeHaus", "Rychlý výběr · TubeHaus"])
                self.assertTrue(all(album["thumbnail"] for album in albums))
                self.assertIn("AudioLibrary.GetRecentlyAddedAlbums", rpc("JSONRPC.Introspect")["methods"])
                self.assertEqual(rpc("AudioLibrary.GetRecentlyAddedAlbums")["albums"], albums)
                self.assertEqual(rpc("AudioLibrary.GetAlbumDetails", albumid=albums[0]["albumid"])["albumdetails"], albums[0])
                first, second = rpc("AudioLibrary.GetSongs")["songs"]
                self.assertNotEqual(first["songid"], second["songid"])
                self.assertEqual(rpc("AudioLibrary.GetSongs", filter={"albumid": albums[0]["albumid"]})["songs"], [first])
                self.assertEqual(rpc("AudioLibrary.GetSongDetails", songid=first["songid"])["songdetails"], first)
                self.assertEqual(rpc("Player.Open", item={"songid": first["songid"]}), "OK")
                self.assertEqual((bridge.tv_cmds[-1]["kind"], bridge.tv_cmds[-1]["items"][0]["libraryId"]),
                                 ("music", first["songid"]))
                self.assertEqual(rpc("Playlist.Add", playlistid=0, item={"albumid": albums[1]["albumid"]}), "OK")
                self.assertEqual(rpc("Player.Open", item={"playlistid": 0, "position": 0}), "OK")
                self.assertEqual(bridge.tv_cmds[-1]["items"][0]["libraryId"], second["songid"])
                video = rpc("Files.GetDirectory", directory="tizen://dir/tube/video")["files"]
                self.assertEqual([row["label"] for row in video], ["Odběry", "Trendy", "Žebříčky hudebních videí", "Klipy"])
                self.assertEqual(self.requests, [("/api/p/yt/lib", True), ("/api/p/yt/mstate", True), (mix, True)])
            finally:
                server.shutdown()
                runner.join(2)

    def test_search_cache_pressure_preserves_album_and_tracks_for_tv_and_yatse(self):
        album, = self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]
        songs = self.rpc("AudioLibrary.GetSongs", filter={"albumid": album["albumid"]})["result"]["songs"]
        for query in ("first", "second", "third"):
            self.payloads[f"/api/v1/search?type=video&q={query}"] = [{"id": "abcdefghiv1", "title": query}]
        with patch.object(tubehaus, "CATALOG_CACHE_LIMIT", 4):
            for query in ("first", "second", "third", "third"):
                self.assertEqual(self.catalog.entries("video", "search", query=query)[0]["title"], query)
            self.assertEqual(len(self.requests), 6, "a repeat of the latest search uses its cached result")
            self.outage.set()
            self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["result"]["albums"][0]["albumid"], album["albumid"])
            playlist = self.rpc("Files.GetDirectory", directory="tizen://dir/tube/music/playlist/my-music")
            self.assertEqual([row["title"] for row in playlist["result"]["files"]], [row["title"] for row in songs])
            self.assertEqual(len(self.requests), 6, "searches must not evict the album or its playlist")

    def test_repeat_music_pages_use_fresh_albums_without_worker_threads(self):
        self.payloads["/api/p/yt/lib"]["playlists"]["other"] = {"title": "Second", "music": True}
        endpoint = "/api/p/yt/pl?id=other"
        self.payloads[endpoint] = {"items": [{"id": "abcdefghi04", "title": "Fourth"}]}
        first = self.rpc("AudioLibrary.GetSongs")["result"]
        upstream = list(self.requests)
        with patch.object(tubehaus, "ThreadPoolExecutor", side_effect=AssertionError("no parallel I/O needed")):
            self.assertEqual(self.rpc("AudioLibrary.GetSongs")["result"], first)
            self.assertEqual(self.requests, upstream)
            _, data = self.catalog.cache[endpoint]
            self.catalog.cache[endpoint] = (tubehaus.time.monotonic() - 61, data)
            self.payloads[endpoint]["items"][0]["title"] = "Refreshed"
            refreshed = self.rpc("AudioLibrary.GetSongs")["result"]["songs"]
        self.assertEqual(self.requests[len(upstream):], [(endpoint, True)])
        self.assertEqual([row["title"] for row in refreshed if row["album"] == "Second"], ["Refreshed"])

    def test_cached_history_albums_and_quick_picks_reuse_tracks_and_need_no_workers(self):
        seed, album = "abcdefghi01", "MPREfixture"
        mix_path = f"/api/p/yt/music/mix?list=RDAMVM{seed}&v={seed}&hl=cs&region=CZ"
        album_path = f"/api/p/yt/music/album?id={album}&hl=cs&region=CZ"
        self.payloads["/api/p/yt/mstate"] = {
            "recent": [{"id": seed, "title": "History"}],
            "likes": [{"id": "abcdefghi04", "title": "Favorite"}],
            "opened": [{"id": album, "kind": "album", "title": "Album"}],
        }
        self.payloads[mix_path] = {"songs": [{"id": "abcdefghi05", "title": "Suggestion"}]}
        self.payloads[album_path] = {"tracks": [{"id": "abcdefghi06", "title": "Album track"}]}
        first = self.rpc("AudioLibrary.GetSongs")["result"]
        self.assertTrue({"Favorite", "Suggestion", "Album track"}.issubset(row["title"] for row in first["songs"]))
        upstream = list(self.requests)
        with (patch.object(tubehaus, "ThreadPoolExecutor", side_effect=AssertionError("no parallel I/O needed")),
              patch.object(self.catalog, "_normalize_entries", wraps=self.catalog._normalize_entries) as normalize):
            self.assertEqual(self.rpc("AudioLibrary.GetSongs")["result"], first)
            self.assertIn("artists", self.rpc("AudioLibrary.GetArtists")["result"])
            self.assertEqual(self.requests, upstream)
            self.assertFalse(any(call.args[0] in (self.payloads[mix_path]["songs"], self.payloads[album_path]["tracks"])
                                 for call in normalize.call_args_list))
            _, saved = self.catalog.search_cache[mix_path]
            self.catalog.search_cache[mix_path] = (tubehaus.time.monotonic() - 61, saved)
            self.payloads[mix_path]["songs"][0]["title"] = "Updated suggestion"
            refreshed = self.rpc("AudioLibrary.GetSongs")["result"]["songs"]
            self.assertIn("Updated suggestion", [row["title"] for row in refreshed])
        self.assertEqual(self.requests[len(upstream):], [(mix_path, True)])

    def test_cache_keeps_recently_used_entries_in_both_pools(self):
        for name in ("one", "two", "three"):
            self.payloads[f"/api/p/yt/pl?id={name}"] = {"items": [{"id": "abcdefghi01", "title": name}]}
            self.payloads[f"/api/v1/search?type=video&q={name}"] = [{"id": "abcdefghiv1", "title": name}]
        with patch.object(tubehaus, "CATALOG_CACHE_LIMIT", 2):
            for name in ("one", "two", "one", "three", "one", "two"):
                self.assertEqual(self.catalog.entries("music", "playlist", name)[0]["title"], name)
        self.assertEqual([path.rsplit("=", 1)[-1] for path, _ in self.requests], ["one", "two", "three", "two"])
        self.requests.clear()
        with patch.object(tubehaus, "SEARCH_CACHE_LIMIT", 2):
            for name in ("one", "two", "one", "three", "one", "two"):
                self.assertEqual(self.catalog.entries("video", "search", query=name)[0]["title"], name)
        self.assertEqual([path.rsplit("=", 1)[-1] for path, _ in self.requests], ["one", "two", "three", "two"])

    def test_song_details_use_refreshed_playlist_even_if_the_song_was_outside_the_new_page(self):
        path = "/api/p/yt/pl?id=my-music"
        now = [1000]
        with patch.object(tubehaus.time, "monotonic", side_effect=lambda: now[0]):
            first, middle, repeated = self.rpc("AudioLibrary.GetSongs")["result"]["songs"]
            self.payloads[path]["items"] = [
                {"id": "abcdefghi04", "title": "Předřazená"},
                {"id": "abcdefghi01", "title": "Přejmenovaná", "len": 320},
            ]
            self.payloads["/api/p/yt/lib"]["playlists"]["other"] = {
                "title": "Nedostupný playlist", "music": True, "updated": 42,
            }
            now[0] += 61
            page = self.rpc("AudioLibrary.GetSongs", filter={"albumid": first["albumid"]}, limits={"end": 1})["result"]
            self.assertEqual([song["title"] for song in page["songs"]], ["Předřazená"])
            detail = self.rpc("AudioLibrary.GetSongDetails", songid=first["songid"])["result"]["songdetails"]
            self.assertEqual((detail["title"], detail["track"], detail["duration"]), ("Přejmenovaná", 2, 320))
            for removed in (middle, repeated):
                self.assertIn("error", self.rpc("AudioLibrary.GetSongDetails", songid=removed["songid"]))
            self.assertEqual(self.rpc("Player.Open", item={"songid": first["songid"]})["result"], "OK")
            self.assertEqual(bridge.tv_cmds[-1]["position"], 1)
            self.assertNotIn("/api/p/yt/pl?id=other", [request[0] for request in self.requests])

    def test_known_song_plays_from_saved_playlist_when_album_catalog_is_unavailable(self):
        album, = self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]
        songs = self.rpc("AudioLibrary.GetSongs", filter={"albumid": album["albumid"]})["result"]["songs"]
        self.catalog.cache.pop("/api/p/yt/lib")
        before = len(self.requests)
        self.outage.set()
        song_id = songs[1]["songid"]
        self.assertEqual(self.rpc("AudioLibrary.GetSongDetails", songid=song_id)["result"]["songdetails"]["title"], "Druhá")
        self.assertEqual(self.rpc("Player.Open", item={"songid": song_id})["result"], "OK")
        command = bridge.tv_cmds[-1]
        self.assertEqual((command["kind"], command["position"], command["items"][1]["title"]),
                         ("music", 1, "Druhá"))
        self.assertEqual(len(self.requests), before)
        self.assertEqual(self.rpc("AudioLibrary.GetSongDetails", songid=999999999)["error"]["code"], -32100)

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

    def test_direct_tubehaus_selection_captures_all_blocks_and_duplicate_items(self):
        path = "tizen://dir/tube/music/playlist/my-music"
        with (patch.object(tubehaus, "MAX_QUEUE", 2),
              patch.object(bridge, "tube_queue_sessions", {})):
            files = self.rpc("Files.GetDirectory", directory=path, tizenCompact=True)["result"]["files"]
            self.assertEqual(self.rpc("Player.Open", item={"file": files[2]["file"]})["result"], "OK")
            opened = bridge.tv_cmds[-1]
            self.assertNotIn("_queueFiles", opened)
            self.assertEqual(opened["queueOrigin"], path)
            order = "\n".join(row["file"] for row in files).encode("utf-8")
            self.assertEqual(opened["queueOrder"], hashlib.sha256(order).hexdigest())
            self.assertEqual((opened["queueStart"], opened["position"], opened["queueSize"]), (2, 0, 3))
            self.assertEqual(opened["queueBlockSize"], 2)
            first = self.rpc("TubeHaus.GetQueueBlock", queueId=opened["queueId"], position=0)["result"]
            self.assertEqual(first["queueBlockSize"], opened["queueBlockSize"])
            self.assertEqual([row["title"] for row in first["items"]], ["Jedna", "Druhá"])
            self.assertNotEqual(opened["items"][0]["libraryId"], first["items"][0]["libraryId"])
            self.assertEqual(self.rpc("Player.Open", item={"path": path})["result"], "OK")
            folder = bridge.tv_cmds[-1]
            last = self.rpc("TubeHaus.GetQueueBlock", queueId=folder["queueId"], position=2)["result"]
            self.assertEqual(last["items"], opened["items"])
            invalid = self.rpc("TubeHaus.GetQueueBlock", queueId=folder["queueId"], position=3)["error"]
            self.assertNotIn("data", invalid)
            bridge.tube_queue_sessions.clear()
            expired = self.rpc("TubeHaus.GetQueueBlock", queueId=folder["queueId"], position=2)["error"]
            self.assertEqual(expired["code"], -32602)
            self.assertEqual(expired["data"], {"reason": "queue_expired"})
            for queue_id, position in (("expired", 2), (folder["queueId"], -1), (folder["queueId"], True)):
                malformed = self.rpc("TubeHaus.GetQueueBlock", queueId=queue_id, position=position)["error"]
                self.assertNotIn("data", malformed)
            self.assertEqual(self.requests, [("/api/p/yt/pl?id=my-music", True)])

    def test_compact_directory_keeps_playback_data_and_yatse_still_gets_art(self):
        params = {"directory": "tizen://dir/tube/music/playlist/my-music"}
        compact = self.rpc("Files.GetDirectory", tizenCompact=True, **params)["result"]
        original = self.rpc("Files.GetDirectory", **params)["result"]
        self.assertEqual(compact["limits"], original["limits"])
        self.assertEqual(len(compact["files"]), 3)
        keys = {"file", "filetype", "label", "artist", "duration"}
        for small, full in zip(compact["files"], original["files"]):
            self.assertEqual(small, {key: full[key] for key in keys})
            self.assertTrue(full["art"]["thumb"].startswith("image://"))
        self.assertLess(len(json.dumps(compact)), len(json.dumps(original)) * 0.65)
        self.assertEqual(self.rpc("Player.Open", item={"file": compact["files"][1]["file"]})["result"], "OK")
        self.assertEqual(bridge.tv_cmds[-1]["items"][1]["title"], "Druhá")

    def test_compact_directory_can_find_the_page_containing_a_previously_selected_duplicate(self):
        path = "tizen://dir/tube/music/playlist/my-music"
        files = self.rpc("Files.GetDirectory", tizenCompact=True, directory=path)["result"]["files"]
        focus = files[2]["file"]
        args = {"directory": path, "limits": {"start": 0, "end": 2}, "tizenFocus": focus}
        result = self.rpc("Files.GetDirectory", tizenCompact=True, **args)["result"]
        self.assertEqual(result["limits"], {"start": 2, "end": 3, "total": 3})
        self.assertEqual(result["files"], [files[2]])
        regular = self.rpc("Files.GetDirectory", **args)["result"]
        self.assertEqual(regular["limits"], {"start": 0, "end": 2, "total": 3})

    def test_tv_local_selection_ticket_is_returned_with_the_queue(self):
        file = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        self.assertEqual(self.rpc("Player.Open", item={"file": file}, tizenOpenTicket="1700000000000-1")["result"], "OK")
        self.assertEqual(bridge.tv_cmds[-1]["openTicket"], "1700000000000-1")
        count = len(bridge.tv_cmds)
        self.assertIn("error", self.rpc("Player.Open", item={"file": file}, tizenOpenTicket="invalid"))
        self.assertEqual(len(bridge.tv_cmds), count)
        self.assertEqual(self.rpc("Player.Open", item={"file": file})["result"], "OK")
        self.assertNotIn("openTicket", bridge.tv_cmds[-1])

    def test_video_queue_uses_yatse_order_across_sources_and_keeps_duplicates(self):
        clip = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        feed = tubehaus.path_for("video", "feed", None, "abcdefghiv2")
        items = [{"file": clip, "label": "Klip"}, {"file": feed, "label": "Odběr"}, {"file": clip, "label": "Klip"}]
        self.assertEqual(self.rpc("Playlist.Add", playlistid=1, item=items)["result"], "OK")
        queue = self.rpc("Playlist.GetItems", playlistid=1)["result"]["items"]
        self.assertEqual([item["type"] for item in queue], ["musicvideo"] * 3)
        self.assertEqual(self.rpc("Player.Open", item={"playlistid": 1, "position": 1})["result"], "OK")
        cmd = bridge.tv_cmds[-1]
        self.assertEqual(cmd["kind"], "video")
        self.assertEqual(cmd["position"], 1)
        self.assertEqual([item["title"] for item in cmd["items"]], ["Klip", "Odběr", "Klip"])

    def test_queue_resolves_distinct_sources_concurrently_and_preserves_order(self):
        clip = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        feed = tubehaus.path_for("video", "feed", None, "abcdefghiv2")
        self.rpc("Playlist.Add", playlistid=1, item=[{"file": clip}, {"file": feed}, {"file": clip}])
        started = {"playlist": threading.Event(), "feed": threading.Event()}
        release = threading.Event()
        original = self.catalog.entries
        calls = []
        def slow_entries(kind, source, *args, **kwargs):
            calls.append(source)
            started[source].set()
            if not release.wait(4):
                raise TimeoutError("fixture was not released")
            return original(kind, source, *args, **kwargs)
        with patch.object(self.catalog, "entries", side_effect=slow_entries), ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(self.rpc, "Player.Open", item={"playlistid": 1, "position": 1})
            try:
                both_started = started["playlist"].wait(1) and started["feed"].wait(1)
            finally:
                release.set()
            response = pending.result(timeout=4)
        self.assertTrue(both_started, "independent sources should load together")
        self.assertEqual(sorted(calls), ["feed", "playlist"])
        self.assertEqual(response["result"], "OK")
        cmd = bridge.tv_cmds[-1]
        self.assertEqual(cmd["position"], 1)
        self.assertEqual([row["title"] for row in cmd["items"]], ["Klip", "Odběr", "Klip"])

    def test_invalid_mixed_queue_is_rejected_before_fetching_any_source(self):
        clip = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        self.rpc("Playlist.Add", playlistid=1, item=[{"file": clip}, {"file": "tizen://play?title=Film"}])
        result = self.rpc("Player.Open", item={"playlistid": 1, "position": 0})
        self.assertEqual(result["error"]["code"], -32602)
        self.assertEqual(self.requests, [])
        self.assertEqual(bridge.tv_cmds, [])

    def test_queue_source_loading_is_bounded_and_stops_scheduling_after_failure(self):
        files = [tubehaus.path_for("video", "playlist", "list%d" % i, "abcdefghiv1") for i in range(8)]
        self.rpc("Playlist.Add", playlistid=1, item=[{"file": file} for file in files])
        release, four_started, failure_observed = threading.Event(), threading.Event(), threading.Event()
        calls, lock = [], threading.Lock()
        original_wait = tubehaus.wait
        def load(_kind, _source, pid, *_args, **_kwargs):
            with lock:
                calls.append(pid)
                if len(calls) == 4: four_started.set()
            if not four_started.wait(3): raise TimeoutError("fixture did not start four sources")
            if pid == "list0": raise tubehaus.Unavailable("fixture failure")
            if not release.wait(3): raise TimeoutError("fixture was not released")
            return [{"id": "abcdefghiv1", "occurrence": 0, "title": pid, "artist": "", "duration": 0, "thumb": ""}]
        def observe_wait(*args, **kwargs):
            done, pending = original_wait(*args, **kwargs)
            if any(f.exception() is not None for f in done): failure_observed.set()
            return done, pending
        with patch.object(self.catalog, "entries", side_effect=load), \
             patch.object(tubehaus, "wait", side_effect=observe_wait), ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(self.rpc, "Player.Open", item={"playlistid": 1})
            try:
                self.assertTrue(four_started.wait(2))
                self.assertTrue(failure_observed.wait(2))
                with lock: self.assertEqual(len(calls), 4)
            finally:
                release.set()
            self.assertEqual(pending.result(timeout=4)["error"]["code"], -32100)
        self.assertEqual(len(calls), 4)
        self.assertEqual(bridge.tv_cmds, [])

    def test_late_tube_selection_cannot_override_a_newer_choice_or_stop(self):
        old = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        new = tubehaus.path_for("video", "feed", None, "abcdefghiv2")
        original = self.catalog.entries
        for later in ("tube", "play", "stop"):
            with self.subTest(later=later):
                bridge.tv_cmds.clear()
                entered, release = threading.Event(), threading.Event()
                def slow_entries(kind, source, *args, **kwargs):
                    if source == "playlist":
                        entered.set()
                        if not release.wait(4): raise TimeoutError("fixture was not released")
                    return original(kind, source, *args, **kwargs)
                with patch.object(self.catalog, "entries", side_effect=slow_entries), ThreadPoolExecutor(max_workers=1) as pool:
                    pending = pool.submit(self.rpc, "Player.Open", item={"file": old})
                    try:
                        self.assertTrue(entered.wait(2))
                        if later == "tube":
                            response = self.rpc("Player.Open", item={"file": new})
                        elif later == "play":
                            response = self.rpc("Player.Open", item={"file": "tizen://play?title=Film"})
                        else:
                            response = self.rpc("Player.Stop", playerid=1)
                        self.assertEqual(response["result"], "OK")
                    finally:
                        release.set()
                    old_response = pending.result(timeout=4)
                self.assertIn("error", old_response)
                self.assertEqual(len(bridge.tv_cmds), 1)
                last = bridge.tv_cmds[0]
                if later == "tube": self.assertEqual(last["items"][0]["id"], "abcdefghiv2")
                elif later == "play": self.assertEqual((last["action"], last["title"]), ("search", "Film"))
                else: self.assertEqual((last["action"], last["code"]), ("key", 413))

    def test_volume_and_invalid_requests_do_not_cancel_a_pending_selection(self):
        old = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        entered, release = threading.Event(), threading.Event()
        original = self.catalog.entries
        def slow_entries(*args, **kwargs):
            entered.set()
            if not release.wait(4): raise TimeoutError("fixture was not released")
            return original(*args, **kwargs)
        with patch.object(self.catalog, "entries", side_effect=slow_entries), ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(self.rpc, "Player.Open", item={"file": old})
            try:
                self.assertTrue(entered.wait(2))
                self.assertIn("result", self.rpc("Application.SetVolume", volume=25))
                self.assertIn("error", self.rpc("Player.Open", item={}))
                self.assertIn("error", self.rpc("Player.Open", item={"unrelated": 1}))
                self.assertIn("error", self.rpc("Player.Open", item={"file": ""}))
                self.assertIn("error", self.rpc("Player.Open", item={"file": "tizen://play?title=Other"}, tizenOpenTicket="invalid"))
                self.assertIn("error", self.rpc("Player.Open", item={"file": "tizen://play?title=Other"},
                                                 tizenOpenTicket="1700000000000-1"))
            finally:
                release.set()
            self.assertEqual(pending.result(timeout=4)["result"], "OK")
        self.assertEqual([cmd["action"] for cmd in bridge.tv_cmds], ["volume", "tube_play"])

    def test_newer_pending_selection_supersedes_earlier_one_before_either_finishes(self):
        old = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        new = tubehaus.path_for("video", "feed", None, "abcdefghiv2")
        entered = {name: threading.Event() for name in ("playlist", "feed")}
        release = {name: threading.Event() for name in ("playlist", "feed")}
        original = self.catalog.entries
        def slow_entries(kind, source, *args, **kwargs):
            entered[source].set()
            if not release[source].wait(4): raise TimeoutError("fixture was not released")
            return original(kind, source, *args, **kwargs)
        with patch.object(self.catalog, "entries", side_effect=slow_entries), ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(self.rpc, "Player.Open", item={"file": old})
            second = None
            try:
                self.assertTrue(entered["playlist"].wait(2))
                second = pool.submit(self.rpc, "Player.Open", item={"file": new})
                self.assertTrue(entered["feed"].wait(2))
                release["playlist"].set()
                self.assertIn("error", first.result(timeout=2))
                self.assertEqual(bridge.tv_cmds, [])
            finally:
                for event in release.values(): event.set()
            self.assertEqual(second.result(timeout=2)["result"], "OK")
        self.assertEqual([cmd["items"][0]["id"] for cmd in bridge.tv_cmds], ["abcdefghiv2"])

    def test_slow_shared_link_cannot_override_newer_yatse_selection(self):
        with bridge.Server(("127.0.0.1", 0), bridge.Handler) as server:
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            base = f"http://127.0.0.1:{server.server_port}"
            try:
                for method in ("get", "post"):
                    with self.subTest(method=method):
                        bridge.tv_cmds.clear()
                        entered, release = threading.Event(), threading.Event()
                        def resolve(_uri):
                            entered.set()
                            if not release.wait(4): raise TimeoutError("fixture was not released")
                            return {"action": "search", "title": "Old"}
                        def share():
                            data = json.dumps({"action": "share", "uri": "old"}).encode() if method == "post" else None
                            with urllib.request.urlopen(base + ("/tv/cmd" if data else "/share?url=old"), data=data, timeout=4) as reply:
                                return json.load(reply)
                        with patch.object(bridge, "resolve_external_share", side_effect=resolve), ThreadPoolExecutor(max_workers=1) as pool:
                            pending = pool.submit(share)
                            try:
                                self.assertTrue(entered.wait(2))
                                self.assertEqual(self.rpc("Player.Open", item={"file": "tizen://play?title=New"})["result"], "OK")
                            finally:
                                release.set()
                            self.assertFalse(pending.result(timeout=2)["ok"])
                        self.assertEqual([(cmd["action"], cmd["title"]) for cmd in bridge.tv_cmds], [("search", "New")])
            finally:
                server.shutdown()
                runner.join(2)

    def test_reordered_queue_opens_exact_position_and_rejects_stale_selection(self):
        clip = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        feed = tubehaus.path_for("video", "feed", None, "abcdefghiv2")
        self.rpc("Playlist.Add", playlistid=1, item=[{"file": clip}, {"file": feed}])
        self.assertEqual(self.rpc("Playlist.Swap", playlistid=1, position1=0, position2=1)["result"], "OK")
        self.assertEqual(self.rpc("Player.Open", item={"playlistid": 1, "position": 0})["result"], "OK")
        self.assertEqual([item["title"] for item in bridge.tv_cmds[-1]["items"]], ["Odběr", "Klip"])
        self.assertEqual(self.rpc("Playlist.Remove", playlistid=1, position=1)["result"], "OK")
        for position in (1, -1, False, "0"):
            self.assertEqual(self.rpc("Player.Open", item={"playlistid": 1, "position": position})["error"]["code"], -32602)
        self.assertEqual(len(bridge.tv_cmds), 1)
        self.assertEqual(self.rpc("Playlist.Remove", playlistid=0, position=0)["error"]["code"], -32602)
        self.assertEqual(self.rpc("Playlist.GetItems", playlistid=1)["result"]["limits"]["total"], 1)

    def test_absolute_jump_crosses_queue_blocks_without_using_edited_order(self):
        clip = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        feed = tubehaus.path_for("video", "feed", None, "abcdefghiv2")
        with (patch.object(tubehaus, "MAX_QUEUE", 2),
              patch.object(bridge, "tube_queue_sessions", {}),
              patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_state", {"page": "tube", "playing": True})):
            self.rpc("Playlist.Add", playlistid=1, item=[{"file": clip}, {"file": feed}, {"file": clip}])
            self.assertEqual(self.rpc("Player.Open", item={"playlistid": 1, "position": 1})["result"], "OK")
            first = bridge.tv_cmds[-1]
            bridge.tv_state.update(queueId=first["queueId"], position=1)
            self.rpc("Playlist.Remove", playlistid=1, position=2)
            self.assertEqual(self.rpc("Player.GoTo", playerid=1, to=2)["result"], "OK")
            page = bridge.tv_cmds[-1]
            self.assertTrue(page["continuation"])
            self.assertEqual((page["queueId"], page["queueStart"], page["position"]),
                             (first["queueId"], 2, 0))
            self.assertEqual([item["title"] for item in page["items"]], ["Klip"])
            self.assertEqual(self.rpc("Player.GoTo", playerid=1, to=3)["error"]["code"], -32602)
            count = len(bridge.tv_cmds)
            local = self.rpc("TubeHaus.GetQueueBlock", queueId=first["queueId"], position=2)["result"]
            self.assertEqual(local["queueSize"], 3)
            self.assertEqual(local["items"], page["items"])
            self.assertEqual(len(bridge.tv_cmds), count)
            self.assertEqual(self.rpc("TubeHaus.GetQueueBlock", queueId="expired", position=2)["error"]["code"], -32602)

    def test_active_queue_names_survive_between_blocks_without_an_upstream_request(self):
        view = "tizen://dir/tube/music/playlist/my-music"
        with (patch.object(tubehaus, "MAX_QUEUE", 2),
              patch.object(bridge, "tube_queue_sessions", {}),
              patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_state", {"page": "tube", "playing": True, "mediaType": "audio",
                                               "tubeQueueSession": "queue-1-1"})):
            self.assertEqual(self.rpc("Player.Open", item={"path": view})["result"], "OK")
            opened = bridge.tv_cmds[-1]
            self.assertEqual([row["title"] for row in opened["items"]], ["Jedna", "Druhá"])
            self.assertNotIn("_queueRows", opened)
            bridge.tv_state.update(queueId=opened["queueId"], position=0,
                                   tubeQueueBlock={"start": 0, "size": 3,
                                                   "rows": (("abcdefghi01", "", "", 0, 0),)})
            self.outage.set()
            calls = self.requests[:]
            tiles = self.rpc("Playlist.GetItems", playlistid=0, limits={"start": 1})["result"]
            self.assertEqual(tiles["limits"], {"start": 1, "end": 3, "total": 3})
            self.assertEqual([row["title"] for row in tiles["items"]], ["Druhá", "Jedna"])
            self.assertEqual(tiles["items"][-1]["artist"], ["Interpret"])
            self.assertEqual(tiles["items"][-1]["duration"], 210)
            self.assertEqual(self.requests, calls)

    def test_resolved_blocks_of_a_mixed_queue_keep_their_titles_after_a_jump(self):
        clip = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        feed = tubehaus.path_for("video", "feed", None, "abcdefghiv2")
        with (patch.object(tubehaus, "MAX_QUEUE", 1),
              patch.object(bridge, "tube_queue_sessions", {}),
              patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_state", {"page": "tube", "playing": True, "mediaType": "video",
                                               "tubeQueueSession": "queue-2-1"})):
            self.rpc("Playlist.Add", playlistid=1, item=[{"file": clip}, {"file": feed, "label": "Saved channel"}, {"file": clip}])
            self.assertEqual(self.rpc("Player.Open", item={"playlistid": 1, "position": 0})["result"], "OK")
            opened = bridge.tv_cmds[-1]
            self.rpc("Playlist.Clear", playlistid=1)
            bridge.tv_state.update(queueId=opened["queueId"], position=0,
                                   tubeQueueBlock={"start": 0, "size": 3, "rows": (("abcdefghiv1", "Klip", "", 0, 0),)})
            first = self.rpc("Playlist.GetItems", playlistid=1)["result"]["items"]
            self.assertEqual(first[1]["title"], "Saved channel")
            self.assertEqual(self.rpc("TubeHaus.GetQueueBlock", queueId=opened["queueId"], position=1)["result"]["queueStart"], 1)
            self.assertEqual(self.rpc("TubeHaus.GetQueueBlock", queueId=opened["queueId"], position=2)["result"]["queueStart"], 2)
            bridge.tv_state.update(position=2, tubeQueueBlock={"start": 2, "size": 3, "rows": (("abcdefghiv1", "Klip", "", 0, 0),)})
            self.outage.set()
            calls = self.requests[:]
            tiles = self.rpc("Playlist.GetItems", playlistid=1)["result"]["items"]
            self.assertEqual([row["title"] for row in tiles], ["Klip", "Odběr", "Klip"])
            self.assertEqual([row["file"] for row in tiles], [clip, feed, clip])
            self.assertEqual(self.requests, calls)

    def test_yatse_jumps_keep_queue_identity_while_tv_loads(self):
        clip = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        feed = tubehaus.path_for("video", "feed", None, "abcdefghiv2")
        with (patch.object(tubehaus, "MAX_QUEUE", 2),
              patch.object(bridge, "tube_queue_sessions", {}),
              patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_state", {"page": "tube", "playing": False})):
            self.rpc("Playlist.Add", playlistid=1, item=[{"file": clip}, {"file": feed}, {"file": clip}])
            self.assertEqual(self.rpc("Player.Open", item={"playlistid": 1, "position": 0})["result"], "OK")
            queue_id = bridge.tv_cmds[-1]["queueId"]
            bridge.tv_state.update(queueId=queue_id, position=0)
            self.assertEqual(self.rpc("Player.GoTo", playerid=1, to=1)["result"], "OK")
            self.assertEqual(bridge.tv_cmds[-1]["queueId"], queue_id)
            self.assertEqual(bridge.tv_cmds[-1]["position"], 1)
            self.assertEqual(self.rpc("Player.GoTo", playerid=1, to=2)["result"], "OK")
            command = bridge.tv_cmds[-1]
            self.assertTrue(command["continuation"])
            self.assertEqual((command["queueId"], command["queueStart"], command["position"]), (queue_id, 2, 0))
            self.assertEqual(self.rpc("Player.GoTo", playerid=1, to=3)["error"]["code"], -32602)

    def test_capable_tv_receives_ordered_jumps_without_waiting_for_catalog(self):
        clip = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        feed = tubehaus.path_for("video", "feed", None, "abcdefghiv2")
        with (patch.object(tubehaus, "MAX_QUEUE", 2),
              patch.object(bridge, "tube_queue_sessions", {}),
              patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_state", {"page": "tube", "playing": False})):
            self.rpc("Playlist.Add", playlistid=1, item=[{"file": clip}, {"file": feed}, {"file": clip}])
            self.assertEqual(self.rpc("Player.Open", item={"playlistid": 1, "position": 0})["result"], "OK")
            queue_id = bridge.tv_cmds[-1]["queueId"]
            bridge.update_tv_state({"page": "tube", "playing": False, "queueId": queue_id,
                                    "position": 0, "tubeQueueJump": True})
            with patch.object(bridge, "resolve_tube_queue_block", side_effect=AssertionError("catalog was consulted")):
                self.assertEqual(self.rpc("Player.GoTo", playerid=1, to=2)["result"], "OK")
                self.assertEqual(self.rpc("Player.GoTo", playerid=1, to=1)["result"], "OK")
            commands = bridge.tv_cmds[-2:]
            self.assertEqual([(cmd["action"], cmd["queueId"], cmd["position"]) for cmd in commands],
                             [("tube_step", queue_id, 2), ("tube_step", queue_id, 1)])
            self.assertEqual(self.rpc("Player.GoTo", playerid=1, to=3)["error"]["code"], -32602)
            block = self.rpc("TubeHaus.GetQueueBlock", queueId=queue_id, position=2)["result"]
            self.assertEqual((block["queueId"], block["queueStart"], block["position"]), (queue_id, 2, 0))

    def test_queue_jump_capability_is_not_retained_for_an_older_tv(self):
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None):
            bridge.update_tv_state({"page": "tube", "tubeQueueJump": True})
            self.assertIs(bridge.tv_state_snapshot()["tubeQueueJump"], True)
            bridge.update_tv_state({"page": "tube"})
            self.assertIs(bridge.tv_state_snapshot()["tubeQueueJump"], False)
            bridge.update_tv_state({"page": "play", "tubeQueueJump": True})
            self.assertIs(bridge.tv_state_snapshot()["tubeQueueJump"], False)

    def test_unavailable_track_or_mixed_video_queue_does_not_start_wrong_items(self):
        clip = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        missing = tubehaus.path_for("video", "feed", None, "abcdefghiv0")
        self.rpc("Playlist.Add", playlistid=1, item=[{"file": clip}, {"file": missing}])
        response = self.rpc("Player.Open", item={"playlistid": 1, "position": 0})
        self.assertEqual(response["error"]["code"], -32602)
        self.assertEqual(bridge.tv_cmds, [])
        self.rpc("Playlist.Clear", playlistid=1)
        self.rpc("Playlist.Add", playlistid=1, item=[{"file": clip}, {"file": "tizen://play?title=Film"}])
        self.assertEqual(self.rpc("Player.Open", item={"playlistid": 1, "position": 0})["error"]["code"], -32602)
        self.assertEqual(bridge.tv_cmds, [])

    @unittest.skipUnless(shutil.which("node"), "Node is required for the Redirector HTTP contract test")
    def test_chrome_redirector_opens_media_on_tv_and_reports_it_to_yatse_over_http(self):
        script = Path(bridge.__file__).resolve().parents[1] / "TIZEN.ER/tests/redirector-wire-check.js"
        self.catalog.base = ""
        state = dict(tv_state=bridge.tv_state.copy(), tv_state_seen=None, tv_state_order={},
                     tv_last_report_session="", tv_poll_start={}, tv_report_trace=bridge.deque(maxlen=24),
                     tv_last_state_gap=None, pending_audio={}, pending_pause=None, pending_seek=None,
                     tv_cmd_seq=0, playback_intent=0, tv_local_intent="")
        with (patch.multiple(bridge, **state), bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            try:
                subprocess.run(["node", str(script), f"http://127.0.0.1:{server.server_port}"],
                               check=True, text=True, timeout=10)
                self.assertEqual(self.requests, [], "direct links do not query the server catalog")
            finally:
                server.shutdown()
                runner.join(2)

    def test_direct_chrome_share_queues_exact_media_without_querying_the_catalog(self):
        self.catalog.base = ""
        for kind in ("video", "music"):
            response = self.rpc("Player.Open", item={"file": f"tizen://share/tube/{kind}/abcdefghijk?start=90"})
            self.assertEqual(response["result"], "OK")
            queued = bridge.tv_cmds[-1]
            self.assertEqual((queued["action"], queued["kind"], queued["position"], queued["shareStart"]),
                             ("tube_play", kind, 0, 90))
            self.assertEqual(queued["items"], [{"id": "abcdefghijk", "title": "TubeHaus"}])
        before = len(bridge.tv_cmds)
        for suffix in ("?start=604800", "?start=-1", "?url=http://example.invalid", "/extra"):
            with self.subTest(suffix=suffix):
                invalid = self.rpc("Player.Open", item={"file": "tizen://share/tube/video/abcdefghijk" + suffix})
                self.assertEqual(invalid["error"]["code"], -32602)
        self.assertEqual(len(bridge.tv_cmds), before)
        self.assertEqual(self.requests, [])

    def test_no_upstream_redirects_and_bad_path_not_forwarded(self):
        with self.assertRaises(tubehaus.Unavailable):
            self.catalog.fetch("/redirect")
        self.assertEqual(self.requests, [("/redirect", True)])
        bad = self.rpc("Player.Open", item={"file": "tizen://tube/video/playlist/../play/abcdefghiv1"})
        self.assertEqual(bad["error"]["code"], -32602)
        self.assertEqual(len(self.requests), 1)

    def test_files_source_list_exposes_separate_tubehaus_music_and_video(self):
        prefix = "tizen://dir/tube/"
        for params in ({}, {"media": "video"}, {"media": "files"}):
            with self.subTest(params=params):
                sources = self.rpc("Files.GetSources", **params)["result"]["sources"]
                self.assertIn("tizen://dir/iptv", [row["file"] for row in sources])
                self.assertEqual([row["file"] for row in sources if row["file"].startswith(prefix)],
                                 [prefix + "video", prefix + "music"])
        sources = self.rpc("Files.GetSources", media="music")["result"]["sources"]
        self.assertEqual(sources, [{"file": prefix + "music", "label": "TUBEHAUS : Hudba"}])
        self.assertEqual(self.requests, [], "source discovery does not contact TubeHaus")

    def test_disabled_catalog_leaves_existing_video_sources(self):
        self.catalog.base = ""
        source = self.rpc("Files.GetSources", media="video")["result"]["sources"][-1]
        self.assertEqual(source["label"], "IPTV : TV Stanice")
        self.assertEqual(self.rpc("Files.GetSources", media="music")["result"]["sources"], [])
        path = "tizen://dir/tube/music"
        standard = self.rpc("Files.GetDirectory", directory=path)["result"]
        self.assertEqual(standard, {"files": [], "limits": {"start": 0, "end": 0, "total": 0}})
        compact = self.rpc("Files.GetDirectory", directory=path, tizenCompact=True)["result"]
        self.assertEqual(compact, dict(standard, tizenCatalog="disabled"))
        self.assertEqual(self.requests, [])

    def test_yatse_shuffle_reports_original_position_and_routes_kodi_toggle(self):
        args = {"page": "tube", "playing": True, "mediaType": "video", "playSession": "tube-test",
                "tubeCanShuffle": True, "tubeShuffled": True, "position": 12}
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None):
            bridge.update_tv_state(args)
            props = self.rpc("Player.GetProperties", playerid=1,
                             properties=["shuffled", "canshuffle", "position"])["result"]
            self.assertEqual(props, {"shuffled": True, "canshuffle": True, "position": 12})
            self.assertEqual(self.rpc("Player.SetShuffle", playerid=1, shuffle="toggle")["result"], "OK")
            cmd = bridge.tv_cmds[-1]
            self.assertEqual((cmd["action"], cmd["mode"], cmd["playSession"]),
                             ("tube_shuffle", "toggle", "tube-test"))
            self.assertIn("error", self.rpc("Player.SetShuffle", playerid=1, shuffle=1))
            bridge.update_tv_state(dict(args, tubeCanShuffle=False))
            self.assertIn("error", self.rpc("Player.SetShuffle", playerid=1, shuffle=True))

    def test_yatse_repeat_is_advertised_only_for_supported_tube_playback(self):
        args = {"page": "tube", "playing": True, "mediaType": "audio", "playSession": "tube-test",
                "tubeCanRepeat": True, "tubeRepeat": "all"}
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None):
            bridge.update_tv_state(args)
            props = self.rpc("Player.GetProperties", playerid=0, properties=["repeat", "canrepeat"])["result"]
            self.assertEqual(props, {"repeat": "all", "canrepeat": True})
            self.assertEqual(self.rpc("Player.SetRepeat", playerid=0, repeat="cycle")["result"], "OK")
            command = bridge.tv_cmds[-1]
            self.assertEqual((command["action"], command["mode"], command["playSession"]),
                             ("tube_repeat", "cycle", "tube-test"))
            self.assertIn("error", self.rpc("Player.SetRepeat", playerid=1, repeat="one"))
            bridge.update_tv_state(dict(args, tubeCanRepeat=False))
            self.assertIn("error", self.rpc("Player.SetRepeat", playerid=0, repeat="one"))
            bridge.update_tv_state(dict(args, page="iptv", mediaType="video"))
            self.assertEqual(self.rpc("Player.GetProperties", playerid=1, properties=["canrepeat"])["result"],
                             {"canrepeat": False})

    def test_yatse_queue_modes_remain_available_between_tracks(self):
        state = {"page": "tube", "playing": True, "mediaType": "audio",
                 "playSession": "tube-test", "tubeQueueSession": "queue-100-1",
                 "tubeCanRepeat": True, "tubeCanShuffle": True}
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None):
            bridge.update_tv_state(state)
            self.assertEqual(self.rpc("Player.SetRepeat", playerid=0, repeat="one")["result"], "OK")
            bridge.update_tv_state(dict(state, playing=False, playSession=""))
            self.assertEqual(self.rpc("Player.SetShuffle", playerid=0, shuffle=True)["result"], "OK")
            for cmd, action in zip(list(bridge.tv_cmds)[-2:], ("tube_repeat", "tube_shuffle")):
                self.assertEqual(cmd["action"], action)
                self.assertEqual(cmd["queueSession"], "queue-100-1")
                self.assertNotIn("playSession", cmd)
            with patch.object(bridge, "tv_state_seen", 0), patch.object(bridge.time, "monotonic", return_value=30):
                self.assertIn("error", self.rpc("Player.SetRepeat", playerid=0, repeat="one"))
            bridge.update_tv_state(dict(state, playing=False, tubeQueueSession="bad-token"))
            self.assertIn("error", self.rpc("Player.SetShuffle", playerid=0, shuffle=True))

    def test_yatse_keeps_a_loading_queue_active_without_showing_previous_media(self):
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None):
            for player_id, media_type in ((0, "audio"), (1, "video")):
                with self.subTest(media_type=media_type):
                    state = {"page": "tube", "playing": False, "mediaType": media_type, "position": 501,
                             "tubeQueueSession": "queue-100-1", "tubeCanRepeat": True,
                             "time": 45, "duration": 180}
                    bridge.update_tv_state(state)
                    self.assertEqual(self.rpc("Player.GetActivePlayers")["result"],
                                     [{"playerid": player_id, "playertype": "internal", "type": media_type}])
                    properties = self.rpc("Player.GetProperties", playerid=player_id)["result"]
                    self.assertEqual([properties[k] for k in ("canrepeat", "canseek", "speed", "position", "time", "totaltime")],
                                     [True, False, 0, 501, bridge.kodi_time_obj(0), bridge.kodi_time_obj(0)])
                    flags = ["Player.HasMedia", "Player.HasAudio", "Player.HasVideo", "Player.Playing", "Player.Paused"]
                    self.assertEqual(self.rpc("XBMC.GetInfoBooleans", booleans=flags)["result"],
                                     dict(zip(flags, [True, player_id == 0, player_id == 1, False, False])))
                    self.assertEqual(self.rpc("Player.GetItem", playerid=player_id)["result"]["item"]["type"], "unknown")
                    with patch.object(bridge, "tv_state_seen", 1), patch.object(bridge.time, "monotonic", return_value=30):
                        self.assertEqual(self.rpc("Player.GetActivePlayers")["result"], [])
                    bridge.update_tv_state(dict(state, tubeQueueSession=""))
                    self.assertEqual(self.rpc("Player.GetActivePlayers")["result"], [])
                    bridge.update_tv_state(dict(state, page="iptv"))
                    self.assertEqual(self.rpc("Player.GetActivePlayers")["result"], [])

    def test_search_is_separate_for_music_and_video_and_results_are_playable(self):
        for kind, expected in (("music", "Píseň A&B"), ("video", "Klip A&B")):
            result = self.rpc("Files.GetDirectory", directory=f"tizen://dir/tube/{kind}/search?q=A%26B")
            file, = result["result"]["files"]
            self.assertEqual(file["title"], expected)
            self.rpc("Player.Open", item={"file": file["file"]})
            cmd = bridge.tv_cmds[-1]
            self.assertEqual((cmd["kind"], cmd["items"][0]["title"]), (kind, expected))
        self.assertEqual(len(self.requests), 2)
        for page, action, field in (("tube", "tube_search", "query"), ("play", "search", "title")):
            with patch.object(bridge, "tv_state", {"page": page}):
                self.rpc("Input.SendText", text="A&B")
                cmd = bridge.tv_cmds[-1]
                self.assertEqual((cmd["action"], cmd[field], cmd["inputText"]), (action, "A&B", True))

    def test_many_albums_keep_only_four_outstanding_requests_and_preserve_order(self):
        albums = [{"id": "fixture%d" % i} for i in range(80)]
        release, waiting = threading.Event(), threading.Event()
        submitted = []
        original_wait = tubehaus.wait

        class TrackingExecutor(ThreadPoolExecutor):
            def submit(self, fn, *args, **kwargs):
                future = super().submit(fn, *args, **kwargs)
                submitted.append(future)
                return future

        def read_album(album, **kwargs):
            if not release.wait(3):
                raise TimeoutError('fixture did not release')
            return [album['id']]

        def observe_wait(*args, **kwargs):
            waiting.set()
            return original_wait(*args, **kwargs)

        with ThreadPoolExecutor(max_workers=1) as runner:
            with patch.object(self.catalog, 'album_tracks', side_effect=read_album), \
                 patch.object(tubehaus, 'ThreadPoolExecutor', TrackingExecutor), \
                 patch.object(tubehaus, 'wait', side_effect=observe_wait):
                pending = runner.submit(self.catalog.collections, albums)
                try:
                    self.assertTrue(waiting.wait(2))
                    self.assertEqual(len(submitted), 4)
                finally:
                    release.set()
                result = pending.result(timeout=5)
        self.assertEqual(result, [(album, [album['id']]) for album in albums])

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

    def test_outage_reuses_cached_lists_backs_off_and_recovers(self):
        now = [1000]
        with patch.object(tubehaus, "time", SimpleNamespace(monotonic=lambda: now[0])):
            self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["result"]["albums"][0]["title"], "Hudba")
            now[0] += 61
            self.outage.set()
            self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["result"]["albums"][0]["title"], "Hudba")
            unavailable = self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video/feed")
            self.assertEqual(unavailable["error"]["code"], -32100)
            self.assertEqual(len(self.requests), 3)
            self.outage.clear()
            now[0] += 16
            recovered = self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video/feed")
            self.assertEqual(recovered["result"]["files"][0]["title"], "Odběr")

    def test_core_app_remains_reachable_over_http_during_tubehaus_outage(self):
        self.outage.set()
        channels = [{"num": 1, "name": "Stanice", "key": "first", "logo": "", "epg": "first"}]
        with (patch.object(bridge, "load_lan_channels", return_value=channels),
              patch.object(bridge, "load_lan_epg", return_value={}),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            base = f"http://127.0.0.1:{server.server_port}"

            def request(path, data=None):
                body = json.dumps(data).encode() if data is not None else None
                with urllib.request.urlopen(base + path, data=body, timeout=2) as response:
                    return json.load(response)

            def rpc(method, **params):
                return request("/jsonrpc", {"jsonrpc": "2.0", "id": 1, "method": method, "params": params})

            try:
                self.assertEqual(rpc("AudioLibrary.GetAlbums")["error"]["code"], -32100)
                self.assertEqual(rpc("PVR.GetChannels")["result"]["channels"][0]["label"], "Stanice")
                self.assertEqual(rpc("JSONRPC.Ping")["result"], "pong")
                self.assertEqual(request("/health")["tubehausMusic"], {"state": "unavailable", "reason": "upstream_http"})
                seq = bridge.tv_cmd_seq
                rpc("Player.Open", item={"channelid": 1})
                rpc("Player.Open", item={"file": "tizen://play?title=Test"})
                poll = request(f"/tv/poll?since={seq}")
                self.assertEqual([cmd["action"] for cmd in poll["cmds"]], ["tune", "search"])
                self.assertEqual(len(self.requests), 1)
            finally:
                server.shutdown()
                runner.join(2)

    def test_tubehaus_saturation_does_not_use_core_rpc_slots(self):
        limit = threading.BoundedSemaphore(1)
        with limit, patch.object(bridge, "tube_rpc_slots", limit):
            self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["error"]["message"], "TubeHaus catalog busy")
            self.assertEqual(self.rpc("Player.Open", item={"file": "tizen://play?title=Test"})["result"], "OK")
            self.assertEqual(self.rpc("JSONRPC.Ping")["result"], "pong")
        self.assertFalse(self.requests)

    def test_slow_catalog_body_uses_recent_cache_and_releases_request_slot(self):
        now = [1000.0]
        cached = {"items": [{"id": "cached"}]}
        self.catalog.cache['/slow-body'] = (900.0, cached)

        class SlowResponse:
            def __init__(self): self.reads, self.closed = 0, False
            def __enter__(self): return self
            def __exit__(self, *args): self.closed = True
            def read(self, size): now[0] += 12; return b'{}'
            def read1(self, size): self.reads += 1; now[0] += 4; return b' '

        response = SlowResponse()
        with (patch.object(tubehaus, 'time', SimpleNamespace(monotonic=lambda: now[0])),
              patch.object(self.catalog.opener, 'open', return_value=response)):
            self.assertEqual(self.catalog.fetch('/slow-body'), cached)
        self.assertGreater(response.reads, 0)
        self.assertLessEqual(response.reads, 4)
        self.assertTrue(response.closed)
        self.assertEqual(self.catalog.inflight, {})
        self.assertTrue(self.catalog.requests.acquire(blocking=False))
        self.catalog.requests.release()

    def test_expired_cache_is_not_returned_after_a_slow_body(self):
        now = [699.0]
        self.catalog.cache['/slow-expired'] = (100.0, {"items": []})

        class SlowResponse:
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, size): now[0] += 12; return b'{}'
            def read1(self, size): now[0] += 4; return b' '

        with (patch.object(tubehaus, 'time', SimpleNamespace(monotonic=lambda: now[0])),
              patch.object(self.catalog.opener, 'open', return_value=SlowResponse())):
            with self.assertRaises(tubehaus.Unavailable):
                self.catalog.fetch('/slow-expired')

    def test_catalog_slot_saturation_uses_cached_data_without_starting_a_request(self):
        now = [1000.0]
        cached = {"items": [{"id": "cached"}]}
        self.catalog.cache['/busy-slot'] = (900.0, cached)

        class BusySlots:
            def __init__(self): self.timeout = None
            def acquire(self, timeout=None): self.timeout = timeout; return False
            def __enter__(self): return self
            def __exit__(self, *args): pass

        slots = BusySlots()
        with (patch.object(tubehaus, 'time', SimpleNamespace(monotonic=lambda: now[0])),
              patch.object(self.catalog, 'requests', slots),
              patch.object(self.catalog.opener, 'open', side_effect=AssertionError('network should not start'))):
            self.assertEqual(self.catalog.fetch('/busy-slot'), cached)
        self.assertGreater(slots.timeout, 0)
        self.assertLessEqual(slots.timeout, 5)

    def test_catalog_response_keeps_existing_four_megabyte_limit(self):
        with patch.object(tubehaus, 'time', SimpleNamespace(monotonic=lambda: 1000.0)):
            data = b'x' * 4_000_000
            self.assertEqual(tubehaus.Catalog._read_response(io.BytesIO(data)), data)
            with self.assertRaises(ValueError):
                tubehaus.Catalog._read_response(io.BytesIO(data + b'x'))

    def test_cached_albums_and_folders_remain_readable_when_catalog_is_busy(self):
        albums = self.rpc("AudioLibrary.GetAlbums")["result"]
        album_id = albums["albums"][0]["albumid"]
        music = self.rpc("Files.GetDirectory", directory="tizen://dir/tube/music")["result"]
        video = self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video")["result"]
        clip = self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video/playlist/clip-set")["result"]
        search_params = {"directory": "tizen://dir/tube/music/search?q=A%26B", "tizenCompact": True,
                         "limits": {"start": 0, "end": 1}}
        search = self.rpc("Files.GetDirectory", **search_params)["result"]
        with self.catalog.lock:
            for key, (_, data) in list(self.catalog.cache.items()):
                self.catalog.cache[key] = (tubehaus.time.monotonic() - 61, data)
        limit = threading.BoundedSemaphore(1)
        with limit, patch.object(bridge, "tube_rpc_slots", limit), \
                patch.object(self.catalog, "_request", side_effect=AssertionError("unexpected network request")):
            self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["result"], albums)
            self.assertEqual(self.rpc("AudioLibrary.GetRecentlyAddedAlbums")["result"], albums)
            self.assertEqual(self.rpc("AudioLibrary.GetAlbumDetails", albumid=album_id)["result"]["albumdetails"],
                             albums["albums"][0])
            self.assertEqual(self.rpc("AudioLibrary.GetGenres")["result"]["genres"][0]["label"], "TubeHaus")
            self.assertEqual(self.rpc("Files.GetDirectory", directory="tizen://dir/tube/music")["result"], music)
            self.assertEqual(self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video")["result"], video)
            self.assertEqual(self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video/playlist/clip-set")["result"], clip)
            self.assertEqual(self.rpc("Files.GetDirectory", **search_params)["result"], search)
            self.assertEqual(self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video/search?q=A%26B")["error"]["message"],
                             "TubeHaus catalog busy")
            self.assertEqual(self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video/feed")["error"]["message"],
                             "TubeHaus catalog busy")
            self.assertEqual(self.rpc("Files.GetDirectory", directory="tizen://dir/tube/music")["result"], music)
            with self.catalog.lock:
                _, data = self.catalog.cache["/api/p/yt/lib"]
                self.catalog.cache["/api/p/yt/lib"] = (tubehaus.time.monotonic() - 601, data)
            self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["error"]["message"], "TubeHaus catalog busy")

    def test_busy_tubehaus_serves_cached_albums_and_iptv_over_http(self):
        albums = self.rpc("AudioLibrary.GetAlbums")["result"]
        songs = self.rpc("AudioLibrary.GetSongs")["result"]
        artists = self.rpc("AudioLibrary.GetArtists")["result"]
        active, active_lock = [], threading.Lock()
        all_started, release = threading.Event(), threading.Event()

        def slow_open(request, timeout):
            with active_lock:
                active.append(request.full_url)
                if len(active) == 3:
                    all_started.set()
            if not release.wait(4):
                raise OSError("fixture timeout")
            raise OSError("fixture unavailable")

        channels = [{"num": 1, "name": "Stanice", "key": "first", "logo": "", "epg": "first"}]
        with (patch.object(self.catalog.opener, "open", side_effect=slow_open),
              patch.object(bridge, "tube_rpc_slots", threading.BoundedSemaphore(3)),
              patch.object(bridge, "load_lan_channels", return_value=channels),
              patch.object(bridge, "load_lan_epg", return_value={}),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            base = f"http://127.0.0.1:{server.server_port}"

            def rpc(method, **params):
                body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
                with urllib.request.urlopen(base + "/jsonrpc", data=body, timeout=3) as response:
                    return json.load(response)

            try:
                with ThreadPoolExecutor(max_workers=3) as pool:
                    pending = [pool.submit(rpc, "Files.GetDirectory",
                               directory=f"tizen://dir/tube/video/search?q=slow{i}") for i in range(3)]
                    try:
                        self.assertTrue(all_started.wait(2))
                        self.assertEqual(rpc("AudioLibrary.GetAlbums")["result"], albums)
                        self.assertEqual(rpc("AudioLibrary.GetSongs")["result"], songs)
                        self.assertEqual(rpc("AudioLibrary.GetArtists")["result"], artists)
                        self.assertEqual(rpc("PVR.GetChannels")["result"]["channels"][0]["label"], "Stanice")
                        self.assertEqual(rpc("JSONRPC.Ping")["result"], "pong")
                        self.assertEqual(len(active), 3)
                    finally:
                        release.set()
                    self.assertTrue(all(result.result(timeout=2).get("error") for result in pending))
            finally:
                release.set()
                server.shutdown()
                runner.join(2)

    def test_busy_catalog_serves_complete_cached_music_library_without_network(self):
        songs = self.rpc("AudioLibrary.GetSongs", sort={"method": "title"})["result"]
        recent = self.rpc("AudioLibrary.GetRecentlyAddedSongs", limits={"start": 1, "end": 2})["result"]
        artists = self.rpc("AudioLibrary.GetArtists")["result"]
        artist = artists["artists"][0]
        detail = self.rpc("AudioLibrary.GetArtistDetails", artistid=artist["artistid"])["result"]
        song = songs["songs"][0]
        for key, (_, data) in list(self.catalog.cache.items()):
            self.catalog.cache[key] = (tubehaus.time.monotonic() - 61, data)
        limit = threading.BoundedSemaphore(1)
        with limit, patch.object(bridge, "tube_rpc_slots", limit), \
             patch.object(self.catalog, "_request", side_effect=AssertionError("unexpected network request")):
            self.assertEqual(self.rpc("AudioLibrary.GetSongDetails", songid=song["songid"])["result"]["songdetails"], song)
            self.assertEqual(self.rpc("AudioLibrary.GetSongs", sort={"method": "title"})["result"], songs)
            self.assertEqual(self.rpc("AudioLibrary.GetRecentlyAddedSongs", limits={"start": 1, "end": 2})["result"], recent)
            self.assertEqual(self.rpc("AudioLibrary.GetArtists")["result"], artists)
            self.assertEqual(self.rpc("AudioLibrary.GetArtistDetails", artistid=artist["artistid"])["result"], detail)
            self.assertEqual(self.rpc("AudioLibrary.GetSongDetails", songid=999999999)["error"]["message"], "TubeHaus catalog busy")
            self.assertEqual(self.rpc("AudioLibrary.GetArtistDetails", artistid=999999999)["error"]["message"], "TubeHaus catalog busy")

    def test_busy_music_library_rejects_incomplete_cache_without_affecting_iptv(self):
        self.payloads["/api/p/yt/lib"]["playlists"]["other-music"] = {"title": "Other", "music": True}
        self.payloads["/api/p/yt/pl?id=other-music"] = {"items": [{"id": "abcdefghi04", "title": "Other"}]}
        albums = self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]
        self.rpc("AudioLibrary.GetSongs")
        first = next(album for album in albums if album["title"] == "Hudba")
        expected = self.rpc("AudioLibrary.GetSongs", filter={"albumid": first["albumid"]})["result"]
        self.catalog.cache.pop("/api/p/yt/pl?id=other-music")
        channels = [{"num": 1, "name": "Stanice", "key": "first", "logo": "", "epg": "first"}]
        limit = threading.BoundedSemaphore(1)
        with limit, patch.object(bridge, "tube_rpc_slots", limit), \
             patch.object(self.catalog, "_request", side_effect=AssertionError("unexpected network request")), \
             patch.object(bridge, "load_lan_channels", return_value=channels):
            self.assertEqual(self.rpc("AudioLibrary.GetSongs")["error"]["message"], "TubeHaus catalog busy")
            self.assertEqual(self.rpc("AudioLibrary.GetArtists")["error"]["message"], "TubeHaus catalog busy")
            self.assertEqual(self.rpc("AudioLibrary.GetSongs", filter={"albumid": first["albumid"]})["result"], expected)
            self.assertEqual(self.rpc("PVR.GetChannels")["result"]["channels"][0]["label"], "Stanice")
            self.assertEqual(self.rpc("Player.Open", item={"file": "tizen://play?title=Film"})["result"], "OK")

    def test_cached_fallback_has_its_own_bounded_capacity(self):
        albums = self.rpc("AudioLibrary.GetAlbums")["result"]
        upstream, cached = threading.BoundedSemaphore(1), threading.BoundedSemaphore(1)
        with upstream, patch.object(bridge, "tube_rpc_slots", upstream), \
                patch.object(bridge, "tube_cached_rpc_slots", cached):
            with cached:
                self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["error"]["message"], "TubeHaus catalog busy")
                self.assertEqual(self.rpc("JSONRPC.Ping")["result"], "pong")
            self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["result"], albums)

    def test_cached_direct_music_and_video_selections_play_while_catalog_is_busy(self):
        album, = self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]
        songs = self.rpc("AudioLibrary.GetSongs", filter={"albumid": album["albumid"]})["result"]["songs"]
        clip_file = self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video/playlist/clip-set")["result"]["files"][0]["file"]
        with self.catalog.lock:
            for key, (_, data) in self.catalog.cache.items():
                self.catalog.cache[key] = (tubehaus.time.monotonic() - 61, data)
        count = len(self.requests)
        limit = threading.BoundedSemaphore(1)
        with limit, patch.object(bridge, "tube_rpc_slots", limit), \
                patch.object(tubehaus, "MAX_QUEUE", 2), patch.object(bridge, "tube_queue_sessions", {}), \
                patch.object(self.catalog, "_request", side_effect=AssertionError("unexpected network request")):
            self.assertEqual(self.rpc("Player.Open", item={"file": songs[2]["file"]},
                                      tizenOpenTicket="1700000000000-1")["result"], "OK")
            music = bridge.tv_cmds[-1]
            self.assertEqual((music["kind"], music["queueStart"], music["position"], music["queueSize"]), ("music", 2, 0, 3))
            self.assertEqual(music["openTicket"], "1700000000000-1")
            block = self.rpc("TubeHaus.GetQueueBlock", queueId=music["queueId"], position=0)["result"]
            self.assertEqual([row["title"] for row in block["items"]], ["Jedna", "Druhá"])
            self.assertNotEqual(music["items"][0]["libraryId"], block["items"][0]["libraryId"])
            self.assertEqual(self.rpc("Player.Open", item={"songid": songs[1]["songid"]})["result"], "OK")
            self.assertEqual((bridge.tv_cmds[-1]["kind"], bridge.tv_cmds[-1]["position"]), ("music", 1))
            self.assertEqual(self.rpc("Player.Open", item={"path": "tizen://dir/tube/music/playlist/my-music"})["result"], "OK")
            self.assertEqual(bridge.tv_cmds[-1]["position"], 0)
            self.assertEqual(self.rpc("Player.Open", item={"file": clip_file})["result"], "OK")
            self.assertEqual((bridge.tv_cmds[-1]["kind"], bridge.tv_cmds[-1]["items"][0]["title"]), ("video", "Klip"))
            self.assertEqual(bridge.resolve_external_share(clip_file)["kind"], "video")
            before = len(bridge.tv_cmds)
            self.assertEqual(self.rpc("Player.Open", item={"file": clip_file}, tizenOpenTicket="invalid")["error"]["code"], -32602)
            self.assertEqual(len(bridge.tv_cmds), before)
            with self.catalog.lock:
                _, rows = self.catalog.cache["/api/p/yt/pl?id=my-music"]
                self.catalog.cache["/api/p/yt/pl?id=my-music"] = (tubehaus.time.monotonic() - 601, rows)
            self.assertEqual(self.rpc("Player.Open", item={"songid": songs[1]["songid"]})["error"]["message"], "TubeHaus catalog busy")
            self.assertEqual(len(bridge.tv_cmds), before)
        self.assertEqual(len(self.requests), count)

    def test_cached_video_queue_and_legacy_block_jump_are_atomic_when_busy(self):
        clip = tubehaus.path_for("video", "playlist", "clip-set", "abcdefghiv1")
        feed = tubehaus.path_for("video", "feed", None, "abcdefghiv2")
        self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video/playlist/clip-set")
        self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video/feed")
        self.rpc("Playlist.Add", playlistid=1, item=[{"file": clip}, {"file": feed}, {"file": clip}])
        count = len(self.requests)
        limit = threading.BoundedSemaphore(1)
        with limit, patch.object(bridge, "tube_rpc_slots", limit), patch.object(tubehaus, "MAX_QUEUE", 2), \
                patch.object(bridge, "tube_queue_sessions", {}), patch.object(bridge, "tv_state_seen", None), \
                patch.object(bridge, "tv_state", {"page": "tube", "playing": True}), \
                patch.object(self.catalog, "_request", side_effect=AssertionError("unexpected network request")):
            self.assertEqual(self.rpc("Player.Open", item={"playlistid": 1, "position": 1})["result"], "OK")
            initial = bridge.tv_cmds[-1]
            self.assertEqual([row["title"] for row in initial["items"]], ["Klip", "Odběr"])
            bridge.tv_state.update(queueId=initial["queueId"], position=1)
            self.assertEqual(self.rpc("Player.GoTo", playerid=1, to=2)["result"], "OK")
            self.assertEqual([row["title"] for row in bridge.tv_cmds[-1]["items"]], ["Klip"])
            before = len(bridge.tv_cmds)
            with self.catalog.lock:
                self.catalog.cache.pop("/api/p/yt/feed")
            self.assertEqual(self.rpc("Player.Open", item={"playlistid": 1, "position": 0})["error"]["message"], "TubeHaus catalog busy")
            self.assertEqual(len(bridge.tv_cmds), before)
            self.assertEqual(self.rpc("Playlist.GetItems", playlistid=1)["result"]["limits"]["total"], 3)
        self.assertEqual(len(self.requests), count)

    def test_cached_audio_playlist_add_is_atomic_when_catalog_is_busy(self):
        album, = self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]
        songs = self.rpc("AudioLibrary.GetSongs", filter={"albumid": album["albumid"]})["result"]["songs"]
        count = len(self.requests)
        limit = threading.BoundedSemaphore(1)
        with limit, patch.object(bridge, "tube_rpc_slots", limit), \
                patch.object(self.catalog, "_request", side_effect=AssertionError("unexpected network request")):
            self.assertEqual(self.rpc("Playlist.Add", playlistid=0, item={"albumid": album["albumid"]})["result"], "OK")
            self.assertEqual(self.rpc("Playlist.Insert", playlistid=0, position=1,
                                      item={"songid": songs[2]["songid"]})["result"], "OK")
            self.assertEqual(self.rpc("Player.Open", item={"playlistid": 0, "position": 1})["result"], "OK")
            self.assertEqual([row["title"] for row in bridge.tv_cmds[-1]["items"]], ["Jedna", "Jedna", "Druhá", "Jedna"])
            with self.catalog.lock:
                self.catalog.cache.pop("/api/p/yt/pl?id=my-music")
            before = self.rpc("Playlist.GetItems", playlistid=0)["result"]
            self.assertEqual(self.rpc("Playlist.Add", playlistid=0,
                                      item=[{"songid": songs[0]["songid"]}, {"albumid": album["albumid"]}])["error"]["message"],
                             "TubeHaus catalog busy")
            self.assertEqual(self.rpc("Playlist.GetItems", playlistid=0)["result"], before)
        self.assertEqual(len(self.requests), count)

    def test_busy_cache_fallback_does_not_resolve_non_tube_items(self):
        limit = threading.BoundedSemaphore(1)
        with limit, patch.object(bridge, "tube_rpc_slots", limit), \
                patch.object(bridge, "resolve_share_uri", side_effect=AssertionError("unexpected external resolution")), \
                patch.object(bridge, "build_kodi_library_items", side_effect=AssertionError("unexpected library lookup")):
            mixed = {"file": "tizen://play?title=Film", "songid": 1}
            self.assertEqual(self.rpc("Player.Open", item=mixed)["error"]["message"], "TubeHaus catalog busy")
            self.assertEqual(self.rpc("Playlist.Add", playlistid=0, item={"movieid": 1})["error"]["message"],
                             "TubeHaus catalog busy")
            self.assertEqual(bridge.tv_cmds, [])
            self.assertEqual(self.rpc("Playlist.GetItems", playlistid=0)["result"]["limits"]["total"], 0)

    def test_cached_song_details_remain_available_when_catalog_slots_are_full(self):
        album, = self.rpc("AudioLibrary.GetAlbums")["result"]["albums"]
        song = self.rpc("AudioLibrary.GetSongs", filter={"albumid": album["albumid"]})["result"]["songs"][1]
        song_id = song["songid"]
        request_count = len(self.requests)
        limit = threading.BoundedSemaphore(1)
        with limit, patch.object(bridge, "tube_rpc_slots", limit):
            self.assertEqual(self.rpc("AudioLibrary.GetSongDetails", songid=song_id)["result"]["songdetails"], song)
            self.assertEqual(self.rpc("AudioLibrary.GetSongDetails", songid=song_id + 1)["error"]["message"], "TubeHaus catalog busy")
            self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["result"]["albums"][0]["albumid"], album["albumid"])
            self.assertEqual(self.rpc("JSONRPC.Ping")["result"], "pong")
            with self.catalog.lock:
                _, cached = self.catalog.songs[song_id]
                self.catalog.songs[song_id] = (tubehaus.time.monotonic() - 601, cached)
            self.assertEqual(self.rpc("AudioLibrary.GetSongDetails", songid=song_id)["error"]["message"], "TubeHaus catalog busy")
        self.assertEqual(len(self.requests), request_count)

    def test_malformed_playlist_index_reuses_last_valid_albums_and_recovers(self):
        path = "/api/p/yt/lib"
        now = [1000]
        with patch.object(tubehaus, "time", SimpleNamespace(monotonic=lambda: now[0])):
            first = self.rpc("AudioLibrary.GetAlbums")["result"]
            now[0] += 61
            self.payloads[path] = {"playlists": "invalid"}
            self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["result"], first)
            now[0] += 600
            self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["error"]["code"], -32100)
            self.assertEqual(self.catalog.music_health(), {"state": "unavailable", "reason": "response"})
            now[0] += tubehaus.RETRY_DELAY + 1
            self.payloads[path] = {"playlists": {}}
            self.payloads["/api/p/yt/mstate"] = {"recent": [], "likes": None}
            self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["result"]["albums"], [])
            self.assertEqual(self.catalog.music_health(), {"state": "empty", "albums": 0})

    def test_malformed_playlist_tracks_and_music_state_are_not_empty_results(self):
        path = "/api/p/yt/pl?id=my-music"
        self.payloads[path] = {"items": {}}
        self.assertEqual(self.rpc("AudioLibrary.GetSongs")["error"]["code"], -32100)
        self.assertNotIn(path, self.catalog.cache)
        del self.payloads["/api/p/yt/lib"]["playlists"]["my-music"]
        with self.catalog.lock:
            self.catalog.cache.clear()
        self.payloads["/api/p/yt/mstate"] = {"likes": [], "recent": {}}
        self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["error"]["code"], -32100)
        self.assertEqual(self.catalog.music_health(), {"state": "unavailable", "reason": "response"})

    def test_search_error_payload_keeps_last_valid_results_and_recovers(self):
        path = "/api/v1/search?type=video&q=A%26B"
        directory = "tizen://dir/tube/video/search?q=A%26B"
        now = [1000]
        with patch.object(tubehaus, "time", SimpleNamespace(monotonic=lambda: now[0])):
            first = self.rpc("Files.GetDirectory", directory=directory)["result"]
            self.assertEqual(first["files"][0]["title"], "Klip A&B")
            now[0] += 61
            self.payloads[path] = {"error": "Service unavailable"}
            self.assertEqual(self.rpc("Files.GetDirectory", directory=directory)["result"], first)
            self.assertEqual(self.rpc("Files.GetDirectory", directory=directory)["result"], first)
            feed = self.rpc("Files.GetDirectory", directory="tizen://dir/tube/video/feed")["result"]["files"]
            self.assertEqual(feed[0]["title"], "Odběr")
            self.assertEqual(self.rpc("AudioLibrary.GetAlbums")["result"]["albums"][0]["title"], "Hudba")
            self.assertEqual(self.rpc("JSONRPC.Ping")["result"], "pong")
            expected = [path, path, "/api/p/yt/feed", "/api/p/yt/lib", "/api/p/yt/mstate"]
            self.assertEqual([request[0] for request in self.requests], expected)

            self.payloads[path] = {"items": []}
            now[0] += tubehaus.RETRY_DELAY + 1
            self.assertEqual(self.rpc("Files.GetDirectory", directory=directory)["result"]["files"], [])
            self.assertEqual([request[0] for request in self.requests], expected + [path])

    def test_search_with_unrecognized_shape_is_an_error_without_stored_results(self):
        self.payloads["/api/p/yt/music/search?q=A%26B&hl=cs&region=CZ"] = {"songs": None, "items": "invalid"}
        reply = self.rpc("Files.GetDirectory", directory="tizen://dir/tube/music/search?q=A%26B")
        self.assertEqual(reply["error"]["code"], -32100)

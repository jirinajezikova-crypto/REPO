import io
import json
import os
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch

import epg_server as bridge
from watch_yatse import sample as sample_yatse


class PlaybackTest(unittest.TestCase):
    def test_web_remote_puts_zero_above_the_pad_and_forwards_it_to_the_tv(self):
        with (patch.object(bridge, "tv_cmd_seq", 0), patch.object(bridge, "tv_cmds", []),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            base = f"http://127.0.0.1:{server.server_port}"
            try:
                with urllib.request.urlopen(base + "/remote", timeout=2) as response:
                    page = response.read().decode()
                self.assertLess(page.index('onclick="switchSection()"'), page.index('onclick="k(457)"'))
                req = urllib.request.Request(base + "/tv/cmd", data=b'{"action":"nav","target":"toggle_tube"}',
                                             headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(req, timeout=2) as response:
                    self.assertTrue(json.load(response)["ok"])
                with urllib.request.urlopen(base + "/tv/poll?since=0", timeout=2) as response:
                    commands = json.load(response)["cmds"]
                self.assertEqual([(cmd["action"], cmd["target"]) for cmd in commands], [("nav", "toggle_tube")])
            finally:
                server.shutdown()
                worker.join(2)

    def test_current_tubehaus_queue_preserves_order_repeats_and_current_metadata(self):
        state = dict(bridge.tv_state, page="tube", playing=True, mediaType="audio", position=51,
                     tubeQueueSession="queue-1-1", queueId="", stateSession="queue-test", stateSeq=1,
                     tubeQueueBlock={"start": 50, "size": 53, "rows": [
                         ["abcdefghij1", "First", "Band", 11, 70],
                         ["abcdefghij2", "Old label", "", 12, 80],
                         ["abcdefghij1", "Again", "Band", 13, 70],
                     ]},
                     item={"type": "song", "title": "Now Playing", "artist": ["Actual Band"],
                           "thumb": "https://example.test/cover.jpg", "duration": 90})
        with (patch.object(bridge, "tv_state", bridge.tv_state.copy()),
              patch.object(bridge, "tv_state_seen", None), patch.object(bridge, "tv_state_order", {}),
              patch.object(bridge, "tv_last_report_session", ""), patch.object(bridge, "tv_report_trace", bridge.deque(maxlen=24)),
              patch.object(bridge, "kodi_audio_playlist", []), patch.object(bridge, "kodi_playlist", [])):
            bridge.update_tv_state(state)
            def request(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})["result"]

            self.assertEqual(request("Playlist.GetProperties", playlistid=0), {"size": 53, "type": "audio"})
            page = request("Playlist.GetItems", playlistid=0, limits={"start": 50})
            self.assertEqual(page["limits"], {"start": 50, "end": 53, "total": 53})
            self.assertEqual([item["title"] for item in page["items"]], ["First", "Now Playing", "Again"])
            self.assertEqual(page["items"][1]["artist"], ["Actual Band"])
            self.assertIn("cover.jpg", page["items"][1]["thumbnail"])
            self.assertEqual(request("Playlist.GetProperties", playlistid=1)["size"], 0)
            bridge.update_tv_state({"page": "tube", "playing": False, "stateSession": "queue-test", "stateSeq": 2})
            self.assertEqual(request("Playlist.GetProperties", playlistid=0)["size"], 0)

    def test_kodi_window_routes_the_two_tubehaus_modes_without_misrouting_other_media(self):
        with (patch.object(bridge, "tv_cmds", []), patch.object(bridge, "tv_cmd_seq", 0),
              patch.object(bridge, "playback_intent", 0), patch.object(bridge.tubehaus, "catalog") as catalog):
            catalog.enabled = True

            def window(window, *paths):
                result = bridge.handle_jsonrpc_one({"id": 1, "method": "GUI.ActivateWindow",
                                                    "params": {"window": window, "parameters": list(paths)}})
                self.assertEqual(result["result"], "OK")

            window("music")
            window("videos", "tizen://dir/tube/video/")
            self.assertTrue(bridge.dispatch_kodi_action_or_button('ActivateWindow(Videos,"tizen://dir/tube/video/",return)'))
            window("movies")
            window("tvguide")
            self.assertEqual([(cmd["target"], cmd.get("kind")) for cmd in bridge.tv_cmds],
                             [("tube", "music"), ("tube", "video"), ("tube", "video"), ("play", None), ("iptv", None)])
            catalog.enabled = False
            window("videos", "tizen://dir/tube/video")
            window("music")
            self.assertEqual(len(bridge.tv_cmds), 5)
            window("movies")
            self.assertEqual(bridge.tv_cmds[-1]["target"], "play")

    def test_a_direct_play_er_video_has_a_current_item_and_a_single_video_playlist_entry(self):
        item = {"title": "Film", "type": "movie", "year": 2020, "plot": "Český popis",
                "genre": ["Drama"], "rating": "86%", "poster": "https://example.test/poster.jpg"}
        with (patch.object(bridge, "tv_state_snapshot", return_value={"page": "play", "playing": True, "item": item}),
              patch.object(bridge, "kodi_playlist", [])):
            calls = [
                {"id": 1, "method": "Player.GetItem", "params": {"playerid": 1}},
                {"id": 2, "method": "Playlist.GetItems", "params": {"playlistid": 1}},
            ]
            now, queue = [row["result"] for row in bridge.handle_jsonrpc_batch(calls)]
            self.assertEqual(queue["items"], [now["item"]])
            self.assertEqual((now["item"]["plot"], now["item"]["genre"], now["item"]["rating"]),
                             ("Český popis", ["Drama"], 8.6))

    def test_playlist_size_of_a_direct_play_er_video_needs_no_artwork_lookup(self):
        state = {"page": "play", "playing": True, "item": {"type": "movie", "title": "Film"}}
        with (patch.object(bridge, "tv_state_snapshot", return_value=state),
              patch.object(bridge, "kodi_playlist", []),
              patch.object(bridge, "csfd_poster_for_title", return_value="https://example.test/art.jpg") as artwork):
            props = bridge.handle_jsonrpc_one({"id": 1, "method": "Playlist.GetProperties",
                                                "params": {"playlistid": 1, "properties": ["size"]}})
            self.assertEqual(props["result"], {"size": 1})
            artwork.assert_not_called()
            queue = bridge.handle_jsonrpc_one({"id": 2, "method": "Playlist.GetItems", "params": {"playlistid": 1}})
            self.assertEqual(queue["result"]["items"][0]["title"], "Film")
            self.assertIn("art.jpg", queue["result"]["items"][0]["thumbnail"])
            artwork.assert_called_once()

    def test_iptv_read_batch_keeps_title_and_timeline_on_the_same_programme(self):
        state = dict(bridge.tv_state, page="iptv", playing=True, item=None, channelKey="news")
        channel = {"num": 1, "name": "News", "key": "news", "epg": "news", "logo": ""}
        guide = {"news": [[100, 160, "First"], [160, 250, "Second"]]}
        requests = [
            {"id": 1, "method": "Player.GetItem", "params": {"playerid": 1}},
            {"id": 2, "method": "Player.GetProperties",
             "params": {"playerid": 1, "properties": ["time", "totaltime"]}},
        ]
        with (patch.object(bridge, "tv_state_snapshot", return_value=state),
              patch.object(bridge, "load_lan_channels", return_value=[channel]),
              patch.object(bridge, "load_lan_epg", return_value=guide),
              patch.object(bridge.time, "time", side_effect=[159, 160])):
            item, timing = bridge.handle_jsonrpc_batch(requests)
            self.assertEqual(item["result"]["item"]["title"], "First")
            self.assertEqual(timing["result"]["time"], bridge.kodi_time_obj(59))
            self.assertEqual(timing["result"]["totaltime"], bridge.kodi_time_obj(60))
            following = bridge.handle_jsonrpc_one(requests[0])
            self.assertEqual(following["result"]["item"]["title"], "Second")

    def test_iptv_read_batch_keeps_programme_when_guide_is_refreshed_mid_poll(self):
        state = dict(bridge.tv_state, page="iptv", playing=True, item=None, channelKey="news")
        channel = {"num": 1, "name": "News", "key": "news", "epg": "news", "logo": ""}
        before = {"news": [[100, 160, "First"]]}
        refreshed = {"news": [[125, 200, "Corrected"]]}
        requests = [
            {"id": 1, "method": "Player.GetItem", "params": {"playerid": 1}},
            {"id": 2, "method": "Player.GetProperties", "params": {"properties": ["time", "totaltime"]}},
        ]
        with (patch.object(bridge, "tv_state_snapshot", return_value=state),
              patch.object(bridge, "load_lan_channels", return_value=[channel]),
              patch.object(bridge, "load_lan_epg", side_effect=[before, refreshed]),
              patch.object(bridge.time, "time", return_value=150)):
            item, timing = bridge.handle_jsonrpc_batch(requests)
            self.assertEqual(item["result"]["item"]["title"], "First")
            self.assertEqual(timing["result"]["time"], bridge.kodi_time_obj(50))
            self.assertEqual(timing["result"]["totaltime"], bridge.kodi_time_obj(60))
            following = bridge.handle_jsonrpc_one(requests[0])
            self.assertEqual(following["result"]["item"]["title"], "Corrected")

    def test_live_iptv_metadata_tracks_programme_changes_over_http(self):
        with (tempfile.TemporaryDirectory() as directory,
              patch.object(bridge, "DATA_DIR", directory),
              patch.object(bridge, "tv_state", {}),
              patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_state_order", {}),
              patch.object(bridge, "tv_last_report_session", ""),
              patch.object(bridge, "tv_report_trace", bridge.deque(maxlen=24)),
              patch.object(bridge, "time", wraps=bridge.time) as clock,
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            Path(directory, "ces.m3u").write_text(
                '#EXTM3U\n#EXTINF:-1 tvg-id="Fixture.cz",Fixture TV\nhttps://tv.test/live.m3u8\n')
            def write_guide(first_title):
                bridge.atomic_write("epg.json", json.dumps({
                    "Fixture.cz": [[990, 1004, first_title], [1004, 1100, "Next programme"]]
                }).encode())

            write_guide("Current programme")
            clock.time.return_value = 1000
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            self.addCleanup(runner.join, 2)
            self.addCleanup(server.shutdown)
            base = f"http://127.0.0.1:{server.server_port}"
            def post(path, value):
                request = urllib.request.Request(base + path, data=json.dumps(value).encode(),
                                                 headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(request, timeout=2) as response:
                    return json.load(response)

            self.assertTrue(post("/tv/state", {"stateSession": "fixture", "stateSeq": 1, "page": "iptv",
                "playing": True, "channel": "Fixture TV", "channelKey": "Fixture.cz",
                "title": "TV report", "time": 10, "duration": 14})["ok"])
            requests = [
                {"id": 1, "method": "Player.GetItem", "params": {"playerid": 1}},
                {"id": 2, "method": "Player.GetProperties",
                 "params": {"playerid": 1, "properties": ["time", "totaltime", "canseek"]}},
                {"id": 3, "method": "XBMC.GetInfoLabels", "params": {"labels": ["Player.Title"]}},
            ]
            def snapshot(expected, elapsed, duration):
                item, props, labels = [row["result"] for row in post("/jsonrpc", requests)]
                self.assertEqual(item["item"]["title"], expected)
                self.assertEqual(labels["Player.Title"], expected)
                self.assertEqual(props["time"], bridge.kodi_time_obj(elapsed))
                self.assertEqual(props["totaltime"], bridge.kodi_time_obj(duration))
                self.assertFalse(props["canseek"])
            snapshot("Current programme", 10, 14)
            write_guide("Corrected programme")
            snapshot("Corrected programme", 10, 14)
            clock.time.return_value = 1005
            snapshot("Next programme", 1, 96)
            self.assertTrue(post("/jsonrpc", {"id": 4, "method": "Player.GetActivePlayers"})["result"])

    def test_recorder_observes_tv_expiry_and_recovery_over_epg_http(self):
        now = bridge.time.monotonic()
        with (patch.object(bridge, "time", wraps=bridge.time) as clock,
              patch.object(bridge, "tv_state", dict(bridge.tv_state)),
              patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_last_state_gap", None),
              patch.object(bridge, "tv_last_report_session", ""),
              patch.object(bridge, "tv_report_trace", bridge.deque(maxlen=24)),
              patch.object(bridge, "tv_state_order", {}),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            clock.monotonic.return_value = now
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            base = f"http://127.0.0.1:{server.server_port}"

            def report(sequence, **state):
                body = dict(stateSession="fixture-tv", stateSeq=sequence, **state)
                request = urllib.request.Request(base + "/tv/state", data=json.dumps(body).encode(),
                                                 headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(request, timeout=2) as response:
                    self.assertTrue(json.load(response)["ok"])

            try:
                report(1, page="tube", mediaType="audio", playing=True, time=32, duration=120)
                before = sample_yatse(base)
                self.assertTrue(before["tvBridge"]["connected"])
                self.assertEqual(before["jsonRpc"]["activePlayerCount"], 1)
                self.assertEqual(before["jsonRpc"]["timeline"],
                                 {"canSeek": True, "positionSeconds": 32, "durationSeconds": 120})

                clock.monotonic.return_value = now + bridge.TV_STATE_TTL + 2
                report(1, page="tube", mediaType="audio", playing=True, time=33, duration=120)
                expired = sample_yatse(base)
                self.assertEqual(expired["status"], "ok")
                self.assertFalse(expired["tvBridge"]["connected"])
                self.assertEqual(expired["jsonRpc"]["activePlayerCount"], 0)
                self.assertNotIn("timeline", expired["jsonRpc"])

                report(2, page="play", playing=True, time=40, duration=120)
                recovered = sample_yatse(base)
                self.assertTrue(recovered["tvBridge"]["connected"])
                self.assertEqual(recovered["tvBridge"]["lastStateGap"],
                                 {"durationSeconds": bridge.TV_STATE_TTL + 2, "endedAgeSeconds": 0})
                self.assertEqual(recovered["jsonRpc"]["activePlayerCount"], 1)
                self.assertEqual(recovered["jsonRpc"]["timeline"]["positionSeconds"], 40)
            finally:
                server.shutdown()
                runner.join(2)

    def test_playback_read_batch_keeps_one_snapshot_across_a_tv_update(self):
        active = dict(bridge.tv_state, page="tube", mediaType="audio", playing=True,
                      time=32, duration=180, title="Track", item=None)
        stopped = dict(active, playing=False, time=0, duration=0)
        methods = [
            ("Player.GetActivePlayers", {}),
            ("Player.GetProperties", {"playerid": 0, "properties": ["time", "canseek"]}),
        ]
        batch = [{"jsonrpc": "2.0", "id": i, "method": method, "params": params}
                 for i, (method, params) in enumerate(methods)]
        with (patch.object(bridge, "tv_state_snapshot", side_effect=[active, stopped, stopped]),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            url = f"http://127.0.0.1:{server.server_port}/jsonrpc"

            def send(payload):
                request = urllib.request.Request(url, data=json.dumps(payload).encode(),
                                                 headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(request, timeout=2) as response:
                    return json.load(response)

            try:
                first, second = send(batch)
                self.assertEqual(first["result"][0]["playerid"], 0)
                self.assertTrue(second["result"]["canseek"])
                self.assertEqual(second["result"]["time"]["seconds"], 32)
                self.assertEqual(send(batch[0])["result"], [], "the next request sees the new state")
            finally:
                server.shutdown()
                runner.join(2)

    def test_batch_with_volume_command_reads_state_after_applying_command(self):
        state = dict(bridge.tv_state, volume=25)

        def set_volume(key, value):
            state[key] = value
            return value

        requests = [
            {"id": 1, "method": "Application.GetProperties", "params": {"properties": ["volume"]}},
            {"id": 2, "method": "Application.SetVolume", "params": {"volume": 60}},
            {"id": 3, "method": "Application.GetProperties", "params": {"properties": ["volume"]}},
        ]
        with (patch.object(bridge, "tv_state_snapshot", side_effect=lambda: state.copy()),
              patch.object(bridge, "queue_audio", side_effect=set_volume)):
            replies = bridge.handle_jsonrpc_batch(requests)
        self.assertEqual([reply["result"] for reply in replies], [{"volume": 25}, 60, {"volume": 60}])

    def test_playlist_read_batch_uses_the_same_queue_across_a_concurrent_edit(self):
        entered, released = threading.Event(), threading.Event()
        original = bridge._handle_jsonrpc_one
        old_queue = [{"file": "https://example.test/first.mp4", "label": "First"},
                     {"file": "https://example.test/second.mp4", "label": "Second"}]

        def pause_after_size(req, *args, **kwargs):
            result = original(req, *args, **kwargs)
            if req["id"] == "initial-size":
                entered.set()
                if not released.wait(4):
                    raise TimeoutError("playlist edit fixture did not release the read")
            return result

        first = {"jsonrpc": "2.0", "id": "initial-size", "method": "Playlist.GetProperties", "params": {"playlistid": 1}}
        edit = {"jsonrpc": "2.0", "id": "edit", "method": "Playlist.Remove", "params": {"playlistid": 1, "position": 0}}
        listing = {"jsonrpc": "2.0", "id": "list", "method": "Playlist.GetItems", "params": {"playlistid": 1}}
        with (patch.object(bridge, "tv_state_snapshot", return_value={"page": "play", "playing": False}),
              patch.object(bridge, "kodi_playlist", old_queue),
              patch.object(bridge, "_handle_jsonrpc_one", side_effect=pause_after_size),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            url = f"http://127.0.0.1:{server.server_port}/jsonrpc"

            def send(payload):
                request = urllib.request.Request(url, data=json.dumps(payload).encode(),
                                                 headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(request, timeout=4) as response:
                    return json.load(response)

            try:
                with ThreadPoolExecutor(max_workers=1) as pool:
                    reading = pool.submit(send, [first, listing])
                    try:
                        self.assertTrue(entered.wait(2))
                        self.assertEqual(send(edit)["result"], "OK")
                    finally:
                        released.set()
                    props, queue = (row["result"] for row in reading.result(timeout=2))
                self.assertEqual(props["size"], 2)
                self.assertEqual(queue["limits"]["total"], props["size"])
                self.assertEqual([item["label"] for item in queue["items"]], ["First", "Second"])
                self.assertEqual([item["label"] for item in send(listing)["result"]["items"]], ["Second"])
            finally:
                server.shutdown()
                worker.join(2)

    def test_playlist_batch_with_a_mutation_reads_the_changed_queue(self):
        request = [
            {"id": 1, "method": "Playlist.GetProperties", "params": {"playlistid": 1}},
            {"id": 2, "method": "Playlist.Clear", "params": {"playlistid": 1}},
            {"id": 3, "method": "Playlist.GetItems", "params": {"playlistid": 1}},
        ]
        with (patch.object(bridge, "tv_state_snapshot", return_value={"page": "play", "playing": False}),
              patch.object(bridge, "kodi_playlist", [{"file": "https://example.test/video.mp4"}])):
            before, cleared, after = (row["result"] for row in bridge.handle_jsonrpc_batch(request))
        self.assertEqual(before["size"], 1)
        self.assertEqual(cleared, "OK")
        self.assertEqual(after["limits"]["total"], 0)

    def test_playlist_read_batch_keeps_tubehaus_labels_from_one_queue_snapshot(self):
        files = ("tizen://tube/music/likes/play/abcdefghij1", "tizen://tube/music/likes/play/abcdefghij2")
        state = {"page": "tube", "mediaType": "audio", "tubeQueueSession": "queue-1-1", "queueId": "saved",
                 "tubeQueueBlock": {"start": 0, "size": 2, "rows": (("abcdefghij1", "First", "", 0, 0),)}}
        old = (files, "music", {1: ("abcdefghij2", "Cached title", "", 0, 0)})
        refreshed = (files, "music", {1: ("abcdefghij2", "Refreshed title", "", 0, 0)})
        original = bridge._handle_jsonrpc_one

        def refresh_queue_after_size(req, *args, **kwargs):
            result = original(req, *args, **kwargs)
            if req["method"] == "Playlist.GetProperties":
                with bridge.tv_cond:
                    bridge.tube_queue_sessions["saved"] = refreshed
            return result

        props = {"id": 1, "method": "Playlist.GetProperties", "params": {"playlistid": 0}}
        page = {"id": 2, "method": "Playlist.GetItems", "params": {"playlistid": 0, "limits": {"start": 1}}}
        with (patch.object(bridge, "tv_state_snapshot", return_value=state),
              patch.object(bridge, "kodi_audio_playlist", []),
              patch.object(bridge, "tube_queue_sessions", {"saved": old}),
              patch.object(bridge, "_handle_jsonrpc_one", side_effect=refresh_queue_after_size)):
            size, queue = (row["result"] for row in bridge.handle_jsonrpc_batch([props, page]))
            self.assertEqual(size["size"], 2)
            self.assertEqual(queue["items"][0]["file"], files[1])
            self.assertEqual(queue["items"][0]["title"], "Cached title")
            self.assertEqual(bridge.handle_jsonrpc_one(page)["result"]["items"][0]["title"], "Refreshed title")

    def test_image_followers_are_bounded_and_leave_http_controls_responsive(self):
        entered, waiting, release = threading.Event(), threading.Event(), threading.Event()
        waiter_count = [0]
        download_count = [0]
        waiter_lock = threading.Lock()
        image = b"image-fixture"

        class ObservableFuture(Future):
            def result(self, timeout=None):
                with waiter_lock:
                    waiter_count[0] += 1
                    if waiter_count[0] == 3:
                        waiting.set()
                return super().result(timeout)

        def slow_image(url, cache_dir, timeout):
            data_path, meta_path = bridge.image_cache_paths(cache_dir, url)
            cached = bridge.read_cached_image(data_path, meta_path)
            if cached[2] == 86400:
                return cached
            download_count[0] += 1
            entered.set()
            if not release.wait(5):
                raise TimeoutError("image fixture was not released")
            os.makedirs(cache_dir, exist_ok=True)
            Path(data_path).write_bytes(image)
            Path(meta_path).write_text("image/png", encoding="utf-8")
            return image, "image/png", 86400

        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, "DATA_DIR", folder),
              patch.object(bridge, "image_fetch_inflight", {}),
              patch.object(bridge, "image_wait_slots", threading.BoundedSemaphore(3), create=True),
              patch.object(bridge, "Future", ObservableFuture),
              patch.object(bridge, "read_or_download_image", side_effect=slow_image) as upstream,
              patch.object(bridge, "tv_state", dict(bridge.tv_state)),
              patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_report_trace", bridge.deque(maxlen=24)),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server,
              ThreadPoolExecutor(max_workers=8) as workers):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            base = "http://127.0.0.1:%d" % server.server_port
            path = "/image/" + bridge.urllib.parse.quote("https://art.test/slow.png", safe="")

            def get_image():
                try:
                    with urllib.request.urlopen(base + path, timeout=2) as response:
                        return response.status, response.read(), response.headers.get("Cache-Control"), response.headers.get("Retry-After")
                except urllib.error.HTTPError as error:
                    with error:
                        return error.code, error.read(), error.headers.get("Cache-Control"), error.headers.get("Retry-After")

            def post(path, payload):
                request = urllib.request.Request(base + path, data=json.dumps(payload).encode(),
                                                 headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(request, timeout=2) as response:
                    return json.load(response)

            try:
                leader = workers.submit(get_image)
                self.assertTrue(entered.wait(2))
                followers = [workers.submit(get_image) for _ in range(3)]
                self.assertTrue(waiting.wait(2))
                overflow = workers.submit(get_image).result(timeout=2)
                self.assertEqual(overflow[0], 503)
                self.assertIn("no-store", overflow[2])
                self.assertEqual(overflow[3], "1")
                cache_dir = os.path.join(folder, "img_cache")
                os.makedirs(cache_dir)
                data_path, meta_path = bridge.image_cache_paths(cache_dir, "https://art.test/slow.png")
                Path(data_path).write_bytes(b"stale-art")
                Path(meta_path).write_text("image/png", encoding="utf-8")
                stale_at = bridge.time.time() - bridge.IMAGE_FRESH_AGE - 1
                os.utime(data_path, (stale_at, stale_at))
                cached = workers.submit(get_image).result(timeout=2)
                self.assertEqual(cached[:2], (200, b"stale-art"))
                self.assertIn("max-age=300", cached[2])
                self.assertEqual(post("/jsonrpc", {"id": 1, "method": "JSONRPC.Ping"})["result"], "pong")
                self.assertTrue(post("/tv/state", {"page": "play", "playing": True, "paused": False,
                                                  "time": 30, "duration": 90})["ok"])
                players = post("/jsonrpc", {"id": 2, "method": "Player.GetActivePlayers"})["result"]
                self.assertEqual(players[0]["playerid"], 1)
                timing = post("/jsonrpc", {"id": 3, "method": "Player.GetProperties", "params":
                              {"playerid": 1, "properties": ["time", "canseek"]}})["result"]
                self.assertTrue(timing["canseek"])
                self.assertEqual(timing["time"]["seconds"], 30)
                release.set()
                self.assertEqual(leader.result(timeout=2)[:2], (200, image))
                for follower in followers:
                    self.assertEqual(follower.result(timeout=2)[:2], (200, image))
                upstream.assert_called_once()
                self.assertEqual(get_image()[:2], (200, image), "a retry gets the recovered artwork")
                self.assertEqual(download_count[0], 1)
            finally:
                release.set()
                server.shutdown()
                runner.join(2)

    def test_iptv_art_uses_local_fallback_when_image_followers_are_saturated(self):
        channel = {"num": 1, "name": "News", "key": "news", "logo": "https://art.test/slow.png", "group": "News"}
        with (patch.object(bridge, "load_pvr_channels", return_value=[channel]),
              patch.object(bridge, "fetch_cached_image", side_effect=bridge.ImageBusy)):
            route = bridge.CHANNEL_ART.fullmatch(bridge.decode_kodi_image_path(bridge.kodi_channel_art(channel)))
            self.assertEqual(bridge.fetch_channel_art(route), (bridge.load_iptv_category_art("news"), "image/png", 300))

    def test_image_follower_timeout_releases_its_slot(self):
        url = "https://art.test/wait.png"
        with tempfile.TemporaryDirectory() as folder:
            pending = Future()
            slots = threading.BoundedSemaphore(1)
            key = (os.path.join(folder, "img_cache"), url)
            with (patch.object(bridge, "DATA_DIR", folder),
                  patch.object(bridge, "image_fetch_inflight", {key: pending}),
                  patch.object(bridge, "image_wait_slots", slots)):
                for _ in range(2):
                    with self.assertRaises(bridge.ImageBusy):
                        bridge.fetch_cached_image(url, timeout=0.001)
                    self.assertTrue(slots.acquire(blocking=False))
                    slots.release()
                pending.set_result((b"recovered", "image/png", 86400))
                self.assertEqual(bridge.fetch_cached_image(url), (b"recovered", "image/png", 86400))

    def test_health_shows_bounded_tv_report_cadence_without_private_metadata(self):
        with (patch.object(bridge, 'tv_state', {}), patch.object(bridge, 'tv_state_seen', None),
              patch.object(bridge, 'tv_process_started', bridge.time.monotonic() - 60),
              patch.object(bridge, 'tv_state_order', {}), patch.object(bridge, 'tv_last_report_session', ''),
              patch.object(bridge, 'tv_report_trace', bridge.deque(maxlen=24)),
              patch.object(bridge, 'tv_last_state_gap', None, create=True),
              bridge.Server(('127.0.0.1', 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            try:
                bridge.update_tv_state({'stateSession':'private-session-a', 'stateSeq':2, 'page':'play',
                                        'playing':True, 'duration':120, 'title':'private-title'})
                bridge.update_tv_state({'stateSession':'private-session-a', 'stateSeq':1, 'page':'play',
                                        'playing':False, 'title':'private-title'})
                bridge.update_tv_state({'stateSession':'private-session-b', 'stateSeq':1, 'page':'tube',
                                        'playing':True, 'duration':0, 'title':'private-title'})
                bridge.tv_state_seen = bridge.time.monotonic() - bridge.TV_STATE_TTL - 1
                with urllib.request.urlopen('http://127.0.0.1:%d/health' % server.server_port, timeout=2) as response:
                    health = json.load(response)['tvBridge']
                self.assertFalse(health['connected'])
                self.assertGreaterEqual(health['stateAgeSeconds'], 20)
                self.assertEqual(health['stateTimeoutSeconds'], 20)
                self.assertGreaterEqual(health['serverUptimeSeconds'], 60)
                reports = health['recentReports']
                self.assertEqual([row['accepted'] for row in reports], [True, False, True])
                self.assertEqual([row['sessionChanged'] for row in reports], [False, False, True])
                self.assertEqual([row['durationKnown'] for row in reports], [True, False, False])
                self.assertNotIn('private-title', json.dumps(health))
                self.assertNotIn('private-session', json.dumps(health))
                bridge.update_tv_state({'stateSession':'private-session-b', 'stateSeq':1, 'page':'tube',
                                        'playing':True, 'title':'private-title'})
                stale = bridge.tv_bridge_health()
                self.assertFalse(stale['connected'], 'a delayed duplicate does not revive expired playback')
                self.assertIsNone(stale['lastStateGap'], 'the gap is still open until a fresh report arrives')
                self.assertFalse(stale['recentReports'][-1]['accepted'])
                for i in range(30):
                    bridge.update_tv_state({'stateSession':'private-session-b', 'stateSeq':i+2,
                                            'page':'tube', 'playing':True})
                self.assertEqual(len(bridge.tv_bridge_health()['recentReports']), 24)
                with urllib.request.urlopen('http://127.0.0.1:%d/health' % server.server_port, timeout=2) as response:
                    recovered = json.load(response)['tvBridge']
                self.assertTrue(recovered['connected'])
                self.assertGreaterEqual(recovered['lastStateGap']['durationSeconds'], 21)
                self.assertGreaterEqual(recovered['lastStateGap']['endedAgeSeconds'], 0)
            finally:
                server.shutdown()
                runner.join(2)

    def test_an_old_tv_session_cannot_replace_a_newer_yatse_player(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_order", {}),
              patch.object(bridge, "tv_poll_start", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_last_report_session", ""), patch.object(bridge, "tv_last_state_gap", None),
              patch.object(bridge, "tv_report_trace", bridge.deque(maxlen=24)),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            self.addCleanup(runner.join, 2)
            self.addCleanup(server.shutdown)
            url = f"http://127.0.0.1:{server.server_port}"

            def request(path, body=None):
                data = json.dumps(body).encode() if body is not None else None
                req = urllib.request.Request(url + path, data=data, headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(req, timeout=2) as response:
                    return json.load(response)

            def report(session, seq, **state):
                self.assertTrue(request("/tv/state", dict(state, stateSession=session, stateSeq=seq))["ok"])

            def rpc(method):
                return request("/jsonrpc", {"id": 1, "method": method})["result"]

            channel = {"page": "iptv", "playing": True, "channel": "Old station"}
            song = {"page": "tube", "playing": True, "mediaType": "audio",
                    "item": {"type": "song", "title": "New song"}}
            report("old-tv", 1, **channel)
            self.assertIn("baseline", request("/tv/poll?since=-1&stateSession=slow-tv"))
            report("current-tv", 1, **song)
            report("old-tv", 2, **channel)
            self.assertEqual(rpc("Player.GetActivePlayers")[0]["playerid"], 0)
            report("slow-tv", 1, **channel)
            report("slow-tv", 2, **channel)
            self.assertEqual(rpc("Player.GetItem")["item"]["title"], "New song")
            self.assertEqual([row["accepted"] for row in request("/health")["tvBridge"]["recentReports"]],
                             [True, True, False, False, False])

            with bridge.tv_cond:
                bridge.tv_state_seen = bridge.time.monotonic() - bridge.TV_STATE_TTL - 1
            report("old-tv", 3, **channel)
            self.assertEqual(rpc("Player.GetActivePlayers"), [], "old reports cannot revive expired playback")
            report("current-tv", 2, **song)
            self.assertEqual(rpc("Player.GetItem")["item"]["title"], "New song")
            report("reopened-tv", 1, **channel)
            self.assertEqual(rpc("Player.GetItem")["item"]["type"], "channel")

    def test_first_poll_retry_keeps_commands_before_a_delayed_tv_state_report(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_order", {}),
              patch.object(bridge, "tv_poll_start", {}),
              patch.object(bridge, "tv_state_seen", None), patch.object(bridge, "tv_cmds", []),
              patch.object(bridge, "tv_cmd_seq", 0), bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            self.addCleanup(runner.join, 2)
            self.addCleanup(server.shutdown)
            base = f"http://127.0.0.1:{server.server_port}"

            def fetch(path, body=None):
                data = json.dumps(body).encode() if body is not None else None
                req = urllib.request.Request(base + path, data=data, headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(req, timeout=2) as response:
                    return json.load(response)

            def send_key(code):
                self.assertTrue(fetch("/tv/cmd", {"action": "key", "code": code})["ok"])

            first_poll = "/tv/poll?since=-1&stateSession=starting-tv"
            send_key(403)  # Before this TV contacted the server: do not replay.
            self.assertEqual(fetch(first_poll)["cmds"], [])  # TV loses this response.
            self.assertFalse(fetch("/tv/state")["connected"], "a poll alone is not a state report")
            send_key(415)
            retry = fetch(first_poll)
            self.assertEqual([cmd["code"] for cmd in retry["cmds"]], [415])
            self.assertEqual(retry["baseline"], 1)
            self.assertTrue(fetch("/tv/state", {"stateSession": "starting-tv", "stateSeq": 1,
                                               "page": "iptv", "playing": False})["ok"])
            self.assertEqual(fetch(first_poll), retry, "the first state report preserves the poll baseline")
            send_key(413)
            follow_up = fetch(f"/tv/poll?since={retry['seq']}&epoch={retry['epoch']}&stateSession=starting-tv")
            self.assertEqual([cmd["code"] for cmd in follow_up["cmds"]], [413])

    def test_first_poll_keeps_commands_queued_after_the_tv_announced_itself(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_order", {}),
              patch.object(bridge, "tv_state_seen", None), patch.object(bridge, "tv_cmds", []),
              patch.object(bridge, "tv_cmd_seq", 0), bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            self.addCleanup(runner.join, 2)
            self.addCleanup(server.shutdown)
            base = f"http://127.0.0.1:{server.server_port}"

            def announce(seq):
                body = {"stateSession": "new-tv", "stateSeq": seq, "page": "iptv", "playing": False}
                req = urllib.request.Request(base + "/tv/state", data=json.dumps(body).encode(),
                                             headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(req, timeout=2) as response:
                    self.assertEqual(response.status, 200)

            def poll(query):
                with urllib.request.urlopen(base + "/tv/poll?" + query, timeout=2) as response:
                    return json.load(response)

            bridge.push_tv_cmd({"action": "key", "code": 403})
            announce(1)
            bridge.push_tv_cmd({"action": "key", "code": 415})
            bridge.push_tv_cmd({"action": "key", "code": 413})
            announce(2)
            self.assertEqual(poll("since=-1")["cmds"], [], "legacy initial polls do not replay history")
            for query in ("since=-1&stateSession=new-tv", "since=70&epoch=previous&stateSession=new-tv"):
                result = poll(query)
                self.assertEqual((result["baseline"], result["seq"]), (1, 3))
                self.assertEqual([(cmd["seq"], cmd["code"]) for cmd in result["cmds"]], [(2, 415), (3, 413)])
            follow_up = poll(f"since=2&epoch={bridge.tv_epoch}&stateSession=new-tv")
            self.assertNotIn("baseline", follow_up)
            self.assertEqual([cmd["code"] for cmd in follow_up["cmds"]], [413])

    def test_post_from_tv_exposes_current_artwork_and_track_selection_over_http(self):
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_cmds", []), \
                patch.object(bridge, "tv_state_order", {}), patch.object(bridge, "tv_state_seen", None), \
                bridge.Server(("127.0.0.1", 0), bridge.Handler) as server:
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            self.addCleanup(runner.join, 2)
            self.addCleanup(server.shutdown)
            base = f"http://127.0.0.1:{server.server_port}"

            def post(path, body):
                req = urllib.request.Request(base + path, data=json.dumps(body).encode(),
                                             headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(req, timeout=2) as response:
                    return json.load(response)

            def rpc(method, **params):
                return post("/jsonrpc", {"jsonrpc": "2.0", "id": 1, "method": method, "params": params})

            poster = "https://example.com/poster%20with%20space.jpg"
            item = {"id": 99, "type": "episode", "title": "Return", "showtitle": "Library", "year": "2020",
                    "season": 2, "episode": 1, "poster": poster, "fanart": "https://example.com/bg.jpg"}
            tracks = {"audiostreams": [{"index": 3}, {"index": 4}], "currentaudiostream": {"index": 3},
                      "subtitles": [{"index": 5}]}
            post("/tv/state", {"page": "play", "playing": True, "item": item, "tracks": tracks,
                               "duration": 1200, "time": 300})
            playing = rpc("Player.GetItem", playerid=1)["result"]["item"]
            self.assertEqual((playing["id"], playing["season"], playing["episode"]), (99, 2, 1))
            self.assertEqual(playing["art"]["poster"], playing["art"]["tvshow.poster"])
            artwork_route = rpc("Files.PrepareDownload", path=playing["art"]["poster"])["result"]["details"]["path"]
            self.assertEqual(bridge.decode_kodi_image_path("/" + artwork_route), poster)
            self.assertEqual(rpc("Player.GetProperties", properties=["audiostreams"])["result"]["audiostreams"], tracks["audiostreams"])
            self.assertEqual(rpc("Player.SetAudioStream", playerid=1, stream="next")["result"], "OK")
            self.assertEqual(rpc("Player.SetSubtitle", playerid=1, subtitle=5, enable=True)["result"], "OK")
            self.assertEqual(rpc("Player.PlayPause", playerid=1, play=False)["result"]["speed"], 0)
            seek = rpc("Player.Seek", playerid=1, value={"seconds": -90})["result"]
            self.assertEqual((seek["time"]["minutes"], seek["time"]["seconds"]), (3, 30))
            self.assertEqual(rpc("Player.Seek", playerid=1, value={"step": "bigforward"})["result"]["percentage"], 50)
            with urllib.request.urlopen(base + "/tv/poll?since=0&epoch=previous", timeout=2) as response:
                self.assertEqual(json.load(response)["cmds"], [])
            with urllib.request.urlopen(base + "/tv/poll?since=0", timeout=2) as response:
                commands = json.load(response)["cmds"]
            self.assertEqual([(c["kind"], c["index"]) for c in commands[:2]], [("audio", 4), ("subtitle", 5)])
            self.assertTrue(commands[1]["enabled"])
            self.assertEqual(commands[2]["code"], 19)
            self.assertEqual([(c["action"], c["sec"]) for c in commands[3:]], [("seek_delta", -90), ("seek_delta", 300)])
            post("/tv/state", {"page": "iptv", "playing": True, "title": "Live",
                               "stateSession": "tv-test", "stateSeq": 8})
            # A delayed report from PLAY.ER cannot undo the switch to IPTV.ER.
            post("/tv/state", {"page": "play", "playing": True, "item": item, "tracks": tracks,
                               "stateSession": "tv-test", "stateSeq": 7})
            self.assertEqual(rpc("Player.GetItem")["result"]["item"]["type"], "channel")
            self.assertEqual(rpc("Player.GetProperties", properties=["subtitles"])["result"]["subtitles"], [])
            # A freshly opened app can start at the beginning of its own sequence.
            post("/tv/state", {"page": "play", "playing": True, "item": item,
                               "stateSession": "reopened-tv", "stateSeq": 1})
            self.assertEqual(rpc("Player.GetItem")["result"]["item"]["type"], "episode")

    def test_iptv_connection_exposes_the_new_channel_without_the_previous_timeline(self):
        channels = [{"num": n, "key": name, "name": name, "logo": f"https://art.test/{n}.png"}
                    for n, name in ((1, "First"), (2, "Second"))]
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "load_lan_channels", return_value=channels),
              patch.object(bridge, "lan_programme_now", return_value=([100, 200, "Programme"], 125)) as guide):
            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})["result"]

            first = {"page": "iptv", "playing": True, "channelKey": "First", "channel": "First"}
            bridge.update_tv_state(first)
            prior = rpc("Player.GetItem", playerid=1)["item"]
            self.assertEqual((prior["id"], prior["title"]), (1, "Programme"))
            guide.reset_mock()

            second = dict(first, playing=False, iptvConnecting=True, channelKey="Second", channel="Second",
                          title="Old programme", time=70, duration=200)
            bridge.update_tv_state(second)
            self.assertEqual(rpc("Player.GetActivePlayers"), [{"playerid": 1, "playertype": "internal", "type": "video"}])
            connecting = rpc("Player.GetItem", playerid=1)["item"]
            self.assertEqual((connecting["type"], connecting["id"], connecting["title"]), ("channel", 2, "Second"))
            self.assertNotEqual(connecting["thumbnail"], prior["thumbnail"])
            labels = rpc("XBMC.GetInfoLabels", labels=["VideoPlayer.Title", "VideoPlayer.Cover"])
            self.assertEqual(labels, {"VideoPlayer.Title": "Second", "VideoPlayer.Cover": connecting["thumbnail"]})
            self.assertEqual(rpc("Player.GetProperties", playerid=1, properties=["time", "totaltime", "canseek", "speed"]),
                             {"time": bridge.kodi_time_obj(0), "totaltime": bridge.kodi_time_obj(0),
                              "canseek": False, "speed": 0})
            guide.assert_not_called()

            bridge.update_tv_state(dict(second, playing=True, iptvConnecting=False))
            self.assertEqual(rpc("Player.GetItem", playerid=1)["item"]["title"], "Programme")
            bridge.update_tv_state(second)
            bridge.tv_state_seen = bridge.time.monotonic() - bridge.TV_STATE_TTL - 1
            self.assertEqual(rpc("Player.GetActivePlayers"), [])
            bridge.update_tv_state(dict(second, page="play"))
            self.assertEqual(rpc("Player.GetActivePlayers"), [], "only IPTV can announce a connecting channel")
            bridge.update_tv_state(dict(second, iptvConnecting=False))
            self.assertEqual(rpc("Player.GetActivePlayers"), [])
            self.assertEqual(rpc("Player.GetItem", playerid=1)["item"]["type"], "unknown")

    def test_custom_iptv_station_exposes_local_category_art(self):
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None), \
                patch.object(bridge, "load_lan_channels", return_value=[
                    {"num": 5, "key": "Custom.cz", "name": "Different LAN station", "logo": ""}]), \
                bridge.Server(("127.0.0.1", 0), bridge.Handler) as server:
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            base = f"http://127.0.0.1:{server.server_port}"
            try:
                def rpc(method, **params):
                    return bridge.handle_jsonrpc_one({"method": method, "id": 1, "params": params})["result"]
                for group, filename in (("Sports", "sports"), ("unexpected", "undefined")):
                    bridge.update_tv_state({"page": "iptv", "playing": True, "channelKey": "Custom.cz",
                                            "channel": "Custom", "channelSource": "external", "channelArtGroup": group})
                    item = rpc("Player.GetItem")["item"]
                    self.assertEqual(item["type"], "channel")
                    self.assertNotIn("id", item)
                    image = item["thumbnail"]
                    self.assertEqual(rpc("XBMC.GetInfoLabels", labels=["VideoPlayer.Cover"])["VideoPlayer.Cover"], image)
                    path = rpc("Files.PrepareDownload", path=image)["details"]["path"]
                    with urllib.request.urlopen(base + "/" + path, timeout=2) as response:
                        self.assertEqual(response.headers["Content-Type"], "image/png")
                        self.assertEqual(response.read(), bridge.load_iptv_category_art(filename))
            finally:
                server.shutdown()
                runner.join(2)

    def test_tv_poll_command_age_uses_elapsed_time_despite_wall_clock_changes(self):
        now = bridge.time.monotonic()
        with (patch.object(bridge, "time", wraps=bridge.time) as clock,
              patch.object(bridge, "tv_cmds", []), patch.object(bridge, "tv_cmd_seq", 4),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            clock.time.return_value = 1000
            clock.monotonic.return_value = now
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()

            def poll():
                path = f"http://127.0.0.1:{server.server_port}/tv/poll?since=4&epoch={bridge.tv_epoch}"
                with urllib.request.urlopen(path, timeout=2) as response:
                    return json.load(response)

            try:
                command = bridge.push_tv_cmd({"action": "key", "code": 415})
                clock.time.return_value = 2000
                clock.monotonic.return_value = now + 1
                self.assertEqual(poll()["cmds"], [command])
                self.assertEqual(command["ts"], 1000)
                clock.time.return_value = 500
                clock.monotonic.return_value = now + bridge.TV_COMMAND_TTL
                self.assertEqual(poll(), {"seq": 5, "epoch": bridge.tv_epoch, "cmds": []})
            finally:
                server.shutdown()
                runner.join(2)

    def test_busy_command_queue_keeps_the_last_forty_commands_in_order(self):
        with (patch.object(bridge, "tv_cmds", []), patch.object(bridge, "tv_cmd_seq", 0),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            self.addCleanup(runner.join, 2)
            self.addCleanup(server.shutdown)
            for number in range(41):
                bridge.push_tv_cmd({"action": "key", "code": 413 if number == 1 else 40})
            with urllib.request.urlopen(
                f"http://127.0.0.1:{server.server_port}/tv/poll?since=0&epoch={bridge.tv_epoch}",
                timeout=2,
            ) as response:
                result = json.load(response)
            self.assertEqual(result["seq"], 41)
            self.assertEqual([cmd["seq"] for cmd in result["cmds"]], list(range(2, 42)))
            self.assertEqual(result["cmds"][0]["code"], 413, "Stop must survive a single overflow")
            self.assertEqual(len(bridge.tv_cmds), 40)

    def test_reconnect_poll_skips_expired_commands_without_waiting_for_new_input(self):
        expired = {"seq": 7, "ts": bridge.time.time() - bridge.TV_COMMAND_TTL - 1, "action": "key", "code": 413,
                   "_queued_at": bridge.time.monotonic() - bridge.TV_COMMAND_TTL - 1}
        with (patch.object(bridge, "tv_cmds", [expired]), patch.object(bridge, "tv_cmd_seq", 7),
              patch.object(bridge.tv_cond, "wait", return_value=False) as wait,
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            base = f"http://127.0.0.1:{server.server_port}/tv/poll"

            def poll(since):
                with urllib.request.urlopen(f"{base}?since={since}&epoch={bridge.tv_epoch}", timeout=2) as response:
                    return json.load(response)

            try:
                self.assertEqual(poll(6), {"seq": 7, "epoch": bridge.tv_epoch, "cmds": []})
                wait.assert_not_called()
                fresh = bridge.push_tv_cmd({"action": "key", "code": 415})
                self.assertEqual(poll(7)["cmds"], [fresh])
            finally:
                server.shutdown()
                runner.join(2)

    def test_saturated_tv_long_polls_leave_core_controls_available_and_resume_without_losing_commands(self):
        slots = threading.BoundedSemaphore(2)
        waiting, count_lock = threading.Event(), threading.Lock()
        wait_count = 0
        original_wait = bridge.tv_cond.wait

        def observed_wait(timeout=None):
            nonlocal wait_count
            with count_lock:
                wait_count += 1
                if wait_count == 2:
                    waiting.set()
            return original_wait(timeout)

        channels = [{"num": 1, "name": "Stanice", "key": "first", "logo": "", "epg": "first"}]
        with (patch.object(bridge, "tv_poll_wait_slots", slots, create=True),
              patch.object(bridge.tv_cond, "wait", side_effect=observed_wait),
              patch.object(bridge, "tv_cmds", []), patch.object(bridge, "tv_cmd_seq", 0),
              patch.object(bridge, "load_lan_channels", return_value=channels),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            base = f"http://127.0.0.1:{server.server_port}"

            def poll(since=0, timeout=2):
                with urllib.request.urlopen(f"{base}/tv/poll?since={since}&epoch={bridge.tv_epoch}", timeout=timeout) as response:
                    return json.load(response)

            def rpc(method, **params):
                body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
                with urllib.request.urlopen(base + "/jsonrpc", data=body, timeout=2) as response:
                    return json.load(response)

            try:
                with ThreadPoolExecutor(max_workers=2) as pool:
                    pending = [pool.submit(poll) for _ in range(2)]
                    try:
                        self.assertTrue(waiting.wait(1))
                        with self.assertRaises(urllib.error.HTTPError) as busy:
                            poll(timeout=1)
                        try:
                            self.assertEqual(busy.exception.code, 503)
                        finally:
                            busy.exception.close()
                        self.assertEqual(poll(-1)["cmds"], [])
                        self.assertEqual(rpc("JSONRPC.Ping")["result"], "pong")
                        self.assertEqual(rpc("PVR.GetChannels")["result"]["channels"][0]["label"], "Stanice")
                        self.assertEqual(rpc("Player.Open", item={"file": "tizen://play?title=Test"})["result"], "OK")
                        for response in pending:
                            self.assertEqual([cmd["action"] for cmd in response.result(timeout=2)["cmds"]], ["search"])
                        with slots:
                            with slots:
                                self.assertEqual([cmd["action"] for cmd in poll(0)["cmds"]], ["search"])
                    finally:
                        bridge.push_tv_cmd({"action": "key", "code": 413})
            finally:
                server.shutdown()
                runner.join(2)

    def test_tv_poll_wait_slot_is_released_after_timeout(self):
        slots = threading.BoundedSemaphore(1)
        with (patch.object(bridge, "tv_poll_wait_slots", slots),
              patch.object(bridge.tv_cond, "wait", return_value=False),
              patch.object(bridge, "tv_cmds", []), patch.object(bridge, "tv_cmd_seq", 0),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/tv/poll?since=0", timeout=2) as response:
                    self.assertEqual(json.load(response)["cmds"], [])
                self.assertTrue(slots.acquire(blocking=False))
                slots.release()
            finally:
                server.shutdown()
                runner.join(2)

    def test_poll_reset_response_does_not_hold_the_command_queue_lock(self):
        sending = threading.Event()
        release = threading.Event()

        class SlowPollHandler(bridge.Handler):
            def send_json(self, status, body):
                if self.path.startswith("/tv/poll"):
                    sending.set()
                    release.wait(3)
                return super().send_json(status, body)

        with patch.object(bridge, "tv_cmds", []), patch.object(bridge, "tv_cmd_seq", 4), \
                bridge.Server(("127.0.0.1", 0), SlowPollHandler) as server:
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            base = f"http://127.0.0.1:{server.server_port}"

            def poll():
                with urllib.request.urlopen(base + "/tv/poll?since=-1", timeout=4) as response:
                    return json.load(response)

            try:
                with ThreadPoolExecutor(max_workers=2) as pool:
                    pending = pool.submit(poll)
                    try:
                        self.assertTrue(sending.wait(2))
                        command = pool.submit(bridge.push_tv_cmd, {"action": "key", "code": 415})
                        self.assertEqual(command.result(timeout=1)["seq"], 5)
                    finally:
                        release.set()
                    self.assertEqual(pending.result(timeout=2),
                                     {"seq": 4, "epoch": bridge.tv_epoch, "cmds": []})
            finally:
                server.shutdown()
                runner.join(2)

    def test_tv_heartbeat_expires_playback_and_new_report_restores_it(self):
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None):
            fields = {"page": "tube", "mediaType": "audio", "playing": True, "paused": True,
                      "title": "Test track", "item": {"type": "song", "title": "Test track"},
                      "time": 30, "duration": 90, "volume": 47, "muted": False}
            bridge.update_tv_state(fields)

            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"method": method, "id": 1, "params": params})["result"]

            labels = ["Player.HasAudio", "Player.HasVideo", "Player.Paused"]
            self.assertEqual(rpc("XBMC.GetInfoBooleans", booleans=labels),
                             {"Player.HasAudio": True, "Player.HasVideo": False, "Player.Paused": True})
            bridge.tv_state_seen = bridge.time.monotonic() - bridge.TV_STATE_TTL - 1
            self.assertEqual(rpc("Player.GetActivePlayers"), [])
            self.assertEqual(rpc("Player.GetItem")["item"]["type"], "unknown")
            self.assertEqual(rpc("Player.GetProperties", properties=["percentage", "canseek", "speed"]),
                             {"percentage": 0, "canseek": False, "speed": 0})
            self.assertEqual(rpc("Application.GetProperties", properties=["volume"]), {"volume": 47})
            bridge.update_tv_state(fields)
            self.assertEqual(rpc("Player.GetActivePlayers"),
                             [{"playerid": 0, "playertype": "internal", "type": "audio"}])

    def test_expired_tv_state_discards_the_tube_queue_identity(self):
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None):
            bridge.update_tv_state({"page": "tube", "playing": False, "queueId": "q-test", "position": 1})
            self.assertEqual(bridge.tv_state_snapshot()["queueId"], "q-test")
            bridge.tv_state_seen = bridge.time.monotonic() - bridge.TV_STATE_TTL - 1
            self.assertEqual(bridge.tv_state_snapshot()["queueId"], "")

    def test_music_and_video_info_labels_follow_playback_state(self):
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None):
            bridge.update_tv_state({
                "page": "tube", "mediaType": "audio", "playing": True, "title": "Skladba",
                "item": {"title": "Skladba", "type": "song", "artist": ["Jeden", "Druhý"],
                         "album": "Seznam", "thumb": "https://example.com/cover.jpg"},
            })
            labels = ["MusicPlayer.Title", "MusicPlayer.Artist", "MusicPlayer.Album", "musicplayer.cover",
                      "VideoPlayer.Cover", "Unknown.Label"]
            def get():
                return bridge.handle_jsonrpc_one({"id": 1, "method": "XBMC.GetInfoLabels",
                                                  "params": {"labels": labels}})["result"]
            result = get()
            self.assertEqual(result["MusicPlayer.Title"], "Skladba")
            self.assertEqual(result["MusicPlayer.Artist"], "Jeden / Druhý")
            self.assertEqual(result["MusicPlayer.Album"], "Seznam")
            self.assertEqual(result["musicplayer.cover"], bridge.kodi_image_uri("https://example.com/cover.jpg"))
            self.assertEqual(result["VideoPlayer.Cover"], "")
            self.assertEqual(result["Unknown.Label"], "")
            bridge.update_tv_state({"page": "play", "playing": True, "title": "Film",
                                    "item": {"title": "Film", "type": "movie",
                                             "poster": "https://example.com/poster.jpg"}})
            result = get()
            self.assertEqual(result["MusicPlayer.Title"], "")
            self.assertEqual(result["musicplayer.cover"], "")
            self.assertEqual(result["VideoPlayer.Cover"], bridge.kodi_image_uri("https://example.com/poster.jpg"))
            bridge.tv_state_seen = bridge.time.monotonic() - bridge.TV_STATE_TTL - 1
            self.assertEqual(get()["VideoPlayer.Cover"], "")

    def test_tubehaus_current_clip_uses_its_own_thumbnail(self):
        thumb = "https://i.ytimg.com/vi/abcdefghi01/mqdefault.jpg"
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None), \
                patch.object(bridge, "csfd_poster_for_title", return_value="https://example.com/unrelated.jpg") as lookup:
            bridge.update_tv_state({"page": "tube", "mediaType": "video", "playing": True, "title": "Phone clip",
                                    "item": {"title": "Phone clip", "type": "musicvideo", "thumb": thumb}})
            reply = bridge.handle_jsonrpc_one({"id": 1, "method": "Player.GetItem", "params": {"playerid": 1}})
            playing = reply["result"]["item"]
            self.assertEqual(playing["label"], "Phone clip")
            self.assertEqual(playing["thumbnail"], bridge.kodi_image_uri(thumb))
            self.assertEqual(playing["art"]["fanart"], playing["thumbnail"])
            lookup.assert_not_called()

    def test_web_remote_only_marks_a_recently_reported_tv_connected(self):
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None):
            self.assertFalse(bridge.tv_state_snapshot()["connected"])
            bridge.update_tv_state({"page": "tube", "mediaType": "video", "playing": True, "title": "Klip"})
            self.assertTrue(bridge.tv_state_snapshot()["connected"])
            bridge.tv_state_seen = bridge.time.monotonic() - bridge.TV_STATE_TTL - 1
            expired = bridge.tv_state_snapshot()
            self.assertFalse(expired["connected"])
            self.assertEqual((expired["title"], expired["playing"]), ("", False))

    def test_tubehaus_loading_item_supplies_metadata_without_claiming_playback(self):
        thumb = "https://i.ytimg.com/vi/abcdefghi01/mqdefault.jpg"
        with (patch.object(bridge, "tv_state", {}),
              patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "csfd_poster_for_title") as unrelated):
            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})["result"]

            for kind, pid, item_type, label in (
                ("audio", 0, "song", "Skladba z telefonu"),
                ("video", 1, "musicvideo", "Klip z telefonu"),
            ):
                base = {"page": "tube", "mediaType": kind, "playing": False,
                        "title": "", "item": None, "tubeQueueSession": "queue-42-1",
                        "time": 17, "duration": 180}
                loading = {"type": item_type, "title": label, "artist": ["Interpret"],
                           "thumb": thumb, "duration": 55}
                bridge.update_tv_state(dict(base, tubeLoadingItem=loading))
                playing = rpc("Player.GetItem", playerid=pid)["item"]
                self.assertEqual((playing["title"], playing["type"], playing["thumbnail"]),
                                 (label, item_type, bridge.kodi_image_uri(thumb)))
                title = "MusicPlayer.Title" if pid == 0 else "VideoPlayer.Title"
                cover = "MusicPlayer.Cover" if pid == 0 else "VideoPlayer.Cover"
                self.assertEqual(rpc("XBMC.GetInfoLabels", labels=[title, cover]),
                                 {title: label, cover: bridge.kodi_image_uri(thumb)})
                def timeline():
                    return rpc("Player.GetProperties", playerid=pid,
                               properties=["speed", "canseek", "time", "totaltime", "percentage"])

                self.assertEqual(timeline(), {"speed": 0, "canseek": False, "percentage": 0,
                                              "time": bridge.kodi_time_obj(0), "totaltime": bridge.kodi_time_obj(55)})
                bridge.update_tv_state(dict(base, playing=True, item=loading, time=8, duration=60))
                self.assertEqual(timeline(), {"speed": 1, "canseek": True, "percentage": 13.33,
                                              "time": bridge.kodi_time_obj(8), "totaltime": bridge.kodi_time_obj(60)})
                bridge.update_tv_state(base)
                self.assertEqual(timeline()["totaltime"], bridge.kodi_time_obj(0))
                self.assertNotIn("thumbnail", rpc("Player.GetItem", playerid=pid)["item"])
                self.assertEqual(rpc("XBMC.GetInfoLabels", labels=[cover]), {cover: ""})

                for invalid in (True, "55", -1, float("inf")):
                    bridge.update_tv_state(dict(base, tubeLoadingItem=dict(loading, duration=invalid)))
                    self.assertEqual(timeline()["totaltime"], bridge.kodi_time_obj(0))

                bridge.update_tv_state(dict(base, tubeLoadingItem=loading))
                bridge.tv_state_seen = bridge.time.monotonic() - bridge.TV_STATE_TTL - 1
                self.assertEqual(rpc("XBMC.GetInfoLabels", labels=[cover]), {cover: ""})
                self.assertEqual(timeline()["totaltime"], bridge.kodi_time_obj(0))
            unrelated.assert_not_called()

    def test_kodi_now_playing_uses_the_same_artwork_for_item_and_cover(self):
        fallback = "https://art.test/csfd.jpg"
        fanart = "https://art.test/background.jpg"
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "csfd_poster_for_title", return_value=fallback) as lookup):
            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})["result"]

            for state, expected in (({"page": "play", "type": "episode", "title": "Film", "showtitle": "Seriál"}, fallback),
                                    ({"page": "tube", "type": "musicvideo", "title": "Klip", "fanart": fanart}, fanart)):
                item_state = {k: v for k, v in state.items() if k != "page"}
                bridge.update_tv_state({"page": state["page"], "playing": True, "mediaType": "video",
                                        "title": state["title"], "item": item_state})
                rpc("XBMC.GetInfoLabels", labels=["VideoPlayer.Title"])
                self.assertEqual(lookup.call_count, 0)
                item = rpc("Player.GetItem", playerid=1)["item"]
                cover = rpc("XBMC.GetInfoLabels", labels=["VideoPlayer.Cover"])["VideoPlayer.Cover"]
                self.assertEqual(cover, bridge.kodi_image_uri(expected))
                self.assertEqual(item["thumbnail"], cover)
                self.assertEqual(item["art"]["fanart"], cover)
                if state["page"] == "play":
                    self.assertEqual(lookup.call_count, 2)
                    self.assertEqual(lookup.call_args.args, ("Seriál",))
                    lookup.reset_mock()
            lookup.assert_not_called()

    def test_delayed_reads_for_the_previous_player_do_not_return_the_new_player(self):
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None):
            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})

            for player_id, page, media_type, item_type in ((0, "tube", "audio", "song"), (1, "play", "video", "movie")):
                item = {"type": item_type, "title": "Aktuální položka", "poster": "https://art.test/poster.jpg"}
                bridge.update_tv_state({"page": page, "mediaType": media_type, "playing": True, "item": item})
                for method in ("Player.GetItem", "Player.GetProperties"):
                    self.assertEqual(rpc(method, playerid=1 - player_id)["error"]["code"], -32100)
                    self.assertEqual(rpc(method, playerid="0")["error"]["code"], -32602)
                    self.assertIn("result", rpc(method, playerid=player_id))
                    self.assertIn("result", rpc(method))
                self.assertEqual(rpc("Player.GetItem", playerid=player_id)["result"]["item"]["type"], item_type)

    def test_iptv_artwork_exposes_playlist_logos_and_serves_png_fallback_without_an_upstream(self):
        channels = [
            {"num": 1, "name": "Sport", "key": "sport", "epg": "sport", "logo": "https://example.test/sport.png"},
            {"num": 2, "name": "News", "key": "news", "epg": "news", "logo": ""},
        ]
        with (patch.object(bridge, "load_lan_channels", return_value=channels),
              patch.object(bridge, "load_lan_epg", return_value={}),
              patch.object(bridge, "fetch_cached_image") as fetch,
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                def rpc(method, **params):
                    return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})["result"]

                pvr = rpc("PVR.GetChannels")["channels"]
                files = rpc("Files.GetDirectory", directory="tizen://dir/iptv")["files"]
                self.assertEqual(pvr[0]["icon"], files[0]["art"]["icon"])
                self.assertRegex(bridge.decode_kodi_image_path(pvr[0]["icon"]), r"^tizen://channel-art/1-[0-9a-f]{8}[.]png$")
                self.assertEqual(pvr[1]["icon"], files[1]["art"]["icon"])
                self.assertEqual(pvr[1]["thumbnail"], files[1]["thumbnail"])
                route = rpc("Files.PrepareDownload", path=pvr[1]["icon"])["details"]["path"]
                with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/" + route, timeout=2) as response:
                    self.assertEqual(response.headers.get_content_type(), "image/png")
                    png = response.read()
                    self.assertEqual(png[:8], b"\x89PNG\r\n\x1a\n")
                    self.assertEqual(png[16:24], b"\x00\x00\x00p\x00\x00\x00@")
                self.assertNotEqual(png, bridge.channel_badge_png("1"))
                fetch.assert_not_called()
            finally:
                server.shutdown()
                thread.join(2)

    def test_a_broken_playlist_logo_falls_back_temporarily_then_recovers(self):
        logo = "https://example.test/station.png"
        channels = [{"num": 5, "name": "News", "key": "news", "epg": "news", "logo": logo}]
        with (patch.object(bridge, "load_lan_channels", return_value=channels),
              patch.object(bridge, "load_lan_epg", return_value={}),
              patch.object(bridge, "fetch_cached_image", side_effect=[(None, "", 0), (b"image-data", "image/png", 86400)]) as fetch,
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                def rpc(method, **params):
                    return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})["result"]

                art = rpc("PVR.GetChannels")["channels"][0]["icon"]
                route = rpc("Files.PrepareDownload", path=art)["details"]["path"]
                url = f"http://127.0.0.1:{server.server_port}/" + route
                with urllib.request.urlopen(url, timeout=2) as response:
                    self.assertEqual(response.read(), bridge.channel_badge_png("5"))
                    self.assertEqual(response.headers.get("Cache-Control"), "public, max-age=300")
                with urllib.request.urlopen(url, timeout=2) as response:
                    self.assertEqual(response.read(), b"image-data")
                    self.assertEqual(response.headers.get("Cache-Control"), "public, max-age=86400")
                self.assertEqual([call.args[0] for call in fetch.call_args_list], [logo, logo])
                channels[0]["logo"] = "https://example.test/new.png"
                self.assertNotEqual(rpc("PVR.GetChannels")["channels"][0]["icon"], art)
                with urllib.request.urlopen(url, timeout=2) as response:
                    self.assertEqual(response.read(), bridge.channel_badge_png("5"))
                self.assertEqual(fetch.call_count, 2)
            finally:
                server.shutdown()
                thread.join(2)

    def test_channel_cache_reuses_parsed_playlist_until_the_file_is_replaced(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(bridge, "DATA_DIR", folder), \
                patch.object(bridge, "parse_m3u", wraps=bridge.parse_m3u) as parse:
            playlist = Path(folder, "ces.m3u")
            template = '#EXTM3U\n#EXTINF:-1,{name}\nhttps://stream.invalid/live.m3u8\n'
            playlist.write_text(template.format(name="News"))
            self.assertEqual(bridge.load_lan_channels()[0]["name"], "News")
            self.assertEqual(bridge.load_lan_channels()[0]["name"], "News")
            parse.assert_called_once()
            replacement = Path(folder, "new.m3u")
            replacement.write_text(template.format(name="Film"))
            replacement.replace(playlist)
            self.assertEqual(bridge.load_lan_channels()[0]["name"], "Film")
            self.assertEqual(parse.call_count, 2)

    def test_live_iptv_item_and_cover_reuse_the_exact_channel_artwork(self):
        channels = [
            {"num": 3, "name": "News", "key": "News.cz@SD", "epg": "News.cz", "logo": ""},
            {"num": 4, "name": "News", "key": "News.cz@HD", "epg": "News.cz", "logo": "https://art.test/news.png"},
        ]
        with (patch.object(bridge, "load_lan_channels", return_value=channels),
              patch.object(bridge, "load_lan_epg", return_value={}),
              patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None)):
            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})["result"]

            def playing(key, active=True):
                bridge.update_tv_state({"page": "iptv", "playing": active, "channelKey": key,
                                        "channel": "News", "title": "Evening programme"})

            def cover():
                return rpc("XBMC.GetInfoLabels", labels=["VideoPlayer.Cover"])["VideoPlayer.Cover"]

            pvr = rpc("PVR.GetChannels")["channels"]
            for i, channel in enumerate(channels):
                playing(channel["key"])
                item = rpc("Player.GetItem")["item"]
                self.assertEqual((item["type"], item["title"], item["id"]),
                                 ("channel", "Evening programme", channel["num"]))
                self.assertEqual(item["art"]["thumb"], pvr[i]["thumbnail"])
                self.assertEqual(item["thumbnail"], pvr[i]["icon"])
                self.assertEqual(cover(), pvr[i]["icon"])

            playing("OtherNews.custom")
            self.assertNotIn("art", rpc("Player.GetItem")["item"])
            self.assertEqual(cover(), "")
            playing(channels[1]["key"], active=False)
            self.assertEqual(rpc("Player.GetItem")["item"]["type"], "unknown")
            self.assertEqual(cover(), "")

    def test_missing_iptv_logos_use_bundled_category_or_generic_art(self):
        channels = [{"num": 1, "group": "News", "logo": ""}, {"num": 2, "group": "Local Category", "logo": ""}]
        with (patch.object(bridge, "load_lan_channels", return_value=channels),
              patch.object(bridge, "fetch_cached_image") as fetch):
            for channel, asset in zip(channels, ("news.png", "undefined.png")):
                route = bridge.CHANNEL_ART.fullmatch(bridge.decode_kodi_image_path(bridge.kodi_channel_art(channel)))
                data, ctype, _ = bridge.fetch_channel_art(route)
                self.assertEqual(data, Path(bridge.__file__).with_name("iptv-art").joinpath(asset).read_bytes())
                self.assertEqual(ctype, "image/png")
            fetch.assert_not_called()

    def test_iptv_fallback_art_url_updates_with_category_or_display_number(self):
        channel = {"num": 2, "pvrid": 42, "key": "custom", "logo": "", "group": "News"}
        with (patch.object(bridge, "load_lan_channels", return_value=[channel]),
              patch.object(bridge, "fetch_cached_image") as fetch):
            def route():
                return bridge.CHANNEL_ART.fullmatch(bridge.decode_kodi_image_path(bridge.kodi_channel_art(channel)))

            news = route()
            channel["num"] = 9
            self.assertEqual(route().group(), news.group(), "category art is independent of the displayed number")
            channel["group"] = "Sports"
            sports = route()
            self.assertEqual(news[1], sports[1])
            self.assertNotEqual(news[2], sports[2])
            self.assertEqual(bridge.fetch_channel_art(sports), (bridge.load_iptv_category_art("sports"), "image/png", 86400))
            self.assertEqual(bridge.fetch_channel_art(news)[2], 300)
            legacy = bridge.CHANNEL_ART.fullmatch("tizen://channel-art/42.png")
            self.assertEqual(bridge.fetch_channel_art(legacy)[0], bridge.load_iptv_category_art("sports"))

            channel["group"] = ""
            badge = route()
            channel["num"] = 15
            updated = route()
            self.assertEqual(badge[1], updated[1])
            self.assertNotEqual(badge[2], updated[2])
            self.assertEqual(bridge.fetch_channel_art(updated), (bridge.channel_badge_png("15"), "image/png", 86400))
            fetch.assert_not_called()

    def test_exact_station_art_works_offline_and_after_remote_raster_fails(self):
        channels = bridge.parse_m3u(
            '#EXTM3U\n#EXTINF:-1 tvg-id="DisneyJunior.cz@SD" group-title="Kids" '
            'tvg-logo="https://art.test/brand.SVG?ref=epg",Disney Junior\nhttps://streams.test/sd\n'
            '#EXTINF:-1 tvg-id="DisneyJunior.cz@HD" group-title="Kids" '
            'tvg-logo="https://art.test/brand.png",Disney Junior\nhttps://streams.test/hd\n'
        )
        image = (Path(bridge.__file__).resolve().parents[1] / "Kodi" / "plugin.video.iptv_er" /
                 "resources" / "media" / "stations" / "DisneyJunior.cz.png").read_bytes()
        with (patch.object(bridge, "load_lan_channels", return_value=channels),
              patch.object(bridge, "fetch_cached_image", return_value=(None, "", 0)) as fetch):
            sd, hd = [bridge.CHANNEL_ART.fullmatch(bridge.decode_kodi_image_path(bridge.kodi_channel_art(ch)))
                      for ch in channels]
            self.assertEqual(bridge.fetch_channel_art(sd), (image, "image/png", 86400))
            fetch.assert_not_called()
            self.assertEqual(bridge.fetch_channel_art(hd), (image, "image/png", 300))
            fetch.assert_called_once_with("https://art.test/brand.png", timeout=3)
            channels[0] = dict(channels[0], base="Other.cz", id="Other.cz", key="Other.cz", logo="")
            new_route = bridge.CHANNEL_ART.fullmatch(bridge.decode_kodi_image_path(bridge.kodi_channel_art(channels[0])))
            self.assertNotEqual(sd[2], new_route[2])
            self.assertEqual(bridge.fetch_channel_art(new_route)[0], bridge.load_iptv_category_art("kids"))

    def test_concurrent_image_requests_share_one_download_without_blocking_other_logos(self):
        logo = "https://art.test/station.png"
        other = "https://art.test/other.png"
        entered, follower, release = threading.Event(), threading.Event(), threading.Event()

        class ObservableFuture(Future):
            def result(self, timeout=None):
                follower.set()
                return super().result(timeout)

        def response(request, timeout):
            url = request.full_url
            if url == logo:
                if entered.is_set():
                    follower.set()
                entered.set()
                if not release.wait(4):
                    raise TimeoutError("image fixture was not released")
            data = io.BytesIO(b"image-one" if url == logo else b"image-two")
            data.headers = {"Content-Type": "image/png"}
            return data

        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, "DATA_DIR", folder),
              patch.object(bridge, "Future", ObservableFuture),
              patch.object(bridge.urllib.request, "urlopen", side_effect=response) as upstream,
              ThreadPoolExecutor(max_workers=3) as workers):
            first = workers.submit(bridge.fetch_cached_image, logo)
            try:
                self.assertTrue(entered.wait(2))
                same = workers.submit(bridge.fetch_cached_image, logo)
                self.assertTrue(follower.wait(2))
                another = workers.submit(bridge.fetch_cached_image, other)
                self.assertEqual(another.result(timeout=2), (b"image-two", "image/png", 86400))
            finally:
                release.set()
            self.assertEqual(first.result(timeout=2), (b"image-one", "image/png", 86400))
            self.assertEqual(same.result(timeout=2), (b"image-one", "image/png", 86400))
            self.assertEqual(bridge.fetch_cached_image(logo), (b"image-one", "image/png", 86400))
            self.assertEqual([call.args[0].full_url for call in upstream.call_args_list], [logo, other])

    def test_saturated_image_downloads_leave_cached_art_and_core_controls_available(self):
        logo = "https://art.test/slow.png"
        cached_logo = "https://art.test/cached.png"
        channels = [{"num": 1, "name": "News", "key": "news", "logo": logo, "group": "News"}]
        slots = threading.BoundedSemaphore(1)
        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, "DATA_DIR", folder),
              patch.object(bridge, "load_lan_channels", return_value=channels),
              patch.object(bridge, "image_download_slots", slots),
              patch.object(bridge.urllib.request, "urlopen") as upstream):
            cached_png = bridge.channel_badge_png("9")
            response = io.BytesIO(cached_png)
            response.headers = {"Content-Type": "image/png"}
            upstream.return_value = response
            self.assertEqual(bridge.fetch_cached_image(cached_logo), (cached_png, "image/png", 86400))
            upstream.reset_mock()
            with slots:
                route = bridge.CHANNEL_ART.fullmatch(bridge.decode_kodi_image_path(bridge.kodi_channel_art(channels[0])))
                art, mime, max_age = bridge.fetch_channel_art(route)
                self.assertEqual((mime, max_age), ("image/png", 300))
                self.assertEqual(art, bridge.load_iptv_category_art("news"))
                self.assertEqual(bridge.fetch_cached_image(cached_logo), (cached_png, "image/png", 86400))
                self.assertEqual(bridge.handle_jsonrpc_one({"id": 1, "method": "JSONRPC.Ping"})["result"], "pong")
                upstream.assert_not_called()
            response = io.BytesIO(cached_png)
            response.headers = {"Content-Type": "image/png"}
            upstream.return_value = response
            self.assertEqual(bridge.fetch_channel_art(route), (cached_png, "image/png", 86400))
            upstream.assert_called_once()

    def test_saturated_image_download_replies_retryable_and_recovers(self):
        logo = "https://art.test/poster.png"
        slots = threading.BoundedSemaphore(1)
        local_open = urllib.request.urlopen
        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, "DATA_DIR", folder),
              patch.object(bridge, "image_download_slots", slots),
              patch.object(bridge, "image_fetch_inflight", {}),
              patch.object(bridge, "image_fetch_retry_until", {}),
              patch.object(bridge.urllib.request, "urlopen") as upstream,
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            self.addCleanup(runner.join, 2)
            self.addCleanup(server.shutdown)
            base = f"http://127.0.0.1:{server.server_port}"
            path = "/image/" + urllib.parse.quote(logo, safe="")
            with slots:
                with self.assertRaises(urllib.error.HTTPError) as failed:
                    local_open(base + path, timeout=2)
                with failed.exception as error:
                    self.assertEqual(error.code, 503)
                    self.assertEqual(error.headers.get("Retry-After"), "1")
                    self.assertIn("no-store", error.headers.get("Cache-Control", ""))
                with local_open(base + "/health", timeout=2) as response:
                    self.assertEqual(response.status, 200)
                stale_logo = "https://art.test/stale.png"
                data_path, meta_path = bridge.image_cache_paths(os.path.join(folder, "img_cache"), stale_logo)
                Path(data_path).parent.mkdir(parents=True, exist_ok=True)
                Path(data_path).write_bytes(b"stale")
                Path(meta_path).write_text("image/png")
                expired_at = bridge.time.time() - bridge.IMAGE_FRESH_AGE - 1
                os.utime(data_path, (expired_at, expired_at))
                with local_open(base + "/image/" + urllib.parse.quote(stale_logo, safe=""), timeout=2) as cached:
                    self.assertEqual((cached.status, cached.read()), (200, b"stale"))
                    self.assertIn("max-age=300", cached.headers["Cache-Control"])
                upstream.assert_not_called()

            # Mock only the provider; keep the HTTP client above connected to the local server.
            response = io.BytesIO(b"artwork")
            response.headers = {"Content-Type": "image/png"}
            upstream.return_value = response
            with local_open(base + path, timeout=2) as result:
                self.assertEqual((result.status, result.read()), (200, b"artwork"))
            upstream.assert_called_once()

    def test_oversized_logo_uses_stale_or_fallback_and_bounded_reads(self):
        logo = "https://art.test/oversized.png"
        channel = {"num": 6, "group": "News", "logo": logo}
        small = b"valid-png", b"image/png"
        read_sizes = []

        class Response(io.BytesIO):
            headers = {"Content-Type": "image/png"}
            def read(self, size=-1):
                read_sizes.append(size)
                return super().read(size)

        def download(request, timeout):
            return Response(b"x" * 17)

        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, "DATA_DIR", folder),
              patch.object(bridge, "IMAGE_MAX_BYTES", 16, create=True),
              patch.object(bridge, "load_lan_channels", return_value=[channel]),
              patch.object(bridge.urllib.request, "urlopen", side_effect=download)):
            route = bridge.CHANNEL_ART.fullmatch(bridge.decode_kodi_image_path(bridge.kodi_channel_art(channel)))
            self.assertEqual(bridge.fetch_channel_art(route), (bridge.load_iptv_category_art("news"), "image/png", 300))
            self.assertEqual(read_sizes, [17])
            self.assertFalse(list(Path(folder).rglob("*.bin")))
            self.assertEqual(bridge.handle_jsonrpc_one({"id": 1, "method": "JSONRPC.Ping"})["result"], "pong")

            data_path, meta_path = bridge.image_cache_paths(os.path.join(folder, "img_cache"), logo)
            Path(data_path).parent.mkdir(parents=True, exist_ok=True)
            Path(data_path).write_bytes(small[0])
            Path(meta_path).write_bytes(small[1])
            expired_at = bridge.time.time() - 8 * 86400
            os.utime(data_path, (expired_at, expired_at))
            self.assertEqual(bridge.fetch_channel_art(route), (small[0], "image/png", 300))
            self.assertEqual(Path(data_path).read_bytes(), small[0])
            Path(data_path).write_bytes(b"x" * 16)
            self.assertEqual(bridge.read_cached_image(data_path, meta_path), (b"x" * 16, "image/png", 86400))
            Path(data_path).write_bytes(b"x" * 17)
            self.assertEqual(bridge.read_cached_image(data_path, meta_path), (None, "", 0))

    def test_unavailable_logo_waits_before_retry_and_does_not_delay_other_art(self):
        broken, healthy = "https://art.test/unavailable.png", "https://art.test/available.png"
        channels = [{"num": n, "logo": url, "group": "News"} for n, url in enumerate((broken, healthy), 1)]
        now = [1000]
        logo = bridge.channel_badge_png("8")

        def download(request, timeout):
            if request.full_url == broken and now[0] < 1030:
                raise OSError("unavailable")
            image = io.BytesIO(logo)
            image.headers = {"Content-Type": "image/png"}
            return image

        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, "DATA_DIR", folder),
              patch.object(bridge, "load_lan_channels", return_value=channels),
              patch.object(bridge.time, "monotonic", side_effect=lambda: now[0]),
              patch.object(bridge.urllib.request, "urlopen", side_effect=download) as upstream):
            routes = [bridge.CHANNEL_ART.fullmatch(bridge.decode_kodi_image_path(bridge.kodi_channel_art(ch)))
                      for ch in channels]
            fallback = (bridge.load_iptv_category_art("news"), "image/png", 300)
            self.assertEqual(bridge.fetch_channel_art(routes[0]), fallback)
            for _ in range(4):
                self.assertEqual(bridge.fetch_channel_art(routes[0]), fallback)
            self.assertEqual(bridge.fetch_channel_art(routes[1]), (logo, "image/png", 86400))
            self.assertEqual([c.args[0].full_url for c in upstream.call_args_list], [broken, healthy])
            now[0] += 30
            self.assertEqual(bridge.fetch_channel_art(routes[0]), (logo, "image/png", 86400))
            self.assertEqual([c.args[0].full_url for c in upstream.call_args_list], [broken, healthy, broken])

    def test_expired_logo_uses_short_lived_last_good_image_until_provider_recovers(self):
        logo = "https://art.test/flaky.png"
        channel = {"num": 6, "group": "News", "logo": logo}
        original, replacement = bridge.channel_badge_png("6"), bridge.channel_badge_png("7")

        def response(data, ctype="image/png"):
            image = io.BytesIO(data)
            image.headers = {"Content-Type": ctype}
            return image

        now = [1000]
        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, "DATA_DIR", folder),
              patch.object(bridge, "load_lan_channels", return_value=[channel]),
              patch.object(bridge.time, "monotonic", side_effect=lambda: now[0]),
              patch.object(bridge.urllib.request, "urlopen", side_effect=[
                  response(original), OSError("offline"), response(b"Error", "text/html"), response(replacement)
              ]) as upstream):
            route = bridge.CHANNEL_ART.fullmatch(bridge.decode_kodi_image_path(bridge.kodi_channel_art(channel)))
            self.assertEqual(bridge.fetch_channel_art(route), (original, "image/png", 86400))
            cached, = Path(folder, "img_cache").glob("*.bin")
            expired_at = bridge.time.time() - 8 * 86400
            os.utime(cached, (expired_at, expired_at))
            self.assertEqual(bridge.fetch_channel_art(route), (original, "image/png", 300))
            now[0] += 30
            self.assertEqual(bridge.fetch_channel_art(route), (original, "image/png", 300))
            self.assertEqual(cached.read_bytes(), original)
            now[0] += 30
            self.assertEqual(bridge.fetch_channel_art(route), (replacement, "image/png", 86400))
            self.assertEqual(bridge.fetch_channel_art(route), (replacement, "image/png", 86400))
            self.assertEqual(upstream.call_count, 4)

    def test_relative_track_command_keeps_a_fixed_index_for_older_tv_and_adds_step_for_newer_tv(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", [])):
            fields = {"page": "play", "playing": True, "tracks": {
                "audiostreams": [{"index": 1}, {"index": 3}, {"index": 5}], "currentaudiostream": {"index": 5},
            }}

            def next_audio():
                return bridge.handle_jsonrpc_one({"id": 1, "method": "Player.SetAudioStream",
                                                  "params": {"playerid": 1, "stream": "next"}})["result"]

            bridge.update_tv_state(fields)
            self.assertEqual(next_audio(), "OK")
            self.assertEqual(bridge.tv_cmds[-1]["index"], 1)
            self.assertNotIn("step", bridge.tv_cmds[-1])
            bridge.update_tv_state(dict(fields, trackSession="1700000000000-5"))
            self.assertEqual(next_audio(), "OK")
            self.assertEqual(bridge.tv_cmds[-1]["index"], 1)
            self.assertEqual(bridge.tv_cmds[-1]["step"], "next")
            self.assertEqual(bridge.tv_cmds[-1]["trackSession"], "1700000000000-5")

    def test_track_controls_check_player_id_and_keep_the_playback_session(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", [])):
            bridge.update_tv_state({"page": "play", "playing": True, "playSession": "play-100-3",
                                    "tracks": {"audiostreams": [{"index": 1}], "subtitles": [{"index": 5}]}})

            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})

            for method, params in (("Player.SetAudioStream", {"stream": 1}), ("Player.SetSubtitle", {"subtitle": "on"})):
                before = len(bridge.tv_cmds)
                self.assertEqual(rpc(method, playerid=0, **params)["error"]["code"], -32100)
                self.assertEqual(rpc(method, playerid=True, **params)["error"]["code"], -32602)
                self.assertEqual(len(bridge.tv_cmds), before)
                self.assertEqual(rpc(method, playerid=1, **params)["result"], "OK")
                command = bridge.tv_cmds[-1]
                self.assertEqual((command["action"], command["playerId"], command["playSession"]), ("track", 1, "play-100-3"))
                self.assertEqual(rpc(method, **params)["result"], "OK")
                self.assertNotIn("playerId", bridge.tv_cmds[-1])

    def test_yatse_transport_does_not_send_music_commands_to_a_video_player(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", []), patch.object(bridge, "pending_pause", None),
              patch.object(bridge, "pending_seek", None)):
            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})

            methods = {"Player.PlayPause": {"play": False}, "Player.Stop": {},
                       "Player.Seek": {"value": 12}, "Player.GoTo": {"to": "next"}}
            for page, media_type, player_id in (("tube", "audio", 0), ("iptv", "video", 1), ("play", "video", 1)):
                bridge.update_tv_state({"page": page, "mediaType": media_type, "playing": True, "duration": 120})
                before = len(bridge.tv_cmds)
                for method, args in methods.items():
                    with self.subTest(page=page, method=method):
                        self.assertEqual(rpc(method, playerid=1 - player_id, **args)["error"]["code"], -32100)
                self.assertEqual(len(bridge.tv_cmds), before)

                for method, args in methods.items():
                    if page == "iptv" and method == "Player.Seek":
                        continue
                    self.assertIn("result", rpc(method, playerid=player_id, **args))
                    self.assertEqual(bridge.tv_cmds[-1]["playerId"], player_id)
            self.assertEqual(rpc("Player.Stop")["result"], "OK")
            self.assertNotIn("playerId", bridge.tv_cmds[-1])

    def test_remote_stop_targets_the_reported_playback(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", [])):
            stops = (("Player.Stop", {"playerid": 1}),
                     ("Input.ExecuteAction", {"action": "stop"}),
                     ("Input.ButtonEvent", {"button": "stop"}))
            scenarios = (
                ({"page": "play", "playing": True, "duration": 0, "playSession": "play-100-1"},
                 {"playSession": "play-100-1"}),
                ({"page": "play", "playing": True, "duration": 120, "playSession": "play-100-2"},
                 {"playSession": "play-100-2"}),
                ({"page": "play", "playing": False, "playLoadingSession": "load-100-3", "playLoadingPaused": False},
                 {"playLoadingSession": "load-100-3"}),
                ({"page": "tube", "mediaType": "video", "playing": True, "playSession": "tube-100-4",
                  "tubeQueueSession": "queue-100-1"}, {"queueSession": "queue-100-1"}),
                ({"page": "iptv", "playing": True, "channel": "First", "playSession": "iptv-100-1"},
                 {"playSession": "iptv-100-1"}),
                ({"page": "iptv", "playing": False, "channel": "Second", "iptvConnecting": True,
                  "playSession": "iptv-100-2"}, {"playSession": "iptv-100-2"}),
                ({"page": "iptv", "playing": True}, {}),
                ({"page": "play", "playing": True}, {}),
            )
            for state, expected in scenarios:
                bridge.update_tv_state(state)
                for method, params in stops:
                    with self.subTest(state=state, method=method):
                        result = bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})
                        self.assertEqual(result["result"], "OK")
                        command = bridge.tv_cmds[-1]
                        self.assertEqual((command["action"], command["code"]), ("key", 413))
                        self.assertEqual({key: command[key] for key in
                                          ("playSession", "queueSession", "playLoadingSession") if key in command},
                                         expected)

    def test_iptv_stop_can_cancel_a_remote_tune_before_the_tv_reports_it(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", []), patch.object(bridge, "tv_cmd_seq", 0),
              patch.object(bridge, "pending_pause", None)):
            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})["result"]

            bridge.update_tv_state({"page": "iptv", "playing": True, "playSession": "iptv-100-1", "commandSeq": 0})
            self.assertEqual(rpc("Player.PlayPause", playerid=1, play=False), {"speed": 0})
            self.assertIsNone(bridge.pending_pause, "the IPTV session does not add pause support")
            switch = bridge.push_tv_cmd({"action": "tune", "key": "Second"})
            self.assertEqual(rpc("Player.Stop", playerid=1), "OK")
            self.assertNotIn("playSession", bridge.tv_cmds[-1], "a pending remote tune can still be stopped")
            bridge.update_tv_state({"page": "iptv", "playing": True, "iptvTunePending": True,
                                    "playSession": "iptv-100-1", "commandSeq": switch["seq"]})
            self.assertEqual(rpc("Player.Stop", playerid=1), "OK")
            self.assertNotIn("playSession", bridge.tv_cmds[-1], "the TV may be waiting for a playlist")
            bridge.update_tv_state({"page": "iptv", "playing": False, "iptvConnecting": True,
                                    "channel": "Second", "playSession": "iptv-100-2", "commandSeq": switch["seq"]})
            self.assertEqual(rpc("Player.Stop", playerid=1), "OK")
            self.assertEqual(bridge.tv_cmds[-1]["playSession"], "iptv-100-2")

    def test_queue_navigation_is_scoped_to_the_reported_tube_queue(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", [])):
            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})

            state = {"page": "tube", "mediaType": "audio", "playing": True,
                     "tubeQueueSession": "queue-100-1", "tubeQueuePaused": False}
            bridge.update_tv_state(state)
            for target in ("next", "next", "previous", 2):
                self.assertEqual(rpc("Player.GoTo", playerid=0, to=target)["result"], "OK")
                self.assertEqual(bridge.tv_cmds[-1]["queueSession"], "queue-100-1")
            for method, params in (("Input.ExecuteAction", {"action": "skipnext"}),
                                   ("Input.ButtonEvent", {"button": "skipprevious"})):
                self.assertEqual(rpc(method, **params)["result"], "OK")
                self.assertEqual(bridge.tv_cmds[-1]["queueSession"], "queue-100-1")
            for action in ("play", "pause", "stop", "fastforward", "rewind"):
                self.assertEqual(rpc("Input.ExecuteAction", action=action)["result"], "OK")
                self.assertEqual(bridge.tv_cmds[-1]["queueSession"], "queue-100-1")
            self.assertEqual(rpc("Player.Stop", playerid=0)["result"], "OK")
            self.assertEqual(bridge.tv_cmds[-1]["queueSession"], "queue-100-1")

            with patch.object(bridge, "tube_queue_sessions", {"saved": (["song"] * 501, "music")}):
                saved = dict(state, queueId="saved", tubeQueueJump=True)
                bridge.update_tv_state(saved)
                self.assertEqual(rpc("Player.GoTo", playerid=0, to=1)["result"], "OK")
                self.assertEqual(bridge.tv_cmds[-1]["queueSession"], "queue-100-1")
                with patch.object(bridge, "resolve_tube_queue_block", return_value={"action": "tube_play", "continuation": True}):
                    bridge.update_tv_state(dict(saved, tubeQueueJump=False, position=0))
                    self.assertEqual(rpc("Player.GoTo", playerid=0, to=500)["result"], "OK")
                    self.assertEqual(bridge.tv_cmds[-1]["queueSession"], "queue-100-1")

            # Older TV versions have no queue session and retain their existing commands.
            bridge.update_tv_state(dict(state, tubeQueueSession=""))
            self.assertEqual(rpc("Player.GoTo", playerid=0, to="next")["result"], "OK")
            self.assertNotIn("queueSession", bridge.tv_cmds[-1])

    def test_rapid_play_pause_replies_follow_pending_intent_until_tv_acknowledges_it(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", []), patch.object(bridge, "pending_pause", None)):
            base = {"page": "tube", "playing": True, "playSession": "tube-1"}

            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})["result"]

            bridge.update_tv_state(dict(base, paused=False))
            self.assertEqual(rpc("Player.PlayPause"), {"speed": 0})
            self.assertEqual(rpc("Player.PlayPause"), {"speed": 1})
            first, second = bridge.tv_cmds
            self.assertEqual([first["code"], second["code"]], [19, 415])
            self.assertEqual(first["playSession"], "tube-1")

            bridge.update_tv_state(dict(base, commandSeq=first["seq"], paused=True))
            self.assertEqual(rpc("Player.GetProperties", properties=["speed"]), {"speed": 1})
            bridge.update_tv_state(dict(base, commandSeq=second["seq"], paused=True))
            self.assertEqual(rpc("Player.GetProperties", properties=["speed"]), {"speed": 0})
            rpc("Player.PlayPause", play=True)
            bridge.update_tv_state(dict(base, playSession="tube-2", paused=True))
            self.assertEqual(rpc("Player.GetProperties", properties=["speed"]), {"speed": 0})

            bridge.update_tv_state({"page": "tube", "playing": True, "paused": False})
            self.assertEqual(rpc("Player.PlayPause"), {"speed": 0})
            self.assertEqual(bridge.tv_cmds[-1]["code"], 10252)

    def test_yatse_loading_fastforward_is_scoped(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", []), patch.object(bridge, "tv_cmd_seq", 0),
              patch.object(bridge, "pending_pause", None), patch.object(bridge, "pending_seek", None)):
            bridge.update_tv_state({"page": "play", "playing": False, "playLoadingSession": "load-100-1",
                                    "playLoadingPaused": False})
            for method, field, value, code in (("Input.ExecuteAction", "action", "fastforward", 417),
                                                ("Input.ButtonEvent", "button", "rewind", 412)):
                result = bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": {field: value}})
                self.assertEqual(result["result"], "OK")
                self.assertEqual((bridge.tv_cmds[-1]["code"], bridge.tv_cmds[-1]["playLoadingSession"]),
                                 (code, "load-100-1"))
            bridge.update_tv_state({"page": "play", "playing": True, "playSession": "play-100-2"})
            bridge.handle_jsonrpc_one({"id": 1, "method": "Input.ExecuteAction", "params": {"action": "fastforward"}})
            self.assertNotIn("playLoadingSession", bridge.tv_cmds[-1])

    def test_yatse_controls_follow_automatic_search_session(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", []), patch.object(bridge, "pending_pause", None)):
            state = {"page": "play", "playing": False, "paused": False, "title": "Series",
                     "playLoadingSession": "load-100-1", "playLoadingPaused": False}
            bridge.update_tv_state(state)

            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})["result"]

            self.assertEqual(rpc("Player.GetActivePlayers")[0]["playerid"], 1)
            self.assertEqual(rpc("Player.GetProperties", playerid=1, properties=["speed"])["speed"], 1)
            self.assertEqual(rpc("Player.PlayPause", playerid=1)["speed"], 0)
            self.assertEqual(rpc("Player.PlayPause", playerid=1)["speed"], 1)
            pause, play = bridge.tv_cmds
            self.assertEqual([pause["code"], play["code"]], [19, 415])
            self.assertEqual([pause["playLoadingSession"], play["playLoadingSession"]], ["load-100-1"] * 2)
            bridge.update_tv_state(dict(state, commandSeq=pause["seq"], paused=True, playLoadingPaused=True))
            self.assertEqual(rpc("Player.GetProperties", playerid=1, properties=["speed"])["speed"], 1)
            bridge.update_tv_state(dict(state, commandSeq=play["seq"]))
            self.assertIsNone(bridge.pending_pause)
            self.assertEqual(rpc("Player.Stop", playerid=1), "OK")
            self.assertEqual(bridge.tv_cmds[-1]["playLoadingSession"], "load-100-1")
            bridge.tv_state_seen = bridge.time.monotonic() - bridge.TV_STATE_TTL - 1
            self.assertEqual(rpc("Player.GetActivePlayers"), [])

    def test_invalid_loading_sessions_do_not_create_a_player(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "pending_pause", None)):
            for page, token, paused in (("iptv", "load-100-1", False),
                                        ("play", "invalid", False),
                                        ("play", "load-100-1", None)):
                with self.subTest(page=page, token=token, paused=paused):
                    bridge.update_tv_state({"page": page, "playing": False,
                                            "playLoadingSession": token, "playLoadingPaused": paused})
                    snapshot = bridge.tv_state_snapshot()
                    self.assertEqual(snapshot["playLoadingSession"], "")
                    self.assertIsNone(snapshot["playLoadingPaused"])
                    result = bridge.handle_jsonrpc_one({"id": 1, "method": "Player.GetActivePlayers"})
                    self.assertEqual(result["result"], [])

    def test_play_pause_toggles_remain_scoped_while_playback_prepares(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", []), patch.object(bridge, "pending_pause", None)):
            state = {"page": "play", "playing": True, "paused": False,
                     "playSession": "play-100-1", "duration": 0}
            bridge.update_tv_state(state)

            def toggle():
                return bridge.handle_jsonrpc_one({"id": 1, "method": "Player.PlayPause",
                                                 "params": {"playerid": 1}})["result"]["speed"]

            self.assertEqual(toggle(), 0)
            self.assertEqual(toggle(), 1)
            pause, play = bridge.tv_cmds
            self.assertEqual([pause["code"], play["code"]], [19, 415])
            self.assertEqual([pause["playSession"], play["playSession"]], ["play-100-1"] * 2)
            bridge.update_tv_state(dict(state, commandSeq=pause["seq"], paused=True))
            self.assertIs(bridge.tv_state_snapshot()["paused"], False)
            bridge.update_tv_state(dict(state, commandSeq=play["seq"], paused=False))
            self.assertIsNone(bridge.pending_pause)
            bridge.update_tv_state(dict(state, playSession="play-100-2", paused=False))
            self.assertIsNone(bridge.pending_pause)

    def test_tube_pause_toggles_remain_ordered_while_the_next_track_buffers(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", []), patch.object(bridge, "pending_pause", None)):
            state = {"page": "tube", "mediaType": "audio", "playing": True, "paused": False,
                     "playSession": "tube-first", "tubeQueueSession": "queue-100-1", "tubeQueuePaused": False}

            def toggle():
                return bridge.handle_jsonrpc_one({"id": 1, "method": "Player.PlayPause",
                                                  "params": {"playerid": 0}})["result"]["speed"]

            bridge.update_tv_state(state)
            self.assertEqual(toggle(), 0)
            loading = dict(state, playing=False, playSession="")
            bridge.update_tv_state(loading)
            self.assertEqual(toggle(), 1)
            pause, play = bridge.tv_cmds
            for command in (pause, play):
                self.assertEqual(command["queueSession"], "queue-100-1")
                self.assertNotIn("playSession", command)
            self.assertEqual([pause["code"], play["code"]], [19, 415])
            bridge.update_tv_state(dict(loading, commandSeq=pause["seq"], tubeQueuePaused=True))
            self.assertIs(bridge.tv_state_snapshot()["tubeQueuePaused"], False)
            bridge.update_tv_state(dict(loading, commandSeq=play["seq"], tubeQueuePaused=False))
            self.assertIsNone(bridge.pending_pause)
            bridge.update_tv_state(dict(loading, tubeQueuePaused=True))
            self.assertEqual(toggle(), 1)
            bridge.update_tv_state(dict(loading, tubeQueueSession="queue-100-2", tubeQueuePaused=True))
            self.assertIsNone(bridge.pending_pause)
            self.assertIs(bridge.tv_state_snapshot()["tubeQueuePaused"], True)

    def test_seek_stays_pending_during_player_preparation(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", []), patch.object(bridge, "pending_seek", None)):
            state = {"page": "play", "playing": True, "playSession": "play-100-1",
                     "duration": 120, "time": 0, "seekPending": False}
            bridge.update_tv_state(state)

            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})["result"]

            self.assertEqual(rpc("Player.Seek", playerid=1, value=25)["time"], bridge.kodi_time_obj(30))
            first = bridge.tv_cmds[-1]
            self.assertEqual((first["action"], first["sec"], first["playSession"]),
                             ("seek_sec", 30, "play-100-1"))
            bridge.update_tv_state(dict(state, commandSeq=first["seq"], seekPending=True, time=30))
            self.assertIsNotNone(bridge.pending_seek)
            self.assertEqual(rpc("Player.Seek", playerid=1, value="smallforward")["time"], bridge.kodi_time_obj(90))
            second = bridge.tv_cmds[-1]
            self.assertEqual(second["sec"], 90)
            bridge.update_tv_state(dict(state, commandSeq=second["seq"], seekPending=True, time=90))
            self.assertIsNotNone(bridge.pending_seek)
            bridge.update_tv_state(dict(state, commandSeq=second["seq"], seekPending=False, time=90))
            self.assertIsNone(bridge.pending_seek)

    def test_rapid_seek_uses_latest_target_until_applied_by_tv(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", [])):
            base = {"page": "tube", "playing": True, "playSession": "tube-1",
                    "duration": 500, "time": 30, "seekPending": False}

            def rpc(method, **params):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})["result"]

            with patch.object(bridge, "pending_seek", None):
                bridge.update_tv_state(base)
                for target in (90, 150):
                    result = rpc("Player.Seek", value="smallforward")
                    self.assertEqual(result["time"], bridge.kodi_time_obj(target))
                    self.assertEqual({key: bridge.tv_cmds[-1][key] for key in ("action", "sec", "playSession")},
                                     {"action": "seek_sec", "sec": target, "playSession": "tube-1"})

                first, second = bridge.tv_cmds
                for ack in (first, second):
                    bridge.update_tv_state(dict(base, commandSeq=ack["seq"], seekPending=True))
                    self.assertEqual(rpc("Player.GetProperties", properties=["time"]),
                                     {"time": bridge.kodi_time_obj(150)})
                bridge.update_tv_state(dict(base, commandSeq=second["seq"], time=148))
                self.assertEqual(rpc("Player.GetProperties", properties=["time"]),
                                 {"time": bridge.kodi_time_obj(148)})
                rpc("Player.Seek", value=50)
                bridge.update_tv_state(dict(base, playSession="tube-2", time=10))
                self.assertEqual(rpc("Player.GetProperties", properties=["time"]),
                                 {"time": bridge.kodi_time_obj(10)})

    def test_tube_loading_report_clears_previous_item_and_ignores_delayed_reports(self):
        with (patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_order", {}),
              patch.object(bridge, "tv_state_seen", None)):
            def report(sequence, **state):
                bridge.update_tv_state(dict(state, stateSession="tube-test", stateSeq=sequence))

            def rpc(method):
                return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": {}})["result"]

            first = {"page": "tube", "playing": True, "mediaType": "audio", "playSession": "tube-first",
                     "title": "First", "item": {"type": "song", "title": "First"}}
            loading = {"page": "tube", "playing": False, "mediaType": "audio", "playSession": "",
                       "title": "", "item": None}
            second = {"page": "tube", "playing": True, "mediaType": "audio", "playSession": "tube-second",
                      "title": "Second", "item": {"type": "song", "title": "Second"}}
            report(1, **first)
            self.assertEqual(rpc("Player.GetItem")["item"]["title"], "First")
            report(2, **loading)
            report(1, **first)
            self.assertEqual(rpc("Player.GetActivePlayers"), [])
            self.assertEqual(rpc("Player.GetItem")["item"]["type"], "unknown")
            report(3, **second)
            report(2, **loading)
            self.assertEqual(rpc("Player.GetItem")["item"]["title"], "Second")
            self.assertEqual(rpc("Player.GetActivePlayers")[0]["type"], "audio")

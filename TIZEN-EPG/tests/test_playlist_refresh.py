import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from email.utils import formatdate
from pathlib import Path
from unittest.mock import patch

import epg_server as bridge
from test_iptv_logos import m3u


def stations(*names):
    return m3u(*[(f"{name}.cz@SD", name, f"https://stream.invalid/{name}", "") for name in names]).encode()


def rpc(method, **params):
    return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})


class PlaylistRefreshTest(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(folder, "ces.m3u")
        config = {"cz": {"m3u": ["first", "second"], "epg": [],
                         "m3u_out": self.path.name, "epg_out": "epg.json", "missing_out": "missing.json"}}
        for adjustment in (patch.object(bridge, "SOURCES", config), patch.object(bridge, "DATA_DIR", folder),
                           patch.object(bridge, "status", {}), patch.object(bridge, "tv_cmds", [])):
            self.enterContext(adjustment)

    def test_manual_refresh_coalesces_with_running_guide_and_keeps_kodi_responsive(self):
        bridge.SOURCES["sk"] = {"epg": []}
        self.path.write_bytes(stations("Previous"))
        active = threading.Event()
        release = threading.Event()
        downloads = []

        def slow_source(lang, read_guide):
            downloads.append(lang)
            active.set()
            release.wait(3)
            return True

        with (patch.object(bridge, "last_manual_refresh", float("-inf")),
              patch.object(bridge, "update_lang", side_effect=slow_source),
              bridge.Server(("127.0.0.1", 0), bridge.Handler) as server):
            serving = threading.Thread(target=server.serve_forever, daemon=True)
            scheduled = threading.Thread(target=bridge.update_all, daemon=True)
            serving.start()
            scheduled.start()
            base = f"http://127.0.0.1:{server.server_port}"
            try:
                self.assertTrue(active.wait(1))
                for _ in range(3):
                    with urllib.request.urlopen(base + "/refresh", timeout=1) as response:
                        self.assertEqual(response.status, 202)
                        self.assertEqual(json.load(response), {"started": False})
                req = urllib.request.Request(
                    base + "/jsonrpc", data=b'{"jsonrpc":"2.0","id":1,"method":"PVR.GetChannels"}',
                    headers={"Content-Type": "application/json"},
                )
                with urllib.request.urlopen(req, timeout=1) as response:
                    channels = json.load(response)["result"]["channels"]
                    self.assertEqual([item["label"] for item in channels], ["Previous"])
                self.assertEqual(downloads, ["cz"])
            finally:
                release.set()
                scheduled.join(3)
                server.shutdown()
                serving.join(3)
            self.assertEqual(downloads, ["cz", "sk"])

    def test_server_playlist_version_skips_only_an_unchanged_body(self):
        original, replacement = stations("Old"), stations("New")
        bridge.atomic_write(self.path.name, original)
        with bridge.Server(("127.0.0.1", 0), bridge.Handler) as server:
            serving = threading.Thread(target=server.serve_forever, daemon=True)
            serving.start()
            self.addCleanup(serving.join, 2)
            self.addCleanup(server.shutdown)
            base = f"http://127.0.0.1:{server.server_port}/ces.m3u"

            def fetch(url):
                with urllib.request.urlopen(url, timeout=2) as response:
                    self.assertEqual(response.headers.get("Access-Control-Expose-Headers"), "X-Playlist-Version")
                    return response.status, response.headers.get("X-Playlist-Version"), response.read()

            status, version, body = fetch(base)
            self.assertEqual((status, body), (200, original))
            self.assertRegex(version or "", r"^[0-9a-f]{64}$")
            bridge.atomic_write(self.path.name, original)
            self.assertEqual(fetch(f"{base}?version={version}"), (204, version, b""))
            bridge.atomic_write(self.path.name, replacement)
            status, current, body = fetch(f"{base}?version={version}")
            self.assertEqual((status, body), (200, replacement))
            self.assertNotEqual(current, version)
            self.assertEqual(fetch(base), (200, current, replacement))

    def test_server_guide_version_only_reuses_matching_czech_or_slovak_data(self):
        feeds = {"epg.json": b'{"CZ":[[1,2,"Programme"]]}',
                 "epg-sk.json": b'{"SK":[[1,2,"Programme"]]}'}
        for name, data in feeds.items():
            bridge.atomic_write(name, data)
        with bridge.Server(("127.0.0.1", 0), bridge.Handler) as server:
            serving = threading.Thread(target=server.serve_forever, daemon=True)
            serving.start()
            self.addCleanup(serving.join, 2)
            self.addCleanup(server.shutdown)
            base = f"http://127.0.0.1:{server.server_port}/"

            def fetch(path):
                with urllib.request.urlopen(base + path, timeout=2) as response:
                    self.assertEqual(response.headers.get("Access-Control-Expose-Headers"), "X-Guide-Version")
                    return response.status, response.headers.get("X-Guide-Version"), response.read()

            cz_status, cz_version, cz_body = fetch("epg.json")
            self.assertEqual((cz_status, cz_body), (200, feeds["epg.json"]))
            self.assertRegex(cz_version, r"^[0-9a-f]{64}$")
            self.assertEqual(fetch(f"epg.json?version={cz_version}"), (204, cz_version, b""))
            sk_status, sk_version, sk_body = fetch(f"epg-sk.json?version={cz_version}")
            self.assertEqual((sk_status, sk_body), (200, feeds["epg-sk.json"]))
            self.assertNotEqual(sk_version, cz_version)
            self.assertEqual(fetch(f"epg-sk.json?version={sk_version}"), (204, sk_version, b""))

    def test_manual_refresh_cooldown_does_not_block_a_later_refresh_or_survive_start_failure(self):
        lock = threading.Lock()
        now = [100]
        with (patch.object(bridge, "refresh_lock", lock),
              patch.object(bridge, "last_manual_refresh", float("-inf")),
              patch.object(bridge.time, "monotonic", side_effect=lambda: now[0]),
              patch.object(bridge, "refresh_guide_files", return_value=True) as refresh):
            with patch.object(bridge.threading, "Thread", side_effect=RuntimeError("no thread available")):
                self.assertFalse(bridge.start_manual_refresh())
            self.assertTrue(bridge.start_manual_refresh(), "a failed launch does not consume the cooldown")
            self.assertTrue(lock.acquire(timeout=1))
            lock.release()
            now[0] += 29
            self.assertFalse(bridge.start_manual_refresh())
            now[0] += 1
            self.assertTrue(bridge.start_manual_refresh())
            self.assertTrue(lock.acquire(timeout=1))
            lock.release()
            self.assertEqual(refresh.call_count, 2)

    def test_failed_czech_publication_does_not_block_slovak_refresh(self):
        bridge.SOURCES["cz"]["epg"] = ["guide"]
        bridge.SOURCES["sk"] = {"m3u": ["sk"], "epg": ["guide"],
                                "m3u_out": "slk.m3u", "epg_out": "epg-sk.json", "missing_out": "missing-sk.json"}
        names = ("One", "Two", "Three")
        programme = "".join(
            f'<programme channel="{name}.cz" start="20270115075820 +0000" '
            f'stop="20270115080140 +0000"><title>Current {name}</title></programme>' for name in names)
        xml = f"<tv>{programme}</tv>".encode()
        calls = []
        actual_publish = bridge.publish_guide_file
        blocked = [True]

        def fetch(url, **_kwargs):
            calls.append(url)
            return xml if url == "guide" else stations(*names)

        def publish(filename, data):
            if filename == "epg.json" and blocked[0]:
                blocked[0] = False
                raise OSError("guide output unavailable")
            return actual_publish(filename, data)

        with (patch.object(bridge.time, "time", return_value=1800000000),
              patch.object(bridge, "fetch_bytes", side_effect=fetch),
              patch.object(bridge, "publish_guide_file", side_effect=publish)):
            bridge.status["cz"] = {"updated": 1, "epg_ok": True, "m3u_ok": True}
            self.assertFalse(bridge.update_all())
            self.assertFalse(bridge.status["cz"]["epg_ok"])
            self.assertFalse(bridge.status["cz"]["m3u_ok"])
            self.assertIn("guide output unavailable", bridge.status["cz"]["error"])
            self.assertTrue(bridge.status["sk"]["epg_ok"])
            self.assertEqual(len(json.loads(self.path.with_name("epg-sk.json").read_text())), 3)
            self.assertEqual(calls.count("guide"), 1, "the shared guide is still downloaded only once")
            self.assertEqual(calls.count("sk"), 1)
            self.assertTrue(bridge.update_all())
            self.assertTrue(bridge.status["cz"]["epg_ok"])
            self.assertTrue(bridge.status["sk"]["epg_ok"])
            self.assertEqual(len(json.loads(self.path.with_name("epg.json").read_text())), 3)

    def test_failed_slovak_refresh_does_not_change_successful_czech_health(self):
        bridge.SOURCES["sk"] = {"epg": []}
        calls = []

        def refresh(lang, _reader):
            calls.append(lang)
            if lang == "sk":
                raise OSError("slovak output unavailable")
            bridge.status[lang] = {"epg_ok": True, "m3u_ok": True}
            return True

        bridge.status["sk"] = {"epg_ok": True, "m3u_ok": True}
        with patch.object(bridge, "update_lang", side_effect=refresh):
            self.assertFalse(bridge.update_all())
        self.assertEqual(calls, ["cz", "sk"])
        self.assertTrue(bridge.status["cz"]["epg_ok"])
        self.assertFalse(bridge.status["sk"]["epg_ok"])
        self.assertIn("slovak output unavailable", bridge.status["sk"]["error"])

    def test_full_refresh_shares_success_and_rate_limit_without_mixing_country_priority(self):
        cfg = bridge.SOURCES
        cfg["cz"]["epg"] = ["guide-cz", "guide-sk", "limited"]
        cfg["sk"] = {"m3u": ["sk"], "epg": ["guide-sk", "guide-cz", "limited"],
                     "m3u_out": "slk.m3u", "epg_out": "epg-sk.json", "missing_out": "missing-sk.json"}
        now = 1800000000
        names = ("One", "Two", "Three")
        def guide(label):
            programs = "".join(f'<programme channel="{name}.cz" start="20270115075820 +0000" '
                               f'stop="20270115080140 +0000"><title>{label} {name}</title></programme>'
                               for name in names)
            return f"<tv>{programs}</tv>".encode()
        calls = []
        def fetch(url, **kwargs):
            calls.append(url)
            if url == "limited":
                raise OSError("429 Too Many Requests")
            if url.startswith("guide"):
                return guide(url)
            return stations(*names)
        with patch.object(bridge.time, "time", return_value=now), patch.object(bridge, "fetch_bytes", side_effect=fetch):
            self.assertTrue(bridge.update_all())
            cz = json.loads(self.path.with_name("epg.json").read_text())
            sk = json.loads(self.path.with_name("epg-sk.json").read_text())
            self.assertEqual({row[0][2] for row in cz.values()}, {f"guide-cz {name}" for name in names})
            self.assertEqual({row[0][2] for row in sk.values()}, {f"guide-sk {name}" for name in names})
            self.assertIn("429", bridge.status["cz"]["error"])
            self.assertIn("429", bridge.status["sk"]["error"])
            self.assertEqual(calls, ["first", "second", "guide-cz", "guide-sk", "limited", "sk"])
            self.assertTrue(bridge.update_all())
            self.assertEqual(calls.count("limited"), 2, "the next refresh retries the source")
            self.assertEqual(calls.count("guide-sk"), 2)

    def test_identical_guide_refresh_keeps_the_loaded_snapshot_but_reports_success(self):
        bridge.SOURCES["cz"]["epg"] = ["guide"]
        clock = [1800000000]
        labels = ["Original"]
        second_source = [stations("Three")]
        guide_path = self.path.with_name("epg.json")
        missing_path = self.path.with_name("missing.json")

        def guide(_lang, _url):
            rows = "".join(
                f'<programme channel="{name}.cz" start="20270115075820 +0000" stop="20270115080140 +0000">'
                f'<title>{labels[0]} {name}</title></programme>'
                for name in ("One", "Two", "Three")
            )
            return f"<tv>{rows}</tv>".encode()

        def fetch(url, **_):
            return stations("One", "Two") if url == "first" else second_source[0]

        with (patch.object(bridge.time, "time", side_effect=lambda: clock[0]),
              patch.object(bridge, "fetch_bytes", side_effect=fetch)):
            self.assertTrue(bridge.update_lang("cz", guide))
            snapshot = bridge.load_lan_epg()
            old_guide = bridge.file_fingerprint(guide_path)
            old_missing = bridge.file_fingerprint(missing_path)
            clock[0] += 30
            self.assertTrue(bridge.update_lang("cz", guide))
            self.assertIs(bridge.load_lan_epg(), snapshot)
            self.assertEqual(bridge.file_fingerprint(guide_path), old_guide)
            self.assertEqual(bridge.file_fingerprint(missing_path), old_missing)
            self.assertEqual(bridge.status["cz"]["updated"], clock[0])

            second_source[0] = stations("Three", "Extra")
            self.assertTrue(bridge.update_lang("cz", guide))
            self.assertIs(bridge.load_lan_epg(), snapshot)
            self.assertEqual(json.loads(missing_path.read_text()), [{"id": "Extra.cz@SD", "name": "Extra"}])
            self.assertNotEqual(bridge.file_fingerprint(missing_path), old_missing)

            labels[0] = "Updated"
            self.assertTrue(bridge.update_lang("cz", guide))
            self.assertIsNot(bridge.load_lan_epg(), snapshot)
            self.assertEqual(bridge.load_lan_epg()["One.cz"][0][2], "Updated One")

    def test_epg_rate_limit_defers_only_the_affected_source_until_retry_after(self):
        clock = [1000]
        url = "https://guide.invalid/limited.xml.gz"
        peer = "https://guide.invalid/working.xml.gz"
        for retry_after, delay in (("120", 120), (formatdate(1120, usegmt=True), 120), (None, 300)):
            with self.subTest(retry_after=retry_after):
                clock[0] = 1000
                headers = {"Retry-After": retry_after} if retry_after else {}
                limited = urllib.error.HTTPError(url, 429, "Too Many Requests", headers, None)
                with (patch.object(bridge, "epg_retry_after", {}),
                      patch.object(bridge.time, "monotonic", side_effect=lambda: clock[0]),
                      patch.object(bridge.time, "time", side_effect=lambda: clock[0]),
                      patch.object(bridge, "fetch_bytes", side_effect=[limited, b"working", b"recovered"]) as fetch):
                    with self.assertRaisesRegex(OSError, f"retry in {delay} s"):
                        bridge.download_guide("cz", url)
                    clock[0] += delay - 1
                    with self.assertRaisesRegex(OSError, "retry in 1 s"):
                        bridge.download_guide("sk", url)
                    self.assertEqual(bridge.download_guide("sk", peer), b"working")
                    clock[0] += 1
                    self.assertEqual(bridge.download_guide("sk", url), b"recovered")
                    self.assertEqual([call.args[0] for call in fetch.call_args_list], [url, peer, url])

    def test_partial_failure_and_bad_http_payload_preserve_previous_published_playlist(self):
        full = stations("First", "Second")
        self.path.write_bytes(full)

        for failed_source in (OSError("offline"), b"<html>service unavailable</html>", b"#EXTM3U\n"):
            with self.subTest(source=failed_source):
                with patch.object(bridge, "fetch_bytes", side_effect=[failed_source, stations("Second")]):
                    self.assertFalse(bridge.update_lang("cz"))
                self.assertEqual(self.path.read_bytes(), full)
                self.assertTrue(bridge.status["cz"]["m3u_cached"])
                self.assertEqual(bridge.status["cz"]["m3u_channels"], 2)

        with patch.object(bridge, "fetch_bytes", side_effect=[stations("Third"), stations("Second")]):
            bridge.update_lang("cz")
        self.assertEqual([c["name"] for c in bridge.load_lan_channels()], ["Third", "Second"])
        self.assertFalse(bridge.status["cz"]["m3u_cached"])

    def test_cached_yatse_id_survives_reorder_and_removed_id_is_never_reused(self):
        self.path.write_bytes(stations("First", "Second"))
        first, second = rpc("PVR.GetChannels")["result"]["channels"]
        self.assertEqual((first["channelid"], second["channelid"]), (1, 2))

        # Flip the order before a client uses its last cached ID.
        with patch.object(bridge, "fetch_bytes", side_effect=[stations("Second"), stations("First")]):
            bridge.update_lang("cz")
        self.assertEqual(rpc("Player.Open", item={"channelid": first["channelid"]})["result"], "OK")
        self.assertEqual(bridge.tv_cmds[-1]["key"], "First.cz@SD")
        self.assertEqual([(x["channel"], x["channelid"], x["channelnumber"]) for x in
                          rpc("PVR.GetChannels")["result"]["channels"]], [("Second", 2, 1), ("First", 1, 2)])

        with patch.object(bridge, "fetch_bytes", side_effect=[stations("Third"), stations("Second")]):
            bridge.update_lang("cz")
        bridge.read_lan_channels.cache_clear()  # Simulate loading published state after a process restart.
        self.assertIn("error", rpc("Player.Open", item={"channelid": first["channelid"]}))
        self.assertEqual(len(bridge.tv_cmds), 1)
        third, second_after = rpc("PVR.GetChannels")["result"]["channels"]
        self.assertEqual(third["channelid"], 3)
        self.assertEqual(second_after["channelid"], second["channelid"])
        self.assertEqual(json.loads(self.path.with_name("pvr-channel-ids.json").read_text())["First.cz@SD"], 1)

    def test_first_refresh_reserves_existing_ids_before_any_pvr_client_connects(self):
        self.path.write_bytes(stations("First", "Second"))
        with patch.object(bridge, "fetch_bytes", side_effect=[stations("Second"), stations("Third")]):
            bridge.update_lang("cz")
        second, third = rpc("PVR.GetChannels")["result"]["channels"]
        self.assertEqual((second["channelid"], third["channelid"]), (2, 3))
        self.assertIn("error", rpc("Player.Open", item={"channelid": 1}))

    def test_invalid_id_registry_does_not_allow_a_reordered_playlist_to_replace_the_old_one(self):
        self.path.write_bytes(stations("First", "Second"))
        ids = self.path.with_name("pvr-channel-ids.json")
        ids.write_text('{"First.cz@SD":1,"Second.cz@SD":1}')
        with patch.object(bridge, "fetch_bytes", side_effect=[stations("Second"), stations("First")]):
            self.assertFalse(bridge.update_lang("cz"))
        self.assertEqual(self.path.read_bytes(), stations("First", "Second"))
        self.assertEqual(rpc("PVR.GetChannels")["result"]["channels"], [])
        self.assertIn("error", rpc("Player.Open", item={"channelid": 1}))

    def test_first_refresh_can_bootstrap_using_a_single_working_source(self):
        with patch.object(bridge, "fetch_bytes", side_effect=[OSError("offline"), stations("Second")]):
            self.assertFalse(bridge.update_lang("cz"))
        self.assertEqual(rpc("PVR.GetChannels")["result"]["channels"][0]["label"], "Second")
        self.assertTrue(bridge.status["cz"]["m3u_partial"])
        self.assertFalse(bridge.status["cz"]["m3u_cached"])


class NovaYatseTest(unittest.TestCase):
    def test_replaced_nova_playlist_updates_both_views_and_keeps_station_ids(self):
        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, 'DATA_DIR', folder),
              patch.object(bridge, 'tv_state', {}), patch.object(bridge, 'tv_state_seen', None),
              patch.object(bridge, 'tv_cmds', [])):
            Path(folder, 'ces.m3u').write_bytes(stations('Lan'))
            playlist = Path(folder, 'nova.m3u')
            playlist.write_bytes(stations('First', 'Second'))
            with patch.object(bridge, 'NOVA_PLAYLIST_FILE', str(playlist)), \
                    patch.object(bridge, 'parse_m3u', wraps=bridge.parse_m3u) as parse:
                bridge.update_tv_state({'page': 'iptv', 'playing': False, 'novaEnabled': True})
                channels = rpc('PVR.GetChannels')['result']['channels']
                first_id, second_id = [row['channelid'] for row in channels[1:]]
                directory = 'tizen://dir/iptv-nova'
                self.assertEqual([row['title'] for row in rpc('Files.GetDirectory', directory=directory)['result']['files']],
                                 ['First', 'Second'])
                self.assertEqual(parse.call_count, 2)

                replacement = playlist.with_suffix('.new')
                replacement.write_bytes(stations('Second', 'Third'))
                replacement.replace(playlist)
                channels = rpc('PVR.GetChannels')['result']['channels']
                self.assertEqual([(row['label'], row['channelid']) for row in channels[1:]],
                                 [('Second', second_id), ('Third', second_id + 1)])
                self.assertEqual([row['title'] for row in rpc('Files.GetDirectory', directory=directory)['result']['files']],
                                 ['Second', 'Third'])
                self.assertEqual(parse.call_count, 3, 'both views reuse the freshly parsed NOVA playlist')
                self.assertIn('error', rpc('Player.Open', item={'channelid': first_id}))
                self.assertEqual(rpc('Player.Open', item={'channelid': second_id})['result'], 'OK')
                self.assertEqual((bridge.tv_cmds[-1]['source'], bridge.tv_cmds[-1]['key']), ('nova', 'Second.cz@SD'))

    def test_nova_appears_in_combined_files_without_losing_source_identity(self):
        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, 'DATA_DIR', folder),
              patch.object(bridge, 'tv_state', {}), patch.object(bridge, 'tv_state_seen', None),
              patch.object(bridge, 'tv_cmds', [])):
            Path(folder, 'ces.m3u').write_bytes(stations('First', 'Second'))
            nova = bridge.parse_m3u(stations('First').decode())
            with patch.object(bridge, 'load_nova_channels', return_value=nova):
                bridge.update_tv_state({'page': 'iptv', 'playing': False, 'novaEnabled': True})
                files = rpc('Files.GetDirectory', directory='tizen://dir/iptv')['result']['files']
                self.assertEqual(len(files), 3)
                self.assertTrue(files[0]['file'].startswith('tizen://channel/'))
                self.assertTrue(files[2]['file'].startswith('tizen://nova/'))
                self.assertIn('NOVA TV', files[2]['label'])
                self.assertTrue(files[2]['thumbnail'])
                self.assertEqual(rpc('Player.Open', item={'file': files[2]['file']})['result'], 'OK')
                self.assertEqual((bridge.tv_cmds[-1]['source'], bridge.tv_cmds[-1]['key']), ('nova', 'First.cz@SD'))
                self.assertEqual(rpc('Player.Open', item={'file': files[0]['file']})['result'], 'OK')
                self.assertEqual((bridge.tv_cmds[-1]['source'], bridge.tv_cmds[-1]['key']), ('lan', 'First.cz@SD'))
                bridge.update_tv_state({'page': 'iptv', 'playing': False, 'novaEnabled': False})
                self.assertEqual(len(rpc('Files.GetDirectory', directory='tizen://dir/iptv')['result']['files']), 2)
                self.assertIn('error', rpc('Player.Open', item={'file': files[2]['file']}))

    def test_nova_is_visible_only_when_tv_enables_it_and_tuning_keeps_source(self):
        from urllib.parse import quote
        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, 'DATA_DIR', folder),
              patch.object(bridge, 'tv_state', {}), patch.object(bridge, 'tv_state_seen', None),
              patch.object(bridge, 'tv_cmds', []),
              patch.object(bridge, 'load_nova_channels', return_value=bridge.parse_m3u(stations('First').decode()))):
            directory = 'tizen://dir/iptv-nova'
            path = 'tizen://nova/' + quote('First.cz@SD')
            self.assertNotIn(directory, [entry['file'] for entry in rpc('Files.GetSources')['result']['sources']])
            bridge.update_tv_state({'page': 'tube', 'playing': False, 'novaEnabled': True})
            self.assertIn(directory, [entry['file'] for entry in rpc('Files.GetSources')['result']['sources']])
            files = rpc('Files.GetDirectory', directory=directory)['result']['files']
            self.assertEqual(files[0]['file'], path)
            self.assertEqual(rpc('Player.Open', item={'file': path})['result'], 'OK')
            self.assertEqual(bridge.tv_cmds[-1]['key'], 'First.cz@SD')
            self.assertEqual(bridge.tv_cmds[-1]['source'], 'nova')
            bridge.update_tv_state({'page': 'play', 'playing': False, 'novaEnabled': False})
            self.assertEqual(rpc('Files.GetDirectory', directory=directory)['result']['files'], [])
            self.assertIn('error', rpc('Player.Open', item={'file': path}))
            self.assertEqual(len(bridge.tv_cmds), 1)

    def test_nova_channels_in_pvr_have_distinct_ids_and_respect_switch(self):
        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, 'DATA_DIR', folder),
              patch.object(bridge, 'tv_state', {}), patch.object(bridge, 'tv_state_seen', None),
              patch.object(bridge, 'tv_cmds', []), patch.object(bridge.time, 'time', return_value=1000)):
            Path(folder, 'ces.m3u').write_bytes(stations('First', 'Second'))
            normal = bridge.parse_m3u(stations('First').decode())
            guide = {'First.cz': [[900, 1100, 'Now'], [1100, 1200, 'Next']]}
            with (patch.object(bridge, 'load_nova_channels', return_value=normal),
                  patch.object(bridge, 'load_lan_epg', return_value=guide)):
                bridge.update_tv_state({'page': 'iptv', 'playing': False, 'novaEnabled': True})
                rows = rpc('PVR.GetChannels')['result']['channels']
                self.assertEqual([r['channelnumber'] for r in rows], [1, 2, 3])
                self.assertEqual(rows[0]['label'], rows[2]['label'])
                self.assertNotEqual(rows[0]['channelid'], rows[2]['channelid'])
                nova_id = rows[2]['channelid']
                bid = rows[2]['broadcastnow']['broadcastid']
                self.assertNotEqual(bid, rows[0]['broadcastnow']['broadcastid'])
                self.assertEqual(rpc('Player.Open', item={'channelid': rows[0]['channelid']})['result'], 'OK')
                self.assertEqual(bridge.tv_cmds[-1]['source'], 'lan')
                file = rpc('Files.GetDirectory', directory='tizen://dir/iptv')['result']['files'][0]['file']
                self.assertEqual(rpc('Player.Open', item={'file': file})['result'], 'OK')
                self.assertEqual(bridge.tv_cmds[-1]['source'], 'lan')
                self.assertEqual(rpc('Player.Open', item={'channelid': nova_id})['result'], 'OK')
                self.assertEqual(bridge.tv_cmds[-1]['source'], 'nova')
                self.assertEqual(bridge.tv_cmds[-1]['key'], 'First.cz@SD')
                self.assertEqual(rpc('Player.Open', item={'broadcastid': bid})['result'], 'OK')
                self.assertEqual(bridge.tv_cmds[-1]['source'], 'nova')
                bridge.update_tv_state({'page': 'iptv', 'playing': True, 'novaEnabled': True,
                                        'channelKey': 'First.cz@SD', 'channelSource': 'nova'})
                self.assertEqual(rpc('Player.GetItem')['result']['item']['id'], nova_id)
                nova_file, = rpc('Files.GetDirectory', directory='tizen://dir/iptv-nova')['result']['files']
                self.assertEqual(nova_file['thumbnail'], rows[2]['icon'])
                self.assertEqual(nova_file['art']['thumb'], rpc('Player.GetItem')['result']['item']['thumbnail'])
                self.assertNotEqual(nova_file['thumbnail'], rows[0]['icon'])

                self.assertEqual(rpc('PVR.GetBroadcasts', channelid=nova_id)['result']['broadcasts'][0]['title'], 'Now')
                image = bridge.CHANNEL_ART.fullmatch(bridge.decode_kodi_image_path(rows[2]['icon']))
                self.assertTrue(bridge.fetch_channel_art(image)[0])
                Path(folder, 'ces.m3u').write_bytes(stations('Second', 'First'))
                rows = rpc('PVR.GetChannels')['result']['channels']
                self.assertEqual(rows[2]['channelid'], nova_id)
                bridge.update_tv_state({'page': 'iptv', 'playing': False, 'novaEnabled': False})
                self.assertEqual(len(rpc('PVR.GetChannels')['result']['channels']), 2)
                self.assertIn('error', rpc('Player.Open', item={'channelid': nova_id}))
                self.assertIn('error', rpc('Player.Open', item={'broadcastid': bid}))

    def test_disabled_nova_keeps_artwork_for_the_station_already_playing(self):
        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, 'DATA_DIR', folder),
              patch.object(bridge, 'tv_state', {}), patch.object(bridge, 'tv_state_seen', None),
              patch.object(bridge, 'load_nova_channels', return_value=[
                  dict(bridge.parse_m3u(stations('First').decode())[0], group='sports')])):
            state = {'page': 'iptv', 'playing': True, 'novaEnabled': True,
                     'channelKey': 'First.cz@SD', 'channelSource': 'nova'}
            bridge.update_tv_state(state)
            original = rpc('Player.GetItem')['result']['item']
            route = bridge.CHANNEL_ART.fullmatch(bridge.decode_kodi_image_path(original['thumbnail']))
            image = bridge.load_iptv_category_art('sports')
            self.assertTrue(image)
            self.assertEqual(bridge.fetch_channel_art(route)[0], image)

            bridge.update_tv_state(dict(state, novaEnabled=False))
            self.assertEqual(rpc('PVR.GetChannels')['result']['channels'], [])
            self.assertIn('error', rpc('Player.Open', item={'channelid': original['id']}))
            active = rpc('Player.GetItem')['result']['item']
            self.assertEqual((active['id'], active['thumbnail']), (original['id'], original['thumbnail']))
            self.assertEqual(bridge.fetch_channel_art(route)[0], image)
            bridge.update_tv_state(dict(state, novaEnabled=False, playing=False))
            badge, mime, max_age = bridge.fetch_channel_art(route)
            self.assertNotEqual(badge, image)
            self.assertEqual((mime, max_age), ("image/png", 0))
            bridge.update_tv_state(dict(state, playing=False))
            self.assertEqual(bridge.fetch_channel_art(route), (image, "image/png", 86400))

    def test_pvr_registry_is_reused_and_rechecked_when_replaced(self):
        import builtins

        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, 'DATA_DIR', folder),
              patch.object(bridge, 'tv_state', {}), patch.object(bridge, 'tv_state_seen', None)):
            Path(folder, 'ces.m3u').write_bytes(stations('First', 'Second'))
            with patch.object(bridge, 'load_nova_channels', return_value=bridge.parse_m3u(stations('First').decode())):
                bridge.update_tv_state({'page': 'iptv', 'playing': False, 'novaEnabled': True})
                before = rpc('PVR.GetChannels')['result']['channels']
                registry = Path(folder, bridge.PVR_ID_FILE)
                real_open = builtins.open
                reads = []

                def tracked_open(path, *args, **kwargs):
                    if str(path) == str(registry):
                        reads.append(str(path))
                    return real_open(path, *args, **kwargs)

                with patch('builtins.open', side_effect=tracked_open):
                    for _ in range(12):
                        rows = rpc('PVR.GetChannels')['result']['channels']
                        route = bridge.CHANNEL_ART.fullmatch(bridge.decode_kodi_image_path(rows[2]['icon']))
                        bridge.fetch_channel_art(route)
                    self.assertEqual(len(reads), 1)

                    # A changed file must be revalidated even while playlist contents remain cached.
                    data = json.loads(registry.read_text())
                    data['nova:First.cz@SD'] = data['First.cz@SD']
                    bridge.atomic_write(bridge.PVR_ID_FILE, json.dumps(data).encode())
                    self.assertEqual(rpc('PVR.GetChannels')['result']['channels'], [])
                    self.assertIn('error', rpc('Player.Open', item={'channelid': before[0]['channelid']}))

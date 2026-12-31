import json
import tempfile
import unittest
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
    def test_nova_is_visible_only_when_tv_enables_it_and_tuning_keeps_source(self):
        from urllib.parse import quote
        with (patch.object(bridge, 'tv_state', {}), patch.object(bridge, 'tv_state_seen', None),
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

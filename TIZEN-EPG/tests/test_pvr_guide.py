import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import epg_server as bridge


def rpc(method, **params):
    return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})


class PVRGuideTest(unittest.TestCase):
    def setUp(self):
        self.channels = bridge.parse_m3u(
            '#EXTM3U\n#EXTINF:-1 tvg-id="Local.cz@SD",Local SD\nhttps://tv.test/sd\n'
            '#EXTINF:-1 tvg-id="Local.cz@HD",Local HD\nhttps://tv.test/hd\n'
        )
        self.guide = {"Local.cz": [[600, 800, "Earlier"], [800, 900, "Gap before current"],
                                  [950, 1050, "Evening", "S02E01"], [1050, 1200, "Later"]]}
        for context in (patch.object(bridge, "load_lan_channels", return_value=self.channels),
                        patch.object(bridge, "load_lan_epg", side_effect=lambda: self.guide),
                        patch.object(bridge, "tv_cmds", []), patch.object(bridge.time, "time", return_value=1000)):
            self.enterContext(context)

    def test_channel_variants_share_the_guide_but_tune_the_requested_variant(self):
        sd, hd = rpc("PVR.GetChannels")["result"]["channels"]
        self.assertEqual(sd["broadcastnow"]["title"], "Evening")
        self.assertEqual(hd["broadcastnow"]["episodename"], "S02E01")
        self.assertNotEqual(sd["broadcastnow"]["broadcastid"], hd["broadcastnow"]["broadcastid"])

        bid = hd["broadcastnow"]["broadcastid"]
        details = rpc("PVR.GetBroadcastDetails", broadcastid=bid)["result"]["broadcastdetails"]
        self.assertEqual(details["title"], "Evening")
        self.assertEqual(rpc("Player.Open", item={"broadcastid": bid})["result"], "OK")
        self.assertEqual(bridge.tv_cmds[-1]["key"], "Local.cz@HD")
        future_id = hd["broadcastnext"]["broadcastid"]
        self.assertTrue(rpc("PVR.GetBroadcastIsPlayable", broadcastid=bid)["result"])
        self.assertFalse(rpc("PVR.GetBroadcastIsPlayable", broadcastid=future_id)["result"])
        self.assertIn("error", rpc("Player.Open", item={"broadcastid": future_id}))
        self.assertEqual(len(bridge.tv_cmds), 1)

    def test_list_and_next_agree_during_a_gap_and_after_the_guide_refreshes(self):
        with patch.object(bridge.time, "time", return_value=925):
            before = rpc("PVR.GetChannels")["result"]["channels"][0]
            listed = rpc("PVR.GetBroadcasts", channelid=1)["result"]["broadcasts"]
        self.assertEqual(before["broadcastnow"], {})
        self.assertEqual(before["broadcastnext"]["broadcastid"], listed[0]["broadcastid"])

        # The feed can replace both its expired rows and the playlist ordering between requests.
        released_id = listed[0]["broadcastid"]
        self.guide = {"Local.cz": self.guide["Local.cz"][2:]}
        self.channels.reverse()
        for index, channel in enumerate(self.channels, 1):
            channel["num"] = index
        self.assertEqual(rpc("Player.Open", item={"broadcastid": released_id})["result"], "OK")
        self.assertEqual(bridge.tv_cmds[-1]["key"], "Local.cz@SD")
        self.guide = {"Local.cz": self.guide["Local.cz"][1:]}
        self.assertIn("error", rpc("Player.Open", item={"broadcastid": released_id}))
        self.assertEqual(len(bridge.tv_cmds), 1)

    def test_broadcast_index_is_reused_and_refreshes_channel_and_guide_data(self):
        with patch.object(bridge, "broadcast_id", wraps=bridge.broadcast_id) as identify:
            original = self.channels[0]
            current = self.guide["Local.cz"][2]
            bid = bridge.broadcast_id(original, current)
            self.assertEqual(rpc("PVR.GetBroadcastDetails", broadcastid=bid)["result"]["broadcastdetails"]["title"], "Evening")
            identify.reset_mock()
            self.channels[0] = dict(original, name="Renamed SD", num=50)
            self.channels.reverse()
            self.assertTrue(rpc("PVR.GetBroadcastIsPlayable", broadcastid=bid)["result"])
            identify.assert_not_called()
            channel, programme = bridge.find_lan_broadcast(bid)
            self.assertEqual((channel["name"], channel["num"], programme), ("Renamed SD", 50, current))

            # Removing a station or swapping in a new guide must invalidate old matches.
            self.channels.pop()
            self.assertIn("error", rpc("PVR.GetBroadcastDetails", broadcastid=bid))
            self.channels.append(original)
            self.guide = {"Local.cz": [[950, 1050, "Replacement"]]}
            self.assertIn("error", rpc("PVR.GetBroadcastDetails", broadcastid=bid))
            new_id = bridge.broadcast_id(original, self.guide["Local.cz"][0])
            self.assertTrue(rpc("PVR.GetBroadcastIsPlayable", broadcastid=new_id)["result"])

    def test_broadcast_index_does_not_resolve_a_collision(self):
        duplicate = bridge.BROADCAST_ID_MIN
        with patch.object(bridge, "broadcast_id", return_value=duplicate):
            self.assertIn("error", rpc("PVR.GetBroadcastDetails", broadcastid=duplicate))
            self.assertIn("error", rpc("Player.Open", item={"broadcastid": duplicate}))
            self.assertEqual(bridge.tv_cmds, [])

    def test_duplicate_station_assignments_do_not_select_an_arbitrary_stream(self):
        channel = self.channels[0]
        bid = bridge.broadcast_id(channel, self.guide["Local.cz"][2])
        self.assertTrue(rpc("PVR.GetBroadcastIsPlayable", broadcastid=bid)["result"])
        self.channels.append(dict(channel, url="https://tv.test/duplicate"))
        self.assertIn("error", rpc("Player.Open", item={"broadcastid": bid}))
        self.assertEqual(bridge.tv_cmds, [])

    def test_live_playback_uses_the_same_variant_programme_as_the_channel_list(self):
        self.guide["Local.cz@HD"] = [[980, 1040, "HD Now"], [1040, 1100, "HD Next"]]
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None):
            state = {"page": "iptv", "playing": True, "channel": "Local HD", "channelKey": "Local.cz@HD",
                     "title": "TV copy", "time": 7, "duration": 50}
            bridge.update_tv_state(state)
            for now, expected in ((1000, "HD Now"), (1040, "HD Next")):
                with self.subTest(now=now), patch.object(bridge.time, "time", return_value=now):
                    channel = rpc("PVR.GetChannels")["result"]["channels"][1]
                    programme = channel["broadcastnow"]
                    item = rpc("Player.GetItem", playerid=1)["result"]["item"]
                    labels = rpc("XBMC.GetInfoLabels", labels=["Player.Title", "VideoPlayer.Title"])["result"]
                    props = rpc("Player.GetProperties", playerid=1,
                                properties=["time", "totaltime", "percentage", "canseek"])["result"]
                    self.assertEqual((item["id"], item["thumbnail"]), (channel["channelid"], channel["icon"]))
                    self.assertEqual([programme["title"], item["title"], labels["Player.Title"], labels["VideoPlayer.Title"]],
                                     [expected] * 4)
                    self.assertEqual(props, {"time": bridge.kodi_time_obj(programme["progress"]),
                                             "totaltime": bridge.kodi_time_obj(60), "canseek": False,
                                             "percentage": programme["progresspercentage"]})
            bridge.update_tv_state(dict(state, channelSource="external"))
            self.assertEqual(rpc("Player.GetItem")["result"]["item"]["title"], "TV copy")
            props = rpc("Player.GetProperties", properties=["time"])["result"]
            self.assertEqual(props, {"time": bridge.kodi_time_obj(7)})
            bridge.update_tv_state(state)
            self.guide.clear()
            self.assertEqual(rpc("Player.GetItem")["result"]["item"]["title"], "TV copy")

    def test_exact_variant_program_is_preferred_and_broadcasts_can_be_paged(self):
        self.guide["Local.cz@HD"] = [[i * 100, (i + 1) * 100, f"HD {i}"] for i in range(9, 40)]
        sd, hd = rpc("PVR.GetChannels")["result"]["channels"]
        self.assertEqual(sd["broadcastnow"]["title"], "Evening")
        self.assertEqual(hd["broadcastnow"]["title"], "HD 10")
        page = rpc("PVR.GetChannels", limits={"start": 1, "end": 2})["result"]
        self.assertEqual([row["channelid"] for row in page["channels"]], [hd["channelid"]])
        page = rpc("PVR.GetBroadcasts", channelid=hd["channelid"], limits={"start": 24, "end": 26})["result"]
        self.assertEqual([b["title"] for b in page["broadcasts"]], ["HD 34", "HD 35"])
        self.assertEqual(page["limits"], {"start": 24, "end": 26, "total": 30})


class EPGSnapshotTest(unittest.TestCase):
    def test_partial_refresh_retains_only_contiguous_cached_following_programmes(self):
        now = 1800000000
        names = ("One", "Two", "Three")
        playlist = ("#EXTM3U\n" + "".join(
            f'#EXTINF:-1 tvg-id="{name}",{name}\nhttps://tv.test/{name}\n' for name in names)).encode()
        cfg = {"cz": {"m3u": ["playlist"], "epg": ["primary", "secondary"], "m3u_out": "ces.m3u",
                      "epg_out": "epg.json", "missing_out": "missing.json", "skip": set()}}
        guide = ("<tv>" + "".join(
            f'<programme channel="{name}" start="20270115075820 +0000" stop="20270115080140 +0000">'
            f'<title>Fresh {name}</title></programme>' for name in names) + "</tv>").encode()
        old = {"One": [[now - 80, now + 120, "Conflicting old"],
                       [now + 100, now + 200, "Cached next"],
                       [now + 190, now + 250, "Overlapping old"],
                       [now + 200, now + 300, "Cached later"],
                       [now + 400, now + 500, "After gap"]],
               "Removed": [[now + 100, now + 200, "Removed station"]]}
        with (tempfile.TemporaryDirectory() as directory, patch.object(bridge, "DATA_DIR", directory),
              patch.object(bridge, "SOURCES", cfg), patch.object(bridge, "status", {}),
              patch.object(bridge, "load_nova_channels", return_value=[]),
              patch.object(bridge.time, "time", return_value=now),
              patch.object(bridge, "fetch_bytes", side_effect=[
                  playlist, guide, OSError("secondary offline"), playlist, guide, b"<tv/>"])):
            bridge.atomic_write("epg.json", json.dumps(old).encode())
            self.assertTrue(bridge.update_lang("cz"))
            self.assertEqual(bridge.load_lan_epg()["One"], [
                [now - 100, now + 100, "Fresh One"],
                [now + 100, now + 200, "Cached next"],
                [now + 200, now + 300, "Cached later"]])
            self.assertNotIn("Removed", bridge.load_lan_epg())
            self.assertEqual(bridge.status["cz"]["epg_cached_channels"], 1)
            station = rpc("PVR.GetChannels")["result"]["channels"][0]
            self.assertEqual((station["broadcastnow"]["title"], station["broadcastnext"]["title"]),
                             ("Fresh One", "Cached next"))
            self.assertTrue(bridge.update_lang("cz"))
            self.assertEqual(bridge.load_lan_epg()["One"], [[now - 100, now + 100, "Fresh One"]])
            self.assertEqual(bridge.status["cz"]["epg_cached_channels"], 0)

    def test_invalid_programme_intervals_do_not_replace_a_valid_guide(self):
        now = 1800000000
        names = ("One", "Two", "Three")
        playlist = ("#EXTM3U\n" + "".join(
            f'#EXTINF:-1 tvg-id="{name}",{name}\nhttps://tv.test/{name}\n' for name in names)).encode()
        cfg = {"cz": {"m3u": ["playlist"], "epg": ["guide"], "m3u_out": "ces.m3u",
                      "epg_out": "epg.json", "missing_out": "missing.json", "skip": set()}}
        original = {name: [[now - 80, now + 80, f"Valid {name}"]] for name in names}
        # An invalid source must not meet the minimum of three matched channels.
        invalid = ("<tv>" + "".join(
            f'<programme channel="{name}" start="20270115080140 +0000" stop="20270115075820 +0000">'
            f'<title>Invalid {name}</title></programme>' for name in names) + "</tv>").encode()
        with (tempfile.TemporaryDirectory() as directory, patch.object(bridge, "DATA_DIR", directory),
              patch.object(bridge, "SOURCES", cfg), patch.object(bridge, "status", {}),
              patch.object(bridge, "load_nova_channels", return_value=[]),
              patch.object(bridge.time, "time", return_value=now),
              patch.object(bridge, "fetch_bytes", side_effect=[playlist, invalid])):
            bridge.atomic_write("epg.json", json.dumps(original).encode())
            self.assertFalse(bridge.update_lang("cz"))
            self.assertEqual(bridge.load_lan_epg(), original)
            self.assertFalse(bridge.status["cz"]["epg_ok"])

    def test_cached_tail_stops_at_ambiguous_start_and_keeps_fresh_overlaps(self):
        now = 1800000000
        with tempfile.TemporaryDirectory() as directory, patch.object(bridge, "DATA_DIR", directory):
            bridge.atomic_write("epg.json", json.dumps({"One": [
                [now + 100, now + 200, "First possibility"],
                [now + 100, now + 300, "Second possibility"]]}).encode())
            fresh = [[now - 100, now + 80, "First fresh"], [now - 80, now + 100, "Second fresh"]]
            merged = {"One": fresh[:]}
            stations = [{"base": "One", "name": "One"}]
            self.assertEqual(bridge.retain_missing_epg(merged, stations, {"epg_out": "epg.json"}, False, now), 0)
            self.assertEqual(merged["One"], fresh)

    def test_invalid_rows_are_not_returned_from_partial_guide_cache(self):
        now = 1800000000
        with tempfile.TemporaryDirectory() as directory, patch.object(bridge, "DATA_DIR", directory):
            bridge.atomic_write("epg.json", json.dumps({"One": [
                [now + 80, now - 80, "Reversed"], [now, now, "Zero length"],
                [now - 10, now + 10, "Valid"]]}).encode())
            merged = {}
            stations = [{"base": "One", "name": "One"}]
            self.assertEqual(bridge.retain_missing_epg(merged, stations, {"epg_out": "epg.json"}, False, now), 1)
            self.assertEqual(merged, {"One": [[now - 10, now + 10, "Valid"]]})

    def test_czech_refresh_imports_programme_for_a_nova_only_station(self):
        now = 1800000000
        regular = ("One", "Two", "Three")
        nova_id = "NovaOnlyFixture.cz@HD"
        playlist = ("#EXTM3U\n" + "".join(f'#EXTINF:-1 tvg-id="{key}",{key}\nhttps://tv.test/{key}\n'
                                           for key in regular)).encode()
        nova_playlist = f'#EXTM3U\n#EXTINF:-1 tvg-id="{nova_id}",NOVA Only\nhttps://tv.test/nova\n'

        def xmltv(rows, channels=""):
            programmes = "".join(f'<programme channel="{key}" start="{start}" stop="{end}">'
                                 f'<title>{title}</title></programme>'
                                 for key, start, end, title in rows)
            return f"<tv>{channels}{programmes}</tv>".encode()

        start, change, end = ("20270115075820 +0000", "20270115080140 +0000", "20270115080500 +0000")
        primary = xmltv([(key, start, change, f"Regular {key}") for key in regular])
        # Some XMLTV sources identify a NOVA-only station by its display name rather than its playlist ID.
        secondary = xmltv([("provider-nova", start, change, "NOVA now"),
                           ("provider-nova", change, end, "NOVA next")],
                          '<channel id="provider-nova"><display-name>NOVA Only</display-name></channel>')
        cfg = {"cz": {"m3u": ["playlist"], "epg": ["primary", "secondary"], "m3u_out": "ces.m3u",
                      "epg_out": "epg.json", "missing_out": "missing.json", "skip": set()}}
        with (tempfile.TemporaryDirectory() as directory, patch.object(bridge, "DATA_DIR", directory),
              patch.object(bridge, "SOURCES", cfg), patch.object(bridge, "status", {}),
              patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_state_seen", None),
              patch.object(bridge, "tv_cmds", []), patch.object(bridge.time, "time", return_value=now),
              patch.object(bridge, "fetch_bytes", side_effect=[
                  playlist, primary, secondary, playlist, primary, OSError("secondary offline")])):
            nova_file = Path(directory, "nova.m3u")
            nova_file.write_text(nova_playlist, encoding="utf-8")
            with patch.object(bridge, "NOVA_PLAYLIST_FILE", str(nova_file)):
                bridge.update_tv_state({"page": "iptv", "playing": False, "novaEnabled": False})
                self.assertTrue(bridge.update_lang("cz"))
                initial_guide = bridge.load_lan_epg()
                self.assertEqual(initial_guide["NovaOnlyFixture.cz"][0][2], "NOVA now")
                self.assertNotIn(nova_id, Path(directory, "ces.m3u").read_text())
                self.assertEqual(len(rpc("PVR.GetChannels")["result"]["channels"]), 3)
                self.assertTrue(bridge.update_lang("cz"))
                self.assertEqual(bridge.load_lan_epg()["NovaOnlyFixture.cz"], initial_guide["NovaOnlyFixture.cz"])
                self.assertEqual(bridge.status["cz"]["epg_cached_channels"], 1)

                bridge.update_tv_state({"page": "iptv", "playing": True, "novaEnabled": True,
                                        "channelKey": nova_id, "channelSource": "nova"})
                nova = rpc("PVR.GetChannels")["result"]["channels"][3]
                self.assertEqual((nova["broadcastnow"]["title"], nova["broadcastnext"]["title"]), ("NOVA now", "NOVA next"))
                item = rpc("Player.GetItem", playerid=1)["result"]["item"]
                timer = rpc("Player.GetProperties", playerid=1, properties=["time", "totaltime"])["result"]
                self.assertEqual((item["id"], item["title"]), (nova["channelid"], "NOVA now"))
                self.assertEqual(timer, {"time": bridge.kodi_time_obj(nova["broadcastnow"]["progress"]),
                                         "totaltime": bridge.kodi_time_obj(200)})
                self.assertEqual(rpc("Player.Open", item={"broadcastid": nova["broadcastnow"]["broadcastid"]})["result"], "OK")
                self.assertEqual((bridge.tv_cmds[-1]["source"], bridge.tv_cmds[-1]["key"]), ("nova", nova_id))

    def test_current_next_and_listing_preserve_gaps_and_overlapping_programmes(self):
        past = [[i * 20, (i + 1) * 20, "Past"] for i in range(20)]
        ordered = past + [[600, 800, "First"], [750, 850, "Overlap"], [900, 1000, "Later"]]
        nested = past + [[600, 850, "Long"], [700, 750, "Nested"], [900, 1000, "Later"]]
        station = {"num": 1, "key": "Local.cz", "name": "Local", "epg": "Local.cz"}
        with (tempfile.TemporaryDirectory() as directory, patch.object(bridge, "DATA_DIR", directory),
              patch.object(bridge, "load_pvr_channels", return_value=[station])):
            for schedule, expected in (
                (ordered, [(None, "First"), ("First", "Later"), ("Overlap", "Later"), (None, "Later"), ("Later", None)]),
                (nested, [(None, "Long"), ("Long", "Later"), ("Long", "Later"), (None, "Later"), ("Later", None)]),
            ):
                bridge.atomic_write("epg.json", json.dumps({"Local.cz": schedule}).encode())
                for now, (current, following) in zip((500, 750, 800, 850, 900), expected):
                    with self.subTest(schedule=schedule[20][2], now=now), patch.object(bridge.time, "time", return_value=now):
                        row = rpc("PVR.GetChannels")["result"]["channels"][0]
                        self.assertEqual((row["broadcastnow"].get("title"), row["broadcastnext"].get("title")),
                                         (current, following))
                        page = rpc("PVR.GetBroadcasts", channelid=1, limits={"start": 0, "end": 1})["result"]
                        upcoming = [p[2] for p in schedule if p[1] > now]
                        self.assertEqual(page["limits"]["total"], len(upcoming))
                        self.assertEqual([b["title"] for b in page["broadcasts"]], upcoming[:1])

    def test_partial_guide_refresh_keeps_only_usable_programmes_for_current_stations(self):
        now = 1800000000
        station_ids = ("One", "Two", "Three", "Four", "Expired")
        playlist = ("#EXTM3U\n" + "".join(f'#EXTINF:-1 tvg-id="{key}",{key} renamed\nhttps://tv.test/{key}\n'
                                           for key in reversed(station_ids))).encode()

        def xmltv(keys, name):
            rows = "".join(f'<programme channel="{key}" start="20270115075820 +0000" stop="20270115080140 +0000">'
                           f'<title>{name} {key}</title></programme>' for key in keys)
            return f"<tv>{rows}</tv>".encode()

        cfg = {"cz": {"m3u": ["playlist"], "epg": ["primary", "secondary"], "m3u_out": "ces.m3u",
                      "epg_out": "epg.json", "missing_out": "missing.json", "skip": set()}}
        original = {"One": [[now - 80, now + 80, "Old One"]],
                    "Four": [[now - 1200, now - 700, "Past"], [now - 80, now + 80, "Cached Four"]],
                    "Expired": [[now - 1200, now - 700, "Expired"]],
                    "Removed": [[now - 80, now + 80, "Removed"]]}
        primary = xmltv(station_ids[:3], "Fresh")
        with (tempfile.TemporaryDirectory() as directory, patch.object(bridge, "DATA_DIR", directory),
              patch.object(bridge, "SOURCES", cfg), patch.object(bridge, "status", {}),
              patch.object(bridge, "load_nova_channels", return_value=[]),
              patch.object(bridge.time, "time", return_value=now),
              patch.object(bridge, "fetch_bytes", side_effect=[
                  playlist, primary, OSError("secondary offline"),
                  playlist, primary, xmltv(("Four",), "Restored")])):
            bridge.atomic_write("epg.json", json.dumps(original).encode())
            self.assertTrue(bridge.update_lang("cz"))
            partial = bridge.load_lan_epg()
            self.assertEqual(set(partial), {"One", "Two", "Three", "Four"})
            self.assertEqual(partial["One"][0][2], "Fresh One")
            self.assertEqual(partial["Four"], [[now - 80, now + 80, "Cached Four"]])
            self.assertEqual(bridge.status["cz"]["epg_cached_channels"], 1)
            self.assertIn("secondary offline", bridge.status["cz"]["error"])
            channels = rpc("PVR.GetChannels")["result"]["channels"]
            self.assertEqual(next(c for c in channels if c["label"] == "Four renamed")["broadcastnow"]["title"],
                             "Cached Four")

            self.assertTrue(bridge.update_lang("cz"))
            self.assertEqual(bridge.load_lan_epg()["Four"][0][2], "Restored Four")
            self.assertEqual(bridge.status["cz"]["epg_cached_channels"], 0)

    def test_reuses_parsed_guide_until_an_atomic_update_and_recovers_from_invalid_file(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(bridge, "DATA_DIR", directory):
            previous = {"Local.cz": [[50, 100, "First"]]}
            replacement = {"Local.cz": [[50, 100, "Updated"]]}
            path = Path(directory) / "epg.json"
            self.assertEqual(bridge.load_lan_epg(), {})
            bridge.atomic_write(path.name, json.dumps(previous).encode())
            before = bridge.load_lan_epg()
            self.assertEqual(before, previous)
            self.assertIs(bridge.load_lan_epg(), before)
            bridge.atomic_write(path.name, b"{")
            self.assertEqual(bridge.load_lan_epg(), {})
            bridge.atomic_write(path.name, json.dumps(replacement).encode())
            self.assertEqual(bridge.load_lan_epg(), replacement)

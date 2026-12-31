import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import epg_server as bridge


def m3u(*stations):
    rows = ["#EXTM3U"]
    for tid, name, stream, logo in stations:
        label = f' tvg-logo="{logo}"' if logo is not None else ""
        rows.extend([f'#EXTINF:-1 tvg-id="{tid}"{label},{name}', stream])
    return "\n".join(rows) + "\n"


class IPTVLogoTest(unittest.TestCase):
    def test_duplicate_playlist_entry_supplies_logo_without_changing_the_selected_stream(self):
        primary = m3u(("News.cz@HD", "News", "https://stream.test/primary", ""))
        secondary = m3u(
            ("News.cz@HD", "News alt", "https://stream.test/alternate", "https://art.test/news.png"),
            ("News.cz@SD", "News", "https://stream.test/sd", "https://art.test/sd.png"),
        )
        channels = bridge.parse_m3u(bridge.merge_m3u([primary, secondary]).decode())
        self.assertEqual([(c["url"], c["logo"]) for c in channels], [
            ("https://stream.test/primary", "https://art.test/news.png"),
            ("https://stream.test/sd", "https://art.test/sd.png"),
        ])

    def test_epg_icons_fill_missing_logos_by_exact_id_and_survive_epg_outage(self):
        playlist = m3u(
            ("Sports.cz@HD", "Sports", "https://stream.test/sport", None),
            ("News.cz@HD", "News", "https://stream.test/news", "https://art.test/playlist.png"),
            ("Mix.cz@HD", "Similar Name", "https://stream.test/mix", None),
        ).encode()
        epg = b"""<tv>
            <channel id="Sports.Other.cz"><display-name>Sports</display-name><icon src="https://art.test/other.png"/></channel>
            <channel id="Sports.EPG.cz"><icon src="https://art.test/sports.png"/></channel>
            <channel id="News.cz"><icon src="https://art.test/not-used.png"/></channel>
            <channel id="Unrelated.cz"><display-name>Similar Name</display-name><icon src="https://art.test/wrong.png"/></channel>
        </tv>"""
        config = {"cz": {"m3u": ["playlist"], "epg": ["guide"], "m3u_out": "ces.m3u", "epg_out": "epg.json",
                         "missing_out": "missing.json", "skip": set()}}
        with (tempfile.TemporaryDirectory() as folder, patch.object(bridge, "DATA_DIR", folder),
              patch.object(bridge, "SOURCES", config), patch.object(bridge, "status", {}),
              patch.object(bridge, "MAPPING", {"Sports.cz": "Sports.EPG.cz"}),
              patch.object(bridge, "fetch_bytes", side_effect=[playlist, epg, playlist, OSError("guide offline")]) as fetch):
            bridge.update_lang("cz")
            result = Path(folder, "ces.m3u").read_text()
            self.assertEqual([c["logo"] for c in bridge.parse_m3u(result)],
                             ["https://art.test/sports.png", "https://art.test/playlist.png", ""])
            bridge.update_lang("cz")
            self.assertEqual(Path(folder, "ces.m3u").read_text(), result)
            self.assertEqual([call.args[0] for call in fetch.call_args_list], ["playlist", "guide"] * 2)

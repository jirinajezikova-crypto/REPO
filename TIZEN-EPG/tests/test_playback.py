import json
import threading
import unittest
import urllib.request
from unittest.mock import patch

import epg_server as bridge


class PlaybackTest(unittest.TestCase):
    def test_post_from_tv_exposes_current_artwork_and_track_selection_over_http(self):
        with patch.object(bridge, "tv_state", {}), patch.object(bridge, "tv_cmds", []), \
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
            post("/tv/state", {"page": "play", "playing": True, "item": item, "tracks": tracks})
            playing = rpc("Player.GetItem", playerid=1)["result"]["item"]
            self.assertEqual((playing["id"], playing["season"], playing["episode"]), (99, 2, 1))
            self.assertEqual(playing["art"]["poster"], playing["art"]["tvshow.poster"])
            artwork_route = rpc("Files.PrepareDownload", path=playing["art"]["poster"])["result"]["details"]["path"]
            self.assertEqual(bridge.decode_kodi_image_path("/" + artwork_route), poster)
            self.assertEqual(rpc("Player.GetProperties", properties=["audiostreams"])["result"]["audiostreams"], tracks["audiostreams"])
            self.assertEqual(rpc("Player.SetAudioStream", playerid=1, stream="next")["result"], "OK")
            self.assertEqual(rpc("Player.SetSubtitle", playerid=1, subtitle=5, enable=True)["result"], "OK")
            with urllib.request.urlopen(base + "/tv/poll?since=0", timeout=2) as response:
                commands = json.load(response)["cmds"]
            self.assertEqual([(c["kind"], c["index"]) for c in commands], [("audio", 4), ("subtitle", 5)])
            self.assertTrue(commands[1]["enabled"])
            post("/tv/state", {"page": "iptv", "playing": True, "title": "Live"})
            self.assertEqual(rpc("Player.GetItem")["result"]["item"]["type"], "channel")
            self.assertEqual(rpc("Player.GetProperties", properties=["subtitles"])["result"]["subtitles"], [])

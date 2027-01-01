"""Android command -> real bridge HTTP -> TV widget logic -> decoded MPEG-TS fixture."""
import importlib.util
import json
import re
import shutil
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("cast_fixture_bridge", ROOT / "ZMRD-TV/bridge.py")
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


@unittest.skipUnless(all(shutil.which(tool) for tool in ("node", "ffmpeg", "ffprobe")),
                     "Node, FFmpeg and ffprobe are required")
class CastWireTest(unittest.TestCase):
    def test_android_command_opens_audio_and_video_from_the_paired_bridge(self):
        with tempfile.TemporaryDirectory(prefix="tubehaus-cast-") as temp:
            directory = Path(temp)
            source, audio, video = (directory / name for name in ("source.mp4", "audio.mp4", "video.mp4"))
            subprocess.run([
                "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=s=160x90:r=5:d=4",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-c:v", "libx264",
                "-preset", "ultrafast", "-g", "5", "-c:a", "aac", "-threads", "1",
                "-movflags", "+faststart", str(source),
            ], check=True, timeout=15)
            subprocess.run([
                "ffmpeg", "-v", "error", "-i", str(source),
                "-map", "0:a:0", "-c", "copy", "-movflags", "+faststart", str(audio),
                "-map", "0:v:0", "-c", "copy", "-movflags", "+faststart", str(video),
            ], check=True, timeout=15)
            self.run_cast_fixture(directory, {p.stem: p.read_bytes() for p in (source, audio, video)})

    def run_cast_fixture(self, directory, media):
        polls, metadata, reports, earlier, following = [], [], [], [], []
        selection = {}
        details = {
            "abcdsong001": {"title": "Fixture song", "lengthSeconds": 4, "formatStreams": [
                {"itag": 18, "type": 'video/mp4; codecs="avc1.42C00B, mp4a.40.2"',
                 "qualityLabel": "360p", "url": "/videoplayback?v=source"}
            ]},
            "abcdclip001": {"title": "Fixture clip", "lengthSeconds": 4, "adaptiveFormats": [
                {"itag": 140, "type": 'audio/mp4; codecs="mp4a.40.2"', "url": "/videoplayback?v=audio"},
                {"itag": 160, "type": 'video/mp4; codecs="avc1.42C00B"',
                 "qualityLabel": "144p", "url": "/videoplayback?v=video"},
            ]},
        }

        class TubeHaus(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def send(self, data, status=200, mime="application/json", content_range=None):
                self.send_response(status)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(data)))
                if content_range:
                    self.send_header("Content-Range", content_range)
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(data)

            def do_POST(self):
                if self.path != "/api/p/yt/cast/state" or self.headers.get("Authorization") != "Basic fixture":
                    return self.send_error(403)
                reports.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
                self.send(b"{}")

            def do_HEAD(self):
                self.do_GET()

            def do_GET(self):
                if self.headers.get("Authorization") != "Basic fixture":
                    return self.send_error(403)
                path = urlsplit(self.path)
                query = parse_qs(path.query)
                if path.path == "/api/p/yt/cast/wait":
                    polls.append(query)
                    if query.get("since") == ["1"]:
                        if len(polls) == 2:
                            return self.send(b"{}", 503)
                        return self.send(b'{"seq":1,"cmds":[{"cmd":{"type":"stop"}}]}')
                    return self.send(json.dumps({"seq": 1, "cmds": earlier + [{"cmd": selection.copy()}] + following}).encode())
                if path.path.startswith("/api/v1/videos/"):
                    identifier = path.path.rsplit("/", 1)[-1]
                    metadata.append(identifier)
                    return self.send(json.dumps(details[identifier]).encode()) if identifier in details else self.send_error(404)
                if path.path != "/videoplayback" or query.get("v", [""])[0] not in media:
                    return self.send_error(404)
                payload = media[query["v"][0]]
                byte_range = re.fullmatch(r"bytes=([0-9]+)-([0-9]*)", self.headers.get("Range", ""))
                if not byte_range:
                    return self.send(payload, mime="video/mp4")
                start = int(byte_range[1])
                end = min(len(payload) - 1, int(byte_range[2])) if byte_range[2] else len(payload) - 1
                if start > end:
                    return self.send(b"", 416, "video/mp4", f"bytes */{len(payload)}")
                self.send(payload[start:end + 1], 206, "video/mp4", f"bytes {start}-{end}/{len(payload)}")

        with (ThreadingHTTPServer(("127.0.0.1", 0), TubeHaus) as upstream,
              ThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler) as local,
              ThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler) as receiver):
            servers = (upstream, local, receiver)
            workers = [threading.Thread(target=server.serve_forever, daemon=True) for server in servers]
            with (patch.object(bridge, "loopback", local, create=True),
                  patch.object(bridge, "TV", "127.0.0.1", create=True),
                  patch.object(bridge, "prefix", "/fictional-code/", create=True),
                  patch.object(bridge, "auth", "Basic fixture", create=True),
                  patch.object(bridge, "UPSTREAM", upstream.server_address), patch.object(bridge, "paths", {})):
                for worker in workers:
                    worker.start()
                try:
                    for kind, identifier, command, codecs, source, long_batch in (
                        ("music", "abcdsong001",
                         {"type": "music", "queue": ["abcdsong000", "abcdsong001"], "index": 1, "t": 1, "paused": True},
                         {("audio", "aac")}, "tube", False),
                        ("video", "abcdclip001", {"type": "play", "id": "abcdclip001", "t": 1},
                         {("video", "h264"), ("audio", "aac")}, "tube", False),
                        ("music", "abcdsong001",
                         {"type": "music", "queue": ["abcdsong000", "abcdsong001"], "index": 1, "t": 1, "paused": True},
                         {("audio", "aac")}, "wake", False),
                        ("video", "abcdclip001", {"type": "play", "id": "abcdclip001", "t": 1},
                         {("video", "h264"), ("audio", "aac")}, "wake", False),
                        ("music", "abcdsong001",
                         {"type": "music", "queue": ["abcdsong000", "abcdsong001"], "index": 1, "t": 1, "paused": True},
                         {("audio", "aac")}, "wake", True),
                        ("video", "abcdclip001", {"type": "play", "id": "abcdclip001", "t": 1},
                         {("video", "h264"), ("audio", "aac")}, "tube", True),
                    ):
                        with self.subTest(kind=kind, source=source, long_batch=long_batch):
                            selection.clear()
                            selection.update(command)
                            previous = {"cmd": {"type": "music", "queue": ["abcdsong000"] * 500, "index": 0}}
                            earlier[:] = [previous] * 30 if long_batch else []
                            following[:] = []
                            if long_batch:
                                selection['t'] = 0
                                if kind == 'music': selection['paused'] = False
                                following.append({'cmd': {'type': 'seek', 'to': 1}})
                                if kind == 'music': following.append({'cmd': {'type': 'pause'}})
                                self.assertGreater(len(json.dumps({"seq": 1, "cmds": earlier + [{"cmd": command}]})), 160000)
                            polls.clear()
                            metadata.clear()
                            reports.clear()
                            base = f"http://127.0.0.1:{receiver.server_port}"
                            run = subprocess.run([
                                "node", str(ROOT / "TIZEN.ER/tests/tube-cast-wire-check.js"), base, kind, source,
                            ], check=True, capture_output=True, text=True, timeout=15)
                            self.assertEqual(metadata, [identifier])
                            self.assertEqual([poll.pop("since") for poll in polls], [["-1"], ["1"], ["1"]])
                            self.assertEqual(polls, [{"id": [bridge.SCREEN], "tv": ["1"], "remote": ["1"],
                                "music": ["1"], "name": ["[ ZMRD.TV ] :: SAMSUNG"]}] * 3)
                            self.assertEqual([row.get("v") for row in reports], [identifier] * 3 + [None])
                            self.assertEqual([row["pos"] for row in reports[:3]],
                                             [1000, 1000, 2500])
                            self.assertFalse(reports[0]["playing"])
                            self.assertEqual([r["playing"] for r in reports[1:3]], [kind == "video"] * 2)
                            self.assertEqual(reports[-1], {"id": bridge.SCREEN})
                            stream_url = json.loads(run.stdout)["mediaUrl"]
                            output = directory / f"{kind}.ts"
                            with urlopen(stream_url, timeout=12) as response:
                                self.assertEqual(response.headers["Content-Type"], "video/mp2t")
                                output.write_bytes(response.read())
                            probe = subprocess.run([
                                "ffprobe", "-v", "error", "-show_entries", "stream=codec_type,codec_name",
                                "-of", "json", str(output),
                            ], check=True, capture_output=True, text=True, timeout=8)
                            streams = json.loads(probe.stdout)["streams"]
                            self.assertEqual({(row["codec_type"], row["codec_name"]) for row in streams}, codecs)
                finally:
                    for server, worker in zip(servers, workers):
                        server.shutdown()
                        worker.join(3)

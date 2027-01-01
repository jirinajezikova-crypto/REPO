import importlib.util
import json
import shutil
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.request import urlopen


spec = importlib.util.spec_from_file_location('progressive_bridge', Path(__file__).resolve().parents[1] / 'bridge.py')
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'ffmpeg and ffprobe required')
class ProgressiveAudioTest(unittest.TestCase):
    def test_progressive_mp4_yields_only_aac_to_tv_and_supports_resume(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / 'source.mp4'
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=s=160x90:r=5:d=4',
                '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-c:v', 'mpeg4', '-c:a', 'aac',
                '-threads', '1', '-movflags', '+faststart', '-y', str(source)], check=True, timeout=20)
            media = source.read_bytes()

            class Upstream(BaseHTTPRequestHandler):
                def log_message(self, *_args): pass
                def do_GET(self):
                    start = 0
                    header = self.headers.get('Range', '')
                    if header.startswith('bytes='):
                        start = int(header[6:].split('-', 1)[0])
                    if start >= len(media):
                        self.send_response(416)
                        self.end_headers()
                        return
                    self.send_response(206 if header else 200)
                    self.send_header('Content-Type', 'video/mp4')
                    self.send_header('Content-Length', str(len(media) - start))
                    self.send_header('Accept-Ranges', 'bytes')
                    if header:
                        self.send_header('Content-Range', 'bytes %d-%d/%d' % (start, len(media)-1, len(media)))
                    self.end_headers()
                    try: self.wfile.write(media[start:])
                    except (BrokenPipeError, ConnectionResetError): pass

            upstream = ThreadingHTTPServer(('127.0.0.1', 0), Upstream)
            local = ThreadingHTTPServer(('127.0.0.1', 0), bridge.Handler)
            television = ThreadingHTTPServer(('127.0.0.1', 0), bridge.Handler)
            servers = [upstream, local, television]
            workers = [threading.Thread(target=server.serve_forever, daemon=True) for server in servers]
            with patch.object(bridge, 'loopback', local, create=True), \
                 patch.object(bridge, 'TV', '127.0.0.1', create=True), \
                 patch.object(bridge, 'prefix', '/fixture/', create=True), \
                 patch.object(bridge, 'auth', 'synthetic', create=True), \
                 patch.object(bridge, 'UPSTREAM', upstream.server_address), patch.object(bridge, 'paths', {}):
                for worker in workers: worker.start()
                try:
                    token = bridge.remember('/videoplayback?fixture=1',
                        {'type':'video/mp4; codecs="mp4v.20.3, mp4a.40.2"'})
                    durations = []
                    for start in (0, 1, 2):
                        with self.subTest(start=start):
                            url = 'http://127.0.0.1:%d/fixture%s/audio.ts?start=%d' % (television.server_port, token, start)
                            with urlopen(url, timeout=15) as response:
                                result = response.read()
                            self.assertGreater(len(result), 1000)
                            output = Path(directory) / ('audio-%d.ts' % start)
                            output.write_bytes(result)
                            probe = subprocess.run(['ffprobe', '-v', 'error', '-show_entries',
                                'stream=codec_name,codec_type:format=duration', '-of', 'json', str(output)],
                                check=True, capture_output=True, text=True, timeout=10)
                            metadata = json.loads(probe.stdout)
                            streams = metadata['streams']
                            self.assertEqual([(s['codec_type'], s['codec_name']) for s in streams], [('audio', 'aac')])
                            durations.append(float(metadata['format']['duration']))
                    self.assertGreater(durations[0] - durations[1], 0.6)
                    self.assertGreater(durations[1] - durations[2], 0.6)
                    self.assertLess(durations[0] - durations[1], 1.4)
                    self.assertLess(durations[1] - durations[2], 1.4)
                finally:
                    for server in servers: server.shutdown()
                    for server in servers: server.server_close()
                    for worker in workers: worker.join(3)


if __name__ == '__main__':
    unittest.main()

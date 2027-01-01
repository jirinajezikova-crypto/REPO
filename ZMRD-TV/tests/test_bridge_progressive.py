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
from urllib.error import HTTPError
from urllib.request import urlopen


spec = importlib.util.spec_from_file_location('progressive_bridge', Path(__file__).resolve().parents[1] / 'bridge.py')
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'ffmpeg and ffprobe required')
class ProgressiveAudioTest(unittest.TestCase):
    def test_real_bridge_supports_audio_extraction_and_video_muxing(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / 'source.mp4'
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=s=160x90:r=5:d=4',
                '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac',
                '-threads', '1', '-movflags', '+faststart', '-y', str(source)], check=True, timeout=20)
            media = source.read_bytes()
            audio_source = Path(directory) / 'audio.mp4'
            subprocess.run(['ffmpeg', '-v', 'error', '-i', str(source), '-vn', '-c:a', 'copy',
                '-movflags', '+faststart', '-y', str(audio_source)], check=True, timeout=20)
            audio_media = audio_source.read_bytes()

            video_source = Path(directory) / 'video.mp4'
            subprocess.run(['ffmpeg', '-v', 'error', '-i', str(source), '-an', '-c:v', 'copy',
                '-movflags', '+faststart', '-y', str(video_source)], check=True, timeout=20)
            video_media = video_source.read_bytes()

            class Upstream(BaseHTTPRequestHandler):
                def log_message(self, *_args): pass
                def do_GET(self):
                    if self.path.startswith('/api/v1/videos/'):
                        payload = json.dumps({'adaptiveFormats':[{'itag':141,
                            'type':'audio/mp4; codecs="mp4a.40.2"',
                            'url':'/videoplayback?fixture=audio141'}]}).encode()
                        self.send_response(200)
                        self.send_header('Content-Length', str(len(payload)))
                        self.end_headers()
                        self.wfile.write(payload)
                        return
                    if self.path == '/videoplayback?fixture=unavailable':
                        self.send_error(404)
                        return
                    payload = {'/videoplayback?fixture=audio141': audio_media,
                               '/videoplayback?fixture=video': video_media}.get(self.path, media)
                    start = 0
                    header = self.headers.get('Range', '')
                    if header.startswith('bytes='):
                        start = int(header[6:].split('-', 1)[0])
                    if start >= len(payload):
                        self.send_response(416)
                        self.end_headers()
                        return
                    self.send_response(206 if header else 200)
                    self.send_header('Content-Type', 'video/mp4')
                    self.send_header('Content-Length', str(len(payload) - start))
                    self.send_header('Accept-Ranges', 'bytes')
                    if header:
                        self.send_header('Content-Range', 'bytes %d-%d/%d' % (start, len(payload)-1, len(payload)))
                    self.end_headers()
                    try: self.wfile.write(payload[start:])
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
                        {'type':'video/mp4; codecs="avc1.42C00B, mp4a.40.2"'})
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
                    metadata_url = 'http://127.0.0.1:%d/fixture/api/v1/videos/abcdefghi01?local=true' % television.server_port
                    with urlopen(metadata_url, timeout=10) as response:
                        alternative = json.load(response)['adaptiveFormats'][0]
                    self.assertEqual(alternative['itag'], 141)
                    url = 'http://127.0.0.1:%d/fixture%s/audio.ts' % (television.server_port, alternative['url'])
                    with urlopen(url, timeout=15) as response:
                        data = response.read()
                    self.assertGreater(len(data), 1000)
                    output = Path(directory) / 'alternative.ts'
                    output.write_bytes(data)
                    probe = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_name,codec_type',
                        '-of', 'json', str(output)], check=True, capture_output=True, text=True, timeout=10)
                    streams = json.loads(probe.stdout)['streams']
                    self.assertEqual([(s['codec_type'], s['codec_name']) for s in streams], [('audio', 'aac')])
                    base = 'http://127.0.0.1:%d/fixture' % television.server_port
                    video_token = bridge.remember('/videoplayback?fixture=video',
                        {'type':'video/mp4; codecs="avc1.42C00B"'}).split('/')[-1]
                    audio_token = alternative['url'].split('/')[-1]
                    joined = Path(directory) / 'joined.ts'
                    with urlopen(f'{base}/join/{video_token}/{audio_token}/stream.ts', timeout=15) as response:
                        joined.write_bytes(response.read())
                    probe = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_name,codec_type',
                        '-of', 'json', str(joined)], check=True, capture_output=True, text=True, timeout=10)
                    self.assertEqual([(row['codec_type'], row['codec_name']) for row in json.loads(probe.stdout)['streams']],
                                     [('video', 'h264'), ('audio', 'aac')])

                    broken = bridge.remember('/videoplayback?fixture=unavailable',
                                             {'type':'audio/mp4; codecs="mp4a.40.2"'})
                    with self.assertRaises(HTTPError) as error:
                        urlopen(f'{base}{broken}/audio.ts', timeout=15)
                    with error.exception as response:
                        self.assertEqual(response.code, 502)
                finally:
                    for server in servers: server.shutdown()
                    for server in servers: server.server_close()
                    for worker in workers: worker.join(3)


if __name__ == '__main__':
    unittest.main()

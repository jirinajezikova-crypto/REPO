import importlib.util
import io
import itertools
import subprocess
import sys
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch


spec = importlib.util.spec_from_file_location('streaming_bridge', Path(__file__).resolve().parents[1] / 'bridge.py')
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class ObservedWriter(io.BytesIO):
    def __init__(self):
        super().__init__()
        self.first_write = threading.Event()

    def write(self, data):
        size = super().write(data)
        self.first_write.set()
        return size


def output_handler(headers=None, command='GET'):
    output = ObservedWriter()
    status, response_headers = [], {}
    return SimpleNamespace(headers=headers or {}, command=command, wfile=output,
        send_response=status.append, send_error=status.append, send_header=lambda key, value: response_headers.update({key: value}),
        end_headers=lambda: None, status=status, response_headers=response_headers)


class StreamingTest(unittest.TestCase):
    def test_expired_recent_link_is_evicted_before_less_recent_live_links(self):
        now = [0.0]
        counter = itertools.count()
        with (patch.object(bridge, 'paths', {}),
              patch.object(bridge, 'path_expiry_floor', 0.0),
              patch.object(bridge.time, 'monotonic', side_effect=lambda: now[0]),
              patch.object(bridge.secrets, 'token_urlsafe', side_effect=lambda _: f'{next(counter):024d}')):
            first = bridge.remember('/videoplayback?fixture=old').split('/')[-1]
            now[0] = 1800.0
            live = [bridge.remember('/videoplayback?fixture=live').split('/')[-1] for _ in range(4095)]
            self.assertEqual(bridge.lookup(first), '/videoplayback?fixture=old')
            now[0] = 3600.0
            bridge.remember('/videoplayback?fixture=new')
            self.assertEqual(len(bridge.paths), 4096)
            self.assertNotIn(first, bridge.paths)
            self.assertEqual(bridge.lookup(live[0]), '/videoplayback?fixture=live')

    def test_expired_streams_are_removed_before_valid_links_at_capacity(self):
        tokens = [f'{i:024d}' for i in range(4096)]
        live = ('/videoplayback?fixture=live', 200.0, {'type': 'video/mp4'})
        expired = ('/videoplayback?fixture=expired', 99.0, {'type': 'video/mp4'})
        entries = {token: live for token in tokens}
        entries[tokens[-1]] = expired
        with (patch.object(bridge, 'paths', entries),
              patch.object(bridge, 'path_expiry_floor', 99.0, create=True),
              patch.object(bridge.time, 'monotonic', return_value=100.0),
              patch.object(bridge.secrets, 'token_urlsafe', return_value='z' * 24)):
            bridge.remember('/videoplayback?fixture=new')
            self.assertEqual(len(entries), 4096)
            self.assertEqual(bridge.lookup(tokens[0]), live[0])
            self.assertNotIn(tokens[-1], entries)

    def test_cache_recovers_when_earliest_link_was_previously_evicted(self):
        entry = ('/videoplayback?fixture=live', 200.0, {'type': 'video/mp4'})
        entries = {f'{i:024d}': entry for i in range(4096)}
        now = [100.0]
        with (patch.object(bridge, 'paths', entries),
              patch.object(bridge, 'path_expiry_floor', 99.0, create=True),
              patch.object(bridge.time, 'monotonic', side_effect=lambda: now[0]),
              patch.object(bridge.secrets, 'token_urlsafe', side_effect=['y' * 24, 'z' * 24])):
            bridge.remember('/videoplayback?fixture=first')
            now[0] = 200.0
            bridge.remember('/videoplayback?fixture=second')
            self.assertEqual(set(entries), {'y' * 24, 'z' * 24})

    def test_recently_used_stream_survives_metadata_cache_pressure_without_extending_expiry(self):
        tokens = [f'{i:024d}' for i in range(4096)]
        deadline = time.monotonic() + 600
        entry = ('/videoplayback?fixture=active', deadline, {'type': 'video/mp4'})
        entries = {token: entry for token in tokens}
        handler = SimpleNamespace(server=object(), client_address=('127.0.0.1', 1), command='GET',
            path='/key/media/' + tokens[0], headers={}, forward=lambda path, direct: (path, direct),
            send_error=lambda status: ('error', status))
        with (patch.object(bridge, 'loopback', object(), create=True),
              patch.object(bridge, 'TV', '127.0.0.1', create=True),
              patch.object(bridge, 'prefix', '/key/', create=True),
              patch.object(bridge, 'paths', entries),
              patch.object(bridge.secrets, 'token_urlsafe', return_value='z' * 24)):
            self.assertEqual(bridge.Handler.handle_request(handler), ('/videoplayback?fixture=active', True))
            self.assertEqual(bridge.remember('/videoplayback?fixture=new'), '/media/' + 'z' * 24)
            self.assertEqual(len(entries), 4096)
            self.assertEqual(bridge.Handler.handle_request(handler), ('/videoplayback?fixture=active', True))
            self.assertEqual(entries[tokens[0]][1], deadline, 'use must not extend the one-hour lifetime')
            handler.path = '/key/media/' + tokens[1]
            self.assertEqual(bridge.Handler.handle_request(handler), ('error', 410))

    def test_expired_stream_is_not_revived_by_access(self):
        token = 'a' * 24
        entry = ('/videoplayback?fixture=expired', 100.0, {'type': 'video/mp4'})
        with (patch.object(bridge, 'paths', {token: entry}),
              patch.object(bridge.time, 'monotonic', return_value=100.0)):
            self.assertIsNone(bridge.lookup_entry(token))
            self.assertEqual(bridge.paths[token], entry)

    def test_stream_start_uses_one_snapshot_if_entry_is_evicted_during_lookup(self):
        media = 'a' * 24
        entry = ('/videoplayback?fixture=1', time.monotonic() + 30, {'type': 'video/mp4'})
        class EvictAfterRead(dict):
            def get(self, key, default=None):
                value = super().get(key, default)
                self.pop(key, None)
                return value
        handler = SimpleNamespace(server=object(), client_address=('127.0.0.1', 1), command='GET',
            path='/key/media/' + media, headers={}, forward=lambda path, direct: (path, direct),
            send_error=lambda status: ('error', status))
        with (patch.object(bridge, 'loopback', object(), create=True),
              patch.object(bridge, 'TV', '127.0.0.1', create=True),
              patch.object(bridge, 'prefix', '/key/', create=True),
              patch.object(bridge, 'paths', EvictAfterRead({media: entry}))):
            self.assertEqual(bridge.Handler.handle_request(handler), ('/videoplayback?fixture=1', True))
            self.assertEqual(bridge.Handler.handle_request(handler), ('error', 410))

    def test_progressive_aac_audio_route_preserves_direct_video_and_rejects_video_only(self):
        server = object()
        entries = {
            'a' * 24: ('/videoplayback?fixture=1', time.monotonic()+30,
                       {'type':'video/mp4; codecs="avc1.64001F, mp4a.40.2"'}),
            'b' * 24: ('/videoplayback?fixture=2', time.monotonic()+30,
                       {'type':'video/mp4; codecs="avc1.64001F"'}),
            'c' * 24: ('/videoplayback?fixture=3', time.monotonic()+30,
                       {'type':'video/mp4; codecs="avc1.64001F, mp4a.40.20"'}),
        }
        handler = SimpleNamespace(server=server, client_address=('127.0.0.1', 1), command='GET',
            headers={}, mux=lambda names,start,**kw:('mux',names,start,kw), forward=lambda path,media:('direct',path,media),
            send_error=lambda status:('error',status))
        with patch.object(bridge, 'loopback', object(), create=True), \
             patch.object(bridge, 'TV', '127.0.0.1', create=True), \
             patch.object(bridge, 'prefix', '/key/', create=True), patch.object(bridge, 'paths', entries):
            handler.path = '/key/media/' + 'a' * 24 + '/audio.ts?start=17'
            self.assertEqual(bridge.Handler.handle_request(handler), ('mux', ('a' * 24,), 17, {'trim':True}))
            handler.path = '/key/media/' + 'a' * 24
            self.assertEqual(bridge.Handler.handle_request(handler), ('direct', '/videoplayback?fixture=1', True))
            handler.path = '/key/media/' + 'b' * 24 + '/audio.ts'
            self.assertEqual(bridge.Handler.handle_request(handler), ('error',404))
            handler.path = '/key/media/' + 'c' * 24 + '/audio.ts'
            self.assertEqual(bridge.Handler.handle_request(handler), ('error',404))

    def test_direct_media_forwards_first_bytes_before_upstream_finishes(self):
        for chunked in (False, True):
            with self.subTest(chunked=chunked):
                release = threading.Event()
                received_headers = []

                class Upstream(BaseHTTPRequestHandler):
                    def log_message(self, *_args): pass
                    def do_GET(self):
                        received_headers.append(self.headers.get('Range'))
                        self.send_response(206)
                        self.send_header('Content-Type', 'video/mp4')
                        self.send_header('Content-Range', 'bytes 10-15/16')
                        if chunked: self.send_header('Transfer-Encoding', 'chunked')
                        else: self.send_header('Content-Length', '6')
                        self.end_headers()
                        self.wfile.write(b'3\r\nabc\r\n' if chunked else b'abc')
                        self.wfile.flush()
                        release.wait(4)
                        self.wfile.write(b'3\r\ndef\r\n0\r\n\r\n' if chunked else b'def')
                        self.wfile.flush()

                server = ThreadingHTTPServer(('127.0.0.1', 0), Upstream)
                server_thread = threading.Thread(target=server.serve_forever, daemon=True)
                server_thread.start()
                handler = output_handler({'Range': 'bytes=10-'})
                failures = []
                def forward():
                    try: bridge.Handler.forward(handler, '/videoplayback?fixture=1', True)
                    except Exception as exc: failures.append(exc)
                try:
                    with patch.object(bridge, 'UPSTREAM', server.server_address), \
                         patch.object(bridge, 'auth', 'synthetic', create=True):
                        worker = threading.Thread(target=forward, daemon=True)
                        worker.start()
                        try:
                            delivered_before_end = handler.wfile.first_write.wait(1)
                        finally:
                            release.set()
                            worker.join(4)
                    self.assertFalse(worker.is_alive())
                    self.assertFalse(failures)
                    self.assertTrue(delivered_before_end, 'first bytes must arrive before the source finishes')
                    self.assertEqual(handler.wfile.getvalue(), b'abcdef')
                    self.assertEqual(received_headers, ['bytes=10-'])
                    self.assertEqual(handler.status, [206])
                    self.assertEqual(handler.response_headers['Content-Range'], 'bytes 10-15/16')
                finally:
                    release.set()
                    server.shutdown()
                    server.server_close()
                    server_thread.join(4)

    def test_header_deadline_does_not_interrupt_a_progressing_media_stream(self):
        class Upstream(BaseHTTPRequestHandler):
            def log_message(self, *_args): pass
            def do_GET(self):
                self.send_response(200)
                self.send_header('Content-Length', '6')
                self.end_headers()
                for part in (b'abc', b'd', b'e', b'f'):
                    self.wfile.write(part)
                    self.wfile.flush()
                    time.sleep(.08)

        with ThreadingHTTPServer(('127.0.0.1', 0), Upstream) as upstream:
            worker = threading.Thread(target=upstream.serve_forever, daemon=True)
            worker.start()
            handler = output_handler()
            try:
                with (patch.object(bridge, 'UPSTREAM', upstream.server_address),
                      patch.object(bridge, 'auth', 'synthetic', create=True),
                      patch.object(bridge, 'RESPONSE_HEADER_TIMEOUT', .15)):
                    started = time.monotonic()
                    bridge.Handler.forward(handler, '/videoplayback?fixture=1', True)
                    self.assertGreater(time.monotonic() - started, .15)
                    self.assertEqual(handler.wfile.getvalue(), b'abcdef')
            finally:
                upstream.shutdown()
                worker.join(2)

    def test_direct_mp4_forwards_tail_count_and_preserves_unsatisfied_range_size(self):
        payload = b'0123456789'
        requested = []

        class Upstream(BaseHTTPRequestHandler):
            def log_message(self, *_args): pass
            def do_GET(self):
                value = self.headers.get('Range')
                requested.append(value)
                if value == 'bytes=20-':
                    self.send_response(416)
                    self.send_header('Content-Range', 'bytes */10')
                    data = b'error body'
                elif value == 'bytes=-4':
                    self.send_response(206)
                    self.send_header('Content-Range', 'bytes 6-9/10')
                    data = payload[-4:]
                else:
                    self.send_response(200)
                    data = payload
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        with ThreadingHTTPServer(('127.0.0.1', 0), Upstream) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                with patch.object(bridge, 'UPSTREAM', server.server_address), \
                     patch.object(bridge, 'auth', 'synthetic', create=True):
                    for value, status, expected_range, data in (
                        ('bytes=-4', [206], 'bytes 6-9/10', b'6789'),
                        ('bytes=20-', [416], 'bytes */10', b''),
                        ('bytes=0-1,7-8', [200], None, payload),
                    ):
                        with self.subTest(value=value):
                            handler = output_handler({'Range': value})
                            bridge.Handler.forward(handler, '/videoplayback?fixture=mp4', True)
                            self.assertEqual(handler.status, status)
                            self.assertEqual(handler.response_headers.get('Content-Range'), expected_range)
                            self.assertEqual(handler.wfile.getvalue(), data)
                self.assertEqual(requested, ['bytes=-4', 'bytes=20-', None])
            finally:
                server.shutdown()
                worker.join(2)

    def test_direct_head_uses_upstream_head_and_falls_back_on_unsupported_method(self):
        for head_status, expected_requests in ((200, ['HEAD']), (405, ['HEAD', 'GET']), (501, ['HEAD', 'GET'])):
            with self.subTest(head_status=head_status):
                requests = []
                def request(method, *_args, **_kwargs):
                    requests.append(method)
                def respond():
                    return SimpleNamespace(status=head_status if requests[-1] == 'HEAD' else 200,
                                           getheader=lambda key: '42' if key == 'Content-Length' else None,
                                           read1=lambda _size: self.fail('HEAD must not read upstream media'))
                connection = SimpleNamespace(request=request, getresponse=respond, close=lambda: None)
                handler = output_handler(command='HEAD')
                with patch.object(bridge.http.client, 'HTTPConnection', return_value=connection), \
                     patch.object(bridge, 'auth', 'synthetic', create=True):
                    bridge.Handler.forward(handler, '/videoplayback?fixture=head', True)
                self.assertEqual(requests, expected_requests)
                self.assertEqual(handler.status, [200])
                self.assertEqual(handler.response_headers.get('Content-Length'), '42')
                self.assertEqual(handler.wfile.getvalue(), b'')

    def test_mux_forwards_first_bytes_before_transcoder_finishes(self):
        handler = output_handler()
        original_popen = subprocess.Popen
        processes, failures = [], []
        def start_fake_transcoder(*_args, **_kwargs):
            proc = original_popen([sys.executable, '-u', '-c',
                "import os; os.write(1,b'abc'); os.read(0,1); os.write(1,b'def')"],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            processes.append(proc)
            return proc
        def mux():
            try: bridge.Handler.mux(handler, ('a' * 24,), 0)
            except Exception as exc: failures.append(exc)
        with patch.object(bridge, 'loopback', SimpleNamespace(server_port=12345), create=True), \
             patch.object(bridge.subprocess, 'Popen', side_effect=start_fake_transcoder):
            worker = threading.Thread(target=mux, daemon=True)
            worker.start()
            try:
                delivered_before_end = handler.wfile.first_write.wait(1)
            finally:
                if processes:
                    processes[0].stdin.write(b'x')
                    processes[0].stdin.close()
                worker.join(4)
                if worker.is_alive() and processes: processes[0].kill()
        self.assertFalse(worker.is_alive())
        self.assertFalse(failures)
        self.assertTrue(delivered_before_end, 'first bytes must arrive before the transcoder finishes')
        self.assertEqual(handler.wfile.getvalue(), b'abcdef')
        self.assertEqual(handler.status, [200])

    def test_mux_returns_bad_gateway_when_transcoder_exits_without_output(self):
        handler = output_handler()
        original_popen = subprocess.Popen
        def start_fake_transcoder(*_args, **_kwargs):
            return original_popen([sys.executable, '-c', 'raise SystemExit(1)'],
                                  stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        with patch.object(bridge, 'loopback', SimpleNamespace(server_port=12345), create=True), \
             patch.object(bridge.subprocess, 'Popen', side_effect=start_fake_transcoder):
            bridge.Handler.mux(handler, ('a' * 24,), 0)
        self.assertEqual(handler.status, [502])
        self.assertEqual(handler.wfile.getvalue(), b'')
        self.assertFalse(getattr(handler, 'started', False))

    def test_disconnect_stops_transcoder_and_releases_mux_slot(self):
        handler = output_handler()
        handler.wfile = SimpleNamespace(write=lambda _data: (_ for _ in ()).throw(BrokenPipeError()))
        original_popen = subprocess.Popen
        processes = []
        def start_fake_transcoder(*_args, **_kwargs):
            proc = original_popen([sys.executable, '-u', '-c',
                "import os,time; os.write(1,b'abc'); time.sleep(10)"],
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            processes.append(proc)
            return proc
        with patch.object(bridge, 'loopback', SimpleNamespace(server_port=12345), create=True), \
             patch.object(bridge.subprocess, 'Popen', side_effect=start_fake_transcoder):
            with self.assertRaises(BrokenPipeError):
                bridge.Handler.mux(handler, ('a' * 24,), 0)
        self.assertIsNotNone(processes[0].poll())
        self.assertTrue(bridge.slots.acquire(False))
        self.assertTrue(bridge.slots.acquire(False))
        bridge.slots.release()
        bridge.slots.release()

    def test_stalled_transcoder_is_stopped_and_releases_capacity(self):
        for first in (b'', b'abc'):
            with self.subTest(first=first):
                handler = output_handler()
                original_popen = subprocess.Popen
                processes, failures = [], []
                started = threading.Event()
                def start_fake_transcoder(*_args, **_kwargs):
                    proc = original_popen([sys.executable, '-u', '-c',
                        'import os; os.write(1,%r); os.read(0,1)' % first],
                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
                    processes.append(proc)
                    started.set()
                    return proc
                def mux():
                    try: bridge.Handler.mux(handler, ('a' * 24,), 0)
                    except Exception as exc: failures.append(exc)
                with patch.object(bridge, 'MUX_START_TIMEOUT', 0.2), \
                     patch.object(bridge, 'MUX_IDLE_TIMEOUT', 0.2), \
                     patch.object(bridge, 'loopback', SimpleNamespace(server_port=12345), create=True), \
                     patch.object(bridge.subprocess, 'Popen', side_effect=start_fake_transcoder):
                    worker = threading.Thread(target=mux, daemon=True)
                    worker.start()
                    try:
                        did_start = started.wait(2)
                        did_write = not first or handler.wfile.first_write.wait(2)
                        worker.join(1)
                        expired = not worker.is_alive()
                    finally:
                        if processes and worker.is_alive(): processes[0].kill()
                        worker.join(3)
                self.assertFalse(worker.is_alive())
                self.assertFalse(failures)
                self.assertTrue(did_start)
                self.assertTrue(did_write)
                self.assertTrue(expired, 'a stalled transcoder must not hold a slot indefinitely')
                self.assertEqual(handler.wfile.getvalue(), first)
                self.assertEqual(handler.status, [200] if first else [504])
                self.assertIsNotNone(processes[0].poll())
                self.assertTrue(bridge.slots.acquire(False))
                self.assertTrue(bridge.slots.acquire(False))
                bridge.slots.release()
                bridge.slots.release()

    def test_regular_output_resets_mux_idle_timeout(self):
        handler = output_handler()
        original_popen = subprocess.Popen
        def start_fake_transcoder(*_args, **_kwargs):
            return original_popen([sys.executable, '-u', '-c',
                "import os,time; [(os.write(1,b'x'),time.sleep(0.08)) for _ in range(6)]"],
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        with patch.object(bridge, 'MUX_IDLE_TIMEOUT', 0.25, create=True), \
             patch.object(bridge, 'loopback', SimpleNamespace(server_port=12345), create=True), \
             patch.object(bridge.subprocess, 'Popen', side_effect=start_fake_transcoder):
            bridge.Handler.mux(handler, ('a' * 24,), 0)
        self.assertEqual(handler.wfile.getvalue(), b'xxxxxx')

    def test_slow_tv_write_does_not_count_as_transcoder_idle_time(self):
        handler = output_handler()
        class SlowWriter(io.BytesIO):
            def write(self, data):
                if not self.tell(): threading.Event().wait(0.35)
                return super().write(data)
        handler.wfile = SlowWriter()
        original_popen = subprocess.Popen
        def start_fake_transcoder(*_args, **_kwargs):
            return original_popen([sys.executable, '-u', '-c',
                "import os,time; os.write(1,b'abc'); time.sleep(0.08); os.write(1,b'def')"],
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        with patch.object(bridge, 'MUX_IDLE_TIMEOUT', 0.2, create=True), \
             patch.object(bridge, 'loopback', SimpleNamespace(server_port=12345), create=True), \
             patch.object(bridge.subprocess, 'Popen', side_effect=start_fake_transcoder):
            bridge.Handler.mux(handler, ('a' * 24,), 0)
        self.assertEqual(handler.wfile.getvalue(), b'abcdef')

    def test_head_does_not_start_or_read_media(self):
        handler = output_handler(command='HEAD')
        with patch.object(bridge, 'loopback', SimpleNamespace(server_port=12345), create=True), \
             patch.object(bridge.subprocess, 'Popen') as process:
            bridge.Handler.mux(handler, ('a' * 24,), 0)
        process.assert_not_called()
        self.assertEqual(handler.wfile.getvalue(), b'')

        response = SimpleNamespace(status=200, getheader=lambda _key: None,
                                   read1=lambda _size: self.fail('HEAD must not read the body'))
        connection = SimpleNamespace(request=lambda *_args, **_kwargs: None,
                                     getresponse=lambda: response, close=lambda: None)
        with patch.object(bridge.http.client, 'HTTPConnection', return_value=connection), \
             patch.object(bridge, 'auth', 'synthetic', create=True):
            bridge.Handler.forward(handler, '/videoplayback?fixture=1', True)
        self.assertEqual(handler.wfile.getvalue(), b'')


if __name__ == '__main__':
    unittest.main()

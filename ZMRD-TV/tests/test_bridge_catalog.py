import hashlib
import importlib.util
import io
import json
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("catalog_fixture_bridge", Path(__file__).resolve().parents[1] / "bridge.py")
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class TvCatalogTest(unittest.TestCase):
    def test_focused_folder_restores_the_page_and_unknown_focus_keeps_the_request(self):
        view = bridge.TV_CATALOG_ROOT + 'video'
        rows = [{'file': view + '/playlist/p' + str(i), 'filetype': 'directory', 'label': str(i)}
                for i in range(65)]
        with patch.object(bridge.tv_catalog, 'rows', return_value=('video', rows)):
            page = bridge.tv_catalog_page(view, 0, lambda _: None, rows[50]['file'])
            self.assertEqual(page['limits'], {'start': 28, 'end': 56, 'total': 65})
            self.assertEqual(page['files'][22]['file'], rows[50]['file'])
            page = bridge.tv_catalog_page(view, 28, lambda _: None, 'tizen://unknown')
            self.assertEqual(page['limits']['start'], 28)

    def test_catalog_body_keeps_the_existing_size_limit(self):
        with patch.object(bridge, 'CATALOG_BODY_TIMEOUT', 30):
            limit = bridge.CATALOG_MAX_BYTES
            self.assertEqual(len(bridge.read_catalog_body(io.BytesIO(b'x' * limit))), limit)
            with self.assertRaises(ValueError):
                bridge.read_catalog_body(io.BytesIO(b'x' * (limit + 1)))

    def test_slow_upstream_body_times_out_and_next_catalog_requests_recover(self):
        slow = threading.Event()
        slow_header = threading.Event()
        slow.set()
        payload = json.dumps({'playlists': {'songs': {'title': 'Hudba', 'music': True},
                                             'clips': {'title': 'Videa', 'music': False}}}).encode()

        class Upstream(BaseHTTPRequestHandler):
            def log_message(self, *_args): pass
            def do_GET(self):
                delayed = slow.is_set()
                body = b'{"playlists":{}}' if delayed else payload
                if slow_header.is_set():
                    header = (b'HTTP/1.1 200 OK\r\nContent-Length: ' + str(len(body)).encode() +
                              b'\r\nConnection: close\r\n\r\n')
                    try:
                        for byte in header[:20]:
                            self.wfile.write(bytes([byte]))
                            self.wfile.flush()
                            time.sleep(.04)
                        self.wfile.write(header[20:] + body)
                    except (BrokenPipeError, ConnectionResetError):
                        pass
                    return
                self.send_response(200)
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                try:
                    if delayed:
                        for byte in body:
                            self.wfile.write(bytes([byte]))
                            self.wfile.flush()
                            time.sleep(.04)
                    else:
                        self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError):
                    pass

        with (ThreadingHTTPServer(('127.0.0.1', 0), Upstream) as upstream,
              ThreadingHTTPServer(('127.0.0.1', 0), bridge.Handler) as receiver):
            servers = (upstream, receiver)
            workers = [threading.Thread(target=server.serve_forever, daemon=True) for server in servers]
            for worker in workers: worker.start()
            base = f'http://127.0.0.1:{receiver.server_port}/paired/tv/catalog'
            def browse(kind):
                query = urlencode({'view': bridge.TV_CATALOG_ROOT + kind, 'start': 0})
                with urlopen(base + '?' + query, timeout=3) as response:
                    return json.load(response)
            catalog = bridge.TvCatalog()
            try:
                with (patch.object(bridge, 'loopback', object(), create=True),
                      patch.object(bridge, 'TV', '127.0.0.1', create=True),
                      patch.object(bridge, 'prefix', '/paired/', create=True),
                      patch.object(bridge, 'auth', 'Basic fixture', create=True),
                      patch.object(bridge, 'UPSTREAM', upstream.server_address),
                      patch.object(bridge, 'CATALOG_BODY_TIMEOUT', .15, create=True),
                      patch.object(bridge, 'tv_catalog', catalog)):
                    started = time.monotonic()
                    with self.assertRaises(HTTPError) as failure: browse('music')
                    with failure.exception as response: self.assertEqual(response.code, 502)
                    self.assertLess(time.monotonic() - started, 1.5)
                    self.assertFalse(catalog.inflight)
                    slow.clear()
                    slow_header.set()
                    with patch.object(bridge, 'CATALOG_HEADER_TIMEOUT', .15, create=True):
                        started = time.monotonic()
                        with self.assertRaises(HTTPError) as failure: browse('video')
                        with failure.exception as response: self.assertEqual(response.code, 502)
                        self.assertLess(time.monotonic() - started, .75)
                    self.assertFalse(catalog.inflight)
                    slow_header.clear()
                    self.assertIn('Hudba', [row['label'] for row in browse('music')['files']])
                    self.assertIn('Videa', [row['label'] for row in browse('video')['files']])
            finally:
                for server in servers: server.shutdown()
                for worker in workers: worker.join(2)

    def test_paired_tv_catalog_and_queue_keep_modes_and_playlist_order(self):
        root = "tizen://dir/tube-bridge/"
        requests = []
        now = [0]
        track = {"videoId": "abcdefghi01", "title": "Jedna", "artist": "Interpret", "lengthSeconds": 120}
        payloads = {
            "/api/p/yt/lib": {"playlists": {"audio": {"title": "Hudba", "music": True},
                                          "video": {"title": "Klipy"},
                                          "clips": {"title": "Videoklipy", "music": False}}},
            "/api/p/yt/pl?id=audio": {"items": [{**track, "title": f"Výskyt {i}"} for i in range(65)]},
            "/api/p/yt/music/search?q=A%26B&hl=cs&region=CZ": {"songs": [track]},
        }

        class Upstream(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def do_GET(self):
                if self.headers.get("Authorization") != "Basic fixture":
                    return self.send_error(403)
                requests.append(self.path)
                if self.path not in payloads:
                    return self.send_error(404)
                data = json.dumps(payloads[self.path]).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        with (ThreadingHTTPServer(("127.0.0.1", 0), Upstream) as upstream,
              ThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler) as receiver):
            servers = (upstream, receiver)
            workers = [threading.Thread(target=server.serve_forever, daemon=True) for server in servers]
            for worker in workers:
                worker.start()

            def get(route, prefix="paired", **params):
                base = f"http://127.0.0.1:{receiver.server_port}/{prefix}/tv/{route}"
                with urlopen(f"{base}?{urlencode(params)}", timeout=4) as response:
                    return json.load(response)

            def browse(view, start=0, prefix="paired"):
                return get("catalog", prefix, view=view, start=start)

            try:
                with (patch.object(bridge, "loopback", object(), create=True),
                      patch.object(bridge, "TV", "127.0.0.1", create=True),
                      patch.object(bridge, "prefix", "/paired/", create=True),
                      patch.object(bridge, "auth", "Basic fixture", create=True),
                      patch.object(bridge, "tv_queues", {}),
                      patch.object(bridge, "tv_catalog", bridge.TvCatalog(now=lambda: now[0])),
                      patch.object(bridge, "UPSTREAM", upstream.server_address)):
                    for view, prefix, status in ((root + "music", "different", 403),
                                                 (root + "video/likes", "paired", 400),
                                                 ("http://example.invalid/foo", "paired", 400)):
                        with self.assertRaises(HTTPError) as failure:
                            browse(view, prefix=prefix)
                        with failure.exception as response:
                            self.assertEqual(response.code, status)
                    self.assertFalse(requests)
                    music = browse(root + "music")["files"]
                    video = browse(root + "video")["files"]
                    self.assertEqual([row["label"] for row in music], ["Oblíbené", "Poslechnout znovu", "Hudba"])
                    self.assertEqual([row["label"] for row in video], ["Odběry", "Trendy", "Klipy", "Videoklipy"])
                    self.assertEqual(browse(root + "music/playlist/video")["files"], [])
                    self.assertNotIn("/api/p/yt/pl?id=video", requests)

                    before_paging = len(requests)
                    first = browse(music[2]["file"])
                    last = browse(music[2]["file"], 28)
                    self.assertEqual(first["limits"], {"start": 0, "end": 28, "total": 65})
                    self.assertEqual(last["limits"], {"start": 28, "end": 56, "total": 65})
                    self.assertEqual(first["files"][0]["artist"], ["Interpret"])
                    self.assertEqual(first["files"][0]["duration"], 120)
                    self.assertTrue(first["files"][0]["file"].endswith("/abcdefghi01"))
                    self.assertTrue(last["files"][1]["file"].endswith("/abcdefghi01/29"))
                    selected = last["files"][22]["file"]
                    focused = get("catalog", view=music[2]["file"], start=0, focus=selected)
                    self.assertEqual(focused["limits"], {"start": 28, "end": 56, "total": 65})
                    self.assertEqual(focused["files"][22]["file"], selected)
                    missing = get("catalog", view=music[2]["file"], start=0, focus="tizen://missing")
                    self.assertEqual(missing["limits"]["start"], 0)
                    opened = get("queue", view=music[2]["file"], file=selected)
                    token = opened["queueId"]
                    self.assertEqual((opened["kind"], opened["queueStart"], opened["queueSize"],
                                      opened["position"], opened["continuation"]), ("music", 50, 65, 0, False))
                    self.assertEqual(opened["items"][0]["title"], "Výskyt 50")
                    self.assertEqual(requests[before_paging:], ["/api/p/yt/lib", "/api/p/yt/pl?id=audio"])
                    third = browse(music[2]["file"], 56)
                    files = [row["file"] for page in (first, last, third) for row in page["files"]]
                    digest = hashlib.sha256("\n".join(files).encode("utf-8")).hexdigest()
                    self.assertEqual(opened["queueOrigin"], music[2]["file"])
                    self.assertEqual(opened["queueOrder"], digest)
                    with (patch.object(bridge, "tv_queues", {}),
                          patch.object(bridge, "tv_catalog", bridge.TvCatalog())):
                        with self.assertRaises(HTTPError) as failure:
                            get("queue", token=token, position=50)
                        with failure.exception as response:
                            self.assertEqual(response.code, 410)
                        resumed = get("queue/resume", view=opened["queueOrigin"], position=50, order=opened["queueOrder"])
                        self.assertEqual((resumed["queueStart"], resumed["position"], resumed["items"]),
                                         (opened["queueStart"], opened["position"], opened["items"]))
                    reordered = hashlib.sha256("\n".join(reversed(files)).encode("utf-8")).hexdigest()
                    with self.assertRaises(HTTPError) as failure:
                        get("queue/resume", view=music[2]["file"], position=50, order=reordered)
                    with failure.exception as response:
                        self.assertEqual(response.code, 409)
                    found, = browse(root + "music/search?q=A%26B")["files"]
                    self.assertTrue(found["file"].endswith("/abcdefghi01?q=A%26B"))

                    # A continuation keeps the exact old order without depending on either the
                    # upstream playlist or EPG remaining available between two tracks.
                    payloads.pop("/api/p/yt/pl?id=audio")
                    request_count = len(requests)
                    previous = get("queue", token=token, position=49)
                    self.assertEqual((previous["queueStart"], previous["position"], previous["continuation"]),
                                     (0, 49, True))
                    self.assertEqual(previous["items"][49]["title"], "Výskyt 49")
                    for args, status in (
                        ({"prefix": "different", "token": token, "position": 0}, 403),
                        ({"token": token, "position": 65}, 400),
                        ({"token": "x" * 24, "position": 0}, 410),
                    ):
                        with self.assertRaises(HTTPError) as failure:
                            get("queue", **args)
                        with failure.exception as response:
                            self.assertEqual(response.code, status)
                    self.assertEqual(len(requests), request_count)

                    # During a brief outage, a visible page and a new queue can
                    # use the same snapshot. After expiry, retry a failed fetch
                    # instead of replacing the cache with an empty success.
                    self.assertEqual(browse(music[2]["file"], 28), last)
                    replay = get("queue", view=music[2]["file"], file=selected)
                    self.assertEqual(replay["items"], opened["items"])
                    self.assertEqual(len(requests), request_count)
                    now[0] += bridge.TV_CATALOG_TTL
                    with self.assertRaises(HTTPError) as failure:
                        browse(music[2]["file"], 28)
                    with failure.exception as response:
                        self.assertEqual(response.code, 502)
                    payloads["/api/p/yt/pl?id=audio"] = {"items": [track]}
                    refreshed = browse(music[2]["file"])
                    self.assertEqual(refreshed["limits"]["total"], 1)
                    self.assertEqual(refreshed["files"][0]["label"], "Jedna")
                    self.assertEqual(get("queue", token=token, position=49)["items"], previous["items"])

                    single = get("queue", view=root + "music/search?q=A%26B", file="")
                    self.assertEqual((single["queueId"], single["position"]), ("", 0))
                    self.assertNotIn("queueOrder", single)
                    kind, tracks, _ = bridge.tv_queues[token]
                    bridge.tv_queues[token] = kind, tracks, -1
                    with self.assertRaises(HTTPError) as failure:
                        get("queue", token=token, position=0)
                    with failure.exception as response:
                        self.assertEqual(response.code, 410)
                    with self.assertRaises(HTTPError) as failure:
                        get("queue", view=root + "music/playlist/video", file=selected)
                    with failure.exception as response:
                        self.assertEqual(response.code, 409)
                    self.assertNotIn("/api/p/yt/pl?id=video", requests)
            finally:
                for server, worker in zip(servers, workers):
                    server.shutdown()
                    worker.join(3)

    def test_overlapping_page_and_play_share_an_inflight_catalog_load(self):
        entered = threading.Event()
        follower = threading.Event()
        resume = threading.Event()
        requested = []
        source = bridge.TV_CATALOG_ROOT + "music/playlist/mix"

        def fetch(path):
            requested.append(path)
            if path == "/api/p/yt/lib":
                entered.set()
                if not resume.wait(3):
                    raise AssertionError("playlist load was not resumed")
                return {"playlists": {"mix": {"music": True}}}
            return {"items": [{"videoId": "abcdefghi01", "title": "Položka"}]}

        wait_for_result = bridge.wait

        def observe(futures, **kwargs):
            follower.set()
            return wait_for_result(futures, **kwargs)

        with (patch.object(bridge, "tv_catalog", bridge.TvCatalog()),
              patch.object(bridge, "wait", observe),
              ThreadPoolExecutor(max_workers=2) as pool):
            page = pool.submit(bridge.tv_catalog_page, source, 0, fetch)
            try:
                self.assertTrue(entered.wait(2))
                queue = pool.submit(bridge.tv_queue_open, source, "", fetch)
                self.assertTrue(follower.wait(2))
                self.assertEqual(requested, ["/api/p/yt/lib"])
            finally:
                resume.set()

            self.assertEqual(page.result(timeout=3)["files"][0]["label"], "Položka")
            self.assertEqual(queue.result(timeout=3)["items"][0]["title"], "Položka")
            self.assertEqual(requested, ["/api/p/yt/lib", "/api/p/yt/pl?id=mix"])

from concurrent.futures import Future, ThreadPoolExecutor
import json
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch

import epg_server as bridge


class TraktSessionTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        for name, value in (("DATA_DIR", temp.name), ("trakt_session_revision", 0),
                            ("trakt_session_epoch", 0), ("trakt_session_order", {}), ("trakt_list_revision", 0)):
            p = patch.object(bridge, name, value, create=True)
            p.start()
            self.addCleanup(p.stop)
        server = bridge.Server(("127.0.0.1", 0), bridge.Handler)
        runner = threading.Thread(target=server.serve_forever, daemon=True)
        runner.start()
        self.addCleanup(server.server_close)
        self.addCleanup(runner.join, 2)
        self.addCleanup(server.shutdown)
        self.base = f"http://127.0.0.1:{server.server_port}"
        self.old = {"access_token": "old-fixture", "refresh_token": "old-refresh", "client_id": "fixture",
                    "created_at": 1, "expires_in": 1}
        self.new = {"access_token": "new-fixture", "refresh_token": "new-refresh", "client_id": "fixture",
                    "created_at": 2, "expires_in": 1}

    def post(self, path, body, headers=None):
        data = b"" if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data,
                                     headers={"Content-Type": "application/json", **(headers or {})})
        with urllib.request.urlopen(req, timeout=3) as response:
            return json.load(response)

    def test_slow_trakt_refresh_bounds_followers_and_keeps_tv_controls_responsive(self):
        started, joined, release = threading.Event(), threading.Event(), threading.Event()
        count, guard = [0], threading.Lock()
        items = [{"n": "Čerstvý titul"}]

        class ObservedFuture(Future):
            def result(self, timeout=None):
                with guard:
                    count[0] += 1
                    if count[0] == 2:
                        joined.set()
                return super().result(timeout)

        def refresh(*args):
            started.set()
            if not release.wait(5):
                raise TimeoutError("Trakt fixture not released")
            return 200, items

        def get_list():
            with urllib.request.urlopen(self.base + '/trakt/list?tab=6', timeout=3) as response:
                return response.status, json.load(response)

        with (patch.object(bridge, 'trakt_list_mem', {}),
              patch.object(bridge, 'trakt_list_inflight', {}),
              patch.object(bridge, 'trakt_list_unavailable_until', {}),
              patch.object(bridge, 'trakt_list_wait_slots', threading.BoundedSemaphore(2), create=True),
              patch.object(bridge, 'Future', ObservedFuture),
              patch.object(bridge, 'refresh_trakt_list', side_effect=refresh) as upstream,
              patch.object(bridge, 'tv_state', dict(bridge.tv_state)),
              patch.object(bridge, 'tv_state_seen', None),
              patch.object(bridge, 'tv_report_trace', bridge.deque(maxlen=24)),
              ThreadPoolExecutor(max_workers=4) as pool):
            try:
                leader = pool.submit(get_list)
                self.assertTrue(started.wait(2))
                followers = [pool.submit(get_list) for _ in range(2)]
                self.assertTrue(joined.wait(2))
                result = self.post('/jsonrpc', {'id': 2, 'method': 'Files.GetDirectory',
                                               'params': {'directory': 'tizen://dir/trakt6'}})
                self.assertEqual(result['error']['code'], -32100)
                self.assertEqual(result['error']['message'], 'Seznam Trakt.tv se právě načítá')
                with self.assertRaises(urllib.error.HTTPError) as failure:
                    get_list()
                with failure.exception as error:
                    self.assertEqual(error.code, 503)
                self.assertEqual(self.post('/jsonrpc', {'id': 3, 'method': 'JSONRPC.Ping'})['result'], 'pong')
                self.assertTrue(self.post('/tv/state', {'page': 'play', 'playing': True, 'duration': 90, 'time': 30})['ok'])
                timing = self.post('/jsonrpc', {'id': 4, 'method': 'Player.GetProperties',
                                  'params': {'playerid': 1, 'properties': ['time', 'canseek']}})['result']
                self.assertTrue(timing['canseek'])
                self.assertEqual(timing['time']['seconds'], 30)
            finally:
                release.set()
            self.assertEqual(leader.result(timeout=2), (200, items))
            for follower in followers:
                self.assertEqual(follower.result(timeout=2), (200, items))
            upstream.assert_called_once()

    def test_busy_trakt_refresh_uses_only_recent_cache_for_unforced_reads(self):
        pending = Future()
        slots = threading.BoundedSemaphore(1)
        self.assertTrue(slots.acquire(blocking=False))
        key = (6, bridge.trakt_session_epoch, bridge.trakt_list_revision)
        old_items = [{'n': 'Poslední známý titul'}]
        cached = {'at': time.time() - 181, 'items': old_items}
        try:
            with (patch.object(bridge, 'trakt_list_mem', {6: cached}),
                  patch.object(bridge, 'trakt_list_inflight', {key: pending}),
                  patch.object(bridge, 'trakt_list_unavailable_until', {}),
                  patch.object(bridge, 'trakt_list_wait_slots', slots, create=True)):
                self.assertEqual(bridge.build_trakt_list(6), (200, old_items))
                self.assertEqual(bridge.build_trakt_list(6, force=True)[0], 503)
                cached['at'] = time.time() - 3601
                self.assertEqual(bridge.build_trakt_list(6)[0], 503)
        finally:
            slots.release()

    def test_failed_trakt_refresh_releases_the_follower_slot(self):
        joined = threading.Event()

        class ObservedFuture(Future):
            def result(self, timeout=None):
                joined.set()
                return super().result(timeout)

        pending, slots = ObservedFuture(), threading.BoundedSemaphore(1)
        key = (6, bridge.trakt_session_epoch, bridge.trakt_list_revision)
        with (patch.object(bridge, 'trakt_list_mem', {}),
              patch.object(bridge, 'trakt_list_inflight', {key: pending}),
              patch.object(bridge, 'trakt_list_unavailable_until', {}),
              patch.object(bridge, 'trakt_list_wait_slots', slots, create=True),
              ThreadPoolExecutor(max_workers=1) as pool):
            follower = pool.submit(bridge.build_trakt_list, 6)
            try:
                self.assertTrue(joined.wait(2))
            finally:
                pending.set_exception(RuntimeError('fixture failure'))
            with self.assertRaises(RuntimeError):
                follower.result(timeout=2)
            self.assertTrue(slots.acquire(blocking=False))
            slots.release()

    def test_late_proxy_refresh_cannot_restore_an_old_session(self):
        for replacement in (None, self.new):
            with self.subTest(replacement=bool(replacement)):
                started, release = threading.Event(), threading.Event()
                self.post('/trakt/session', self.old)
                def fake_http(kind, path, **_kwargs):
                    self.assertEqual((kind, path), ('auth', '/oauth/token'))
                    started.set()
                    self.assertTrue(release.wait(2))
                    return 200, b'{"access_token":"refreshed-old","refresh_token":"old-refresh"}'
                with patch.object(bridge, 'trakt_http', side_effect=fake_http), ThreadPoolExecutor(max_workers=2) as pool:
                    pending = pool.submit(self.post, '/trakt/auth/oauth/token',
                                          {'refresh_token': 'old-refresh', 'client_id': 'fixture'})
                    try:
                        self.assertTrue(started.wait(1))
                        self.post('/trakt/session', replacement)
                    finally:
                        release.set()
                    self.assertEqual(pending.result(timeout=2)['access_token'], 'refreshed-old')
                self.assertEqual(bridge.get_trakt_session(), replacement)

    def test_late_revoke_does_not_remove_a_new_session(self):
        started, release = threading.Event(), threading.Event()
        self.post('/trakt/session', self.old)
        def fake_http(kind, path, **_kwargs):
            self.assertEqual((kind, path), ('auth', '/oauth/revoke'))
            started.set()
            self.assertTrue(release.wait(2))
            return 200, b'{}'
        with patch.object(bridge, 'trakt_http', side_effect=fake_http), ThreadPoolExecutor(max_workers=2) as pool:
            pending = pool.submit(self.post, '/trakt/auth/oauth/revoke', {'token': 'old-fixture'})
            try:
                self.assertTrue(started.wait(1))
                self.post('/trakt/session', self.new)
            finally:
                release.set()
            pending.result(timeout=2)
        self.assertEqual(bridge.get_trakt_session(), self.new)

    def test_late_device_token_cannot_undo_sign_out(self):
        started, release = threading.Event(), threading.Event()
        def fake_http(kind, path, **_kwargs):
            self.assertEqual((kind, path), ('auth', '/oauth/device/token'))
            started.set()
            self.assertTrue(release.wait(2))
            return 200, b'{"access_token":"late-fixture"}'
        with patch.object(bridge, 'trakt_http', side_effect=fake_http), ThreadPoolExecutor(max_workers=2) as pool:
            pending = pool.submit(self.post, '/trakt/auth/oauth/device/token', {'code': 'fixture'})
            try:
                self.assertTrue(started.wait(1))
                self.post('/trakt/session', None)
            finally:
                release.set()
            pending.result(timeout=2)
        self.assertIsNone(bridge.get_trakt_session())

    def test_internal_refresh_does_not_block_or_overwrite_a_new_account(self):
        started, release = threading.Event(), threading.Event()
        self.post('/trakt/session', self.old)
        def fake_http(kind, path, *args, **_kwargs):
            self.assertEqual((kind, path), ('auth', '/oauth/token'))
            started.set()
            self.assertTrue(release.wait(2))
            return 200, b'{"access_token":"refreshed-old"}'
        with patch.object(bridge, 'trakt_http', side_effect=fake_http), ThreadPoolExecutor(max_workers=2) as pool:
            pending = pool.submit(bridge.refresh_trakt_session_if_needed)
            try:
                self.assertTrue(started.wait(1))
                self.post('/trakt/session', self.new)
            finally:
                release.set()
            self.assertIsNone(pending.result(timeout=2))
        self.assertEqual(bridge.get_trakt_session(), self.new)

    def test_same_client_out_of_order_session_updates_are_ignored(self):
        def path(number):
            return f'/trakt/session?sync=tv-fixture&seq={number}'
        self.post(path(1), self.old)
        self.post(path(3), None)
        self.post(path(2), self.old)
        self.assertIsNone(bridge.get_trakt_session())
        self.post(path(4), self.new)
        self.assertEqual(bridge.get_trakt_session(), self.new)

    def test_matching_proxy_refresh_and_revoke_still_update_session(self):
        self.post('/trakt/session', self.old)
        def fake_http(kind, path, **_kwargs):
            if path == '/oauth/token':
                return 200, b'{"access_token":"refreshed","refresh_token":"rotated"}'
            self.assertEqual(path, '/oauth/revoke')
            return 200, b'{}'
        with patch.object(bridge, 'trakt_http', side_effect=fake_http):
            self.post('/trakt/auth/oauth/token', {'refresh_token': 'old-refresh', 'client_id': 'fixture'})
            self.assertEqual(bridge.get_trakt_session()['access_token'], 'refreshed')
            self.post('/trakt/auth/oauth/revoke', {'token': 'refreshed'})
        self.assertIsNone(bridge.get_trakt_session())

    def test_concurrent_refreshes_share_the_refreshed_session(self):
        started, release, calls = threading.Event(), threading.Event(), []
        self.post('/trakt/session', self.old)
        def fake_http(kind, path, *args, **_kwargs):
            calls.append((kind, path))
            started.set()
            self.assertTrue(release.wait(2))
            return 200, json.dumps({'access_token': 'refreshed', 'refresh_token': 'rotated',
                                    'created_at': int(time.time()), 'expires_in': 86400}).encode()
        with patch.object(bridge, 'trakt_http', side_effect=fake_http), ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(bridge.refresh_trakt_session_if_needed)
            try:
                self.assertTrue(started.wait(1))
                second = pool.submit(bridge.refresh_trakt_session_if_needed)
            finally:
                release.set()
            self.assertEqual(first.result(timeout=2)['access_token'], 'refreshed')
            self.assertEqual(second.result(timeout=2)['access_token'], 'refreshed')
        self.assertEqual(calls, [('auth', '/oauth/token')])

    def test_same_session_sync_does_not_discard_a_valid_refresh(self):
        started, release = threading.Event(), threading.Event()
        self.post('/trakt/session', self.old)
        def fake_http(kind, path, *args, **_kwargs):
            started.set()
            self.assertTrue(release.wait(2))
            return 200, b'{"access_token":"refreshed","refresh_token":"rotated"}'
        with patch.object(bridge, 'trakt_http', side_effect=fake_http), ThreadPoolExecutor(max_workers=2) as pool:
            pending = pool.submit(bridge.refresh_trakt_session_if_needed)
            try:
                self.assertTrue(started.wait(1))
                self.post('/trakt/session', self.old)
            finally:
                release.set()
            self.assertEqual(pending.result(timeout=2)['access_token'], 'refreshed')
        self.assertEqual(bridge.get_trakt_session()['refresh_token'], 'rotated')

    def test_old_authenticated_request_is_not_retried_under_new_account(self):
        started, release, tokens = threading.Event(), threading.Event(), []
        self.post('/trakt/session', {**self.old, 'created_at': int(time.time()), 'expires_in': 86400})
        def fake_http(kind, path, *args, **kwargs):
            self.assertEqual(kind, 'api')
            tokens.append(kwargs.get('token'))
            started.set()
            self.assertTrue(release.wait(2))
            return 401, b'{}'
        with patch.object(bridge, 'trakt_http', side_effect=fake_http), ThreadPoolExecutor(max_workers=2) as pool:
            pending = pool.submit(bridge.trakt_api_json, '/sync/watchlist/movies', auth=True)
            try:
                self.assertTrue(started.wait(1))
                self.post('/trakt/session', {**self.new, 'created_at': int(time.time()), 'expires_in': 86400})
            finally:
                release.set()
            self.assertEqual(pending.result(timeout=2)[0], 401)
        self.assertEqual(tokens, ['old-fixture'])


    def test_inflight_list_cannot_restore_old_account_items_after_switch(self):
        started, release = threading.Event(), threading.Event()
        self.post('/trakt/session', self.old)
        def fake_api(path, **kwargs):
            if '/movies' not in path:
                return 200, []
            title = 'Previous account' if bridge.get_trakt_session()['access_token'] == 'old-fixture' else 'Current account'
            return 200, [{"movie": {"title": title, "ids": {"trakt": 42}}}]
        def enrich(items, **kwargs):
            if items[0]["n"] == 'Previous account':
                started.set()
                self.assertTrue(release.wait(3))
            return items
        with (patch.object(bridge, 'trakt_api_json', side_effect=fake_api),
              patch.object(bridge, 'enrich_cs_titles', side_effect=enrich),
              patch.object(bridge, 'enrich_trakt_images_bg'),
              patch.object(bridge, 'trakt_list_mem', {}), ThreadPoolExecutor(max_workers=2) as pool):
            pending = pool.submit(bridge.build_trakt_list, 6)
            try:
                self.assertTrue(started.wait(2))
                self.post('/trakt/session', self.new)
                self.assertEqual(bridge.build_trakt_list(6)[1][0]["n"], 'Current account')
            finally:
                release.set()
            self.assertEqual(pending.result(timeout=2)[0], 401)
            self.assertEqual(bridge.build_trakt_list(6)[1][0]["n"], 'Current account')


    def test_successful_scrobble_prevents_inflight_list_from_repopulating_cache(self):
        started, release = threading.Event(), threading.Event()
        self.post('/trakt/session', self.old)
        progress = [15]
        def fake_api(path, **kwargs):
            if '/playback/movies' in path:
                return 200, [{"movie": {"title": "Film", "ids": {"trakt": 42}}, "progress": progress[0]}]
            return 200, []
        def enrich(items, **kwargs):
            if items[0]["progress"] == 15:
                started.set()
                self.assertTrue(release.wait(3))
            return items
        with (patch.object(bridge, 'trakt_api_json', side_effect=fake_api),
              patch.object(bridge, 'trakt_http', return_value=(201, b'{}')),
              patch.object(bridge, 'enrich_cs_titles', side_effect=enrich),
              patch.object(bridge, 'enrich_trakt_images_bg'),
              patch.object(bridge, 'trakt_list_mem', {}), ThreadPoolExecutor(max_workers=2) as pool):
            pending = pool.submit(bridge.build_trakt_list, 5)
            try:
                self.assertTrue(started.wait(2))
                progress[0] = 51
                self.post('/trakt/api/scrobble/pause', {"progress": 51})
            finally:
                release.set()
            self.assertEqual(pending.result(timeout=2)[0], 200)
            self.assertNotIn(5, bridge.trakt_list_mem)
            self.assertEqual(bridge.build_trakt_list(5)[1][0]["progress"], 51)


    def test_next_episode_scan_is_bounded_and_stops_on_service_failure(self):
        watched = [{"show": {"ids": {"trakt": n}}} for n in range(1, 20)]
        movie = {"movie": {"title": "Paused film", "ids": {"trakt": 42}}, "progress": 50}
        for status, expected_calls in ((200, 6), (503, 1)):
            with self.subTest(status=status):
                progress_calls = []
                def api(path, **kwargs):
                    if "/progress/watched?" in path:
                        progress_calls.append(path)
                        return status, {"completed": 1, "aired": 1}
                    if path.startswith("/sync/watched/shows"):
                        return 200, watched
                    return 200, [movie] if "/playback/movies" in path else []
                with (patch.object(bridge, 'trakt_list_mem', {}),
                      patch.object(bridge, 'trakt_api_json', side_effect=api),
                      patch.object(bridge, 'enrich_cs_titles', side_effect=lambda items, **kw: items),
                      patch.object(bridge, 'enrich_trakt_images_bg')):
                    code, rows = bridge.build_trakt_list(5, force=True)
                    self.assertEqual(code, 200)
                    self.assertEqual([item["n"] for item in rows], ["Paused film"])
                    self.assertEqual(len(progress_calls), expected_calls)

    def test_incomplete_watchlist_refresh_keeps_snapshot_until_complete_response(self):
        now = time.time()
        saved = {"at": now - 300, "items": [{"n": "Saved movie"}, {"n": "Saved show"}]}
        movie = {"movie": {"title": "New movie", "ids": {"trakt": 42}}}
        with (patch.object(bridge.time, 'time', return_value=now) as clock,
              patch.object(bridge, 'trakt_list_mem', {7: saved}),
              patch.object(bridge, 'trakt_api_json', side_effect=[
                  (200, [movie]), (503, None), (200, []), (200, [])
              ]) as upstream,
              patch.object(bridge, 'enrich_cs_titles', side_effect=lambda items, **kw: items),
              patch.object(bridge, 'enrich_trakt_images_bg')):
            self.assertEqual(bridge.build_trakt_list(7, force=True), (200, saved["items"]))
            self.assertIs(bridge.trakt_list_mem[7], saved)
            clock.return_value = now + 29
            self.assertEqual(bridge.build_trakt_list(7), (200, saved["items"]))
            self.assertEqual(upstream.call_count, 2)
            clock.return_value = now + 31
            self.assertEqual(bridge.build_trakt_list(7), (200, []))
            self.assertEqual(bridge.trakt_list_mem[7]["items"], [])

    def test_malformed_watchlist_rows_do_not_replace_a_complete_snapshot(self):
        saved = {"at": time.time() - 300, "items": [{"n": "Saved film"}]}
        for bad in (None, {"show": "Not a show"}):
            with (self.subTest(bad=bad),
                patch.object(bridge, 'trakt_list_mem', {7: saved}),
                patch.object(bridge, 'trakt_api_json', side_effect=[(200, []), (200, [bad])]),
                patch.object(bridge, 'enrich_cs_titles', side_effect=lambda items, **kw: items),
                patch.object(bridge, 'enrich_trakt_images_bg'),
            ):
                self.assertEqual(bridge.build_trakt_list(7, force=True), (200, saved["items"]))
                self.assertIs(bridge.trakt_list_mem[7], saved)

    def test_recommendations_outage_does_not_cache_an_empty_list(self):
        now = time.time()
        with (patch.object(bridge.time, 'time', return_value=now) as clock,
              patch.object(bridge, 'trakt_list_mem', {}),
              patch.object(bridge, 'trakt_list_unavailable_until', {}),
              patch.object(bridge, 'get_trakt_session', return_value=None),
              patch.object(bridge, 'trakt_api_json', return_value=(503, None)) as upstream):
            self.assertEqual(bridge.build_trakt_list(8)[0], 503)
            self.assertNotIn(8, bridge.trakt_list_mem)
            clock.return_value = now + 29
            self.assertEqual(bridge.build_trakt_list(8)[0], 503)
            self.assertEqual(upstream.call_count, 2)
            clock.return_value = now + 31
            upstream.return_value = (200, [])
            self.assertEqual(bridge.build_trakt_list(8), (200, []))
            self.assertEqual(upstream.call_count, 4)

    def test_proxy_list_reads_leave_cache_intact_but_successful_writes_clear_it(self):
        cached = {"at": time.time(), "items": [{"n": "Existing list"}]}
        with (patch.object(bridge, 'trakt_list_mem', {6: cached, 7: cached}),
              patch.object(bridge, 'trakt_http', return_value=(200, b'[]')) as upstream):
            for tab, name in ((6, 'favorites'), (7, 'watchlist')):
                path = f'/trakt/api/sync/{name}'
                with urllib.request.urlopen(self.base + path + '/movies?limit=40', timeout=3) as response:
                    self.assertEqual(json.load(response), [])
                self.assertEqual(bridge.build_trakt_list(tab), (200, cached["items"]))
            self.assertEqual(upstream.call_count, 2)
            self.post('/trakt/api/sync/favorites/remove', {"movies": [{"ids": {"trakt": 42}}]})
            self.assertEqual(bridge.trakt_list_mem, {})


    def test_repeated_tv_session_sync_keeps_lists_until_credentials_change(self):
        self.post('/trakt/session?sync=tv-fixture&seq=1', self.old)
        cached = {"at": time.time(), "items": [{"n": "Existing list"}]}
        with (patch.object(bridge, 'trakt_list_mem', {6: cached}),
              patch.object(bridge, 'trakt_http', side_effect=AssertionError('cached read reached upstream'))):
            epoch = bridge.trakt_session_epoch
            self.post('/trakt/session?sync=tv-fixture&seq=2', {**self.old, 'name': 'Updated profile'})
            self.assertEqual(bridge.build_trakt_list(6), (200, cached["items"]))
            self.assertEqual(bridge.trakt_session_epoch, epoch)
            self.assertEqual(bridge.get_trakt_session()["name"], "Updated profile")
            self.post('/trakt/session?sync=tv-fixture&seq=3', {**self.old, 'client_id': 'different-client'})
            self.assertEqual(bridge.trakt_list_mem, {})
            self.assertGreater(bridge.trakt_session_epoch, epoch)


    def test_parallel_trakt_list_reads_share_work_without_blocking_a_new_account(self):
        started, joined, release = threading.Event(), threading.Event(), threading.Event()
        old_calls = []
        self.post('/trakt/session', self.old)

        class ObservedFuture(Future):
            def result(self, timeout=None):
                joined.set()
                return super().result(timeout)

        def fake_api(path, **kwargs):
            if '/movies' not in path:
                return 200, []
            old = bridge.get_trakt_session()['access_token'] == 'old-fixture'
            if old:
                old_calls.append(path)
                started.set()
                self.assertTrue(release.wait(5))
            title = "Old favourites" if old else "New favourites"
            return 200, [{"movie": {"title": title, "ids": {"trakt": 42}}}]

        with (patch.object(bridge, 'trakt_api_json', side_effect=fake_api),
              patch.object(bridge, 'enrich_cs_titles', side_effect=lambda items, **kw: items),
              patch.object(bridge, 'enrich_trakt_images_bg'),
              patch.object(bridge, 'Future', ObservedFuture),
              patch.object(bridge, 'trakt_list_mem', {}),
              ThreadPoolExecutor(max_workers=3) as pool):
            leader = pool.submit(bridge.build_trakt_list, 6)
            try:
                self.assertTrue(started.wait(2))
                follower = pool.submit(bridge.build_trakt_list, 6, True)
                self.assertTrue(joined.wait(2), 'same-list work should have one upstream request')
                self.assertEqual(len(old_calls), 1)
                self.post('/trakt/session', self.new)
                fresh = pool.submit(bridge.build_trakt_list, 6)
                self.assertEqual(fresh.result(timeout=2)[1][0]["n"], "New favourites")
            finally:
                release.set()
            self.assertEqual(leader.result(timeout=2)[0], 401)
            self.assertEqual(follower.result(timeout=2)[0], 401)
            self.assertEqual(bridge.build_trakt_list(6)[1][0]["n"], "New favourites")


if __name__ == '__main__':
    unittest.main()

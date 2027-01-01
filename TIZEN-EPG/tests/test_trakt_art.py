from concurrent.futures import Future, ThreadPoolExecutor
import tempfile
import threading
import unittest
from unittest.mock import patch

import epg_server as bridge


class TraktArtworkTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.now = [1000.0]
        for name, value in [('DATA_DIR', folder.name), ('trakt_img_mem', {}),
                            ('trakt_img_inflight', {}), ('trakt_img_retry_after', {}),
                            ('trakt_img_outage_until', 0.0), ('trakt_img_clock', lambda: self.now[0]),
                            ('trakt_img_slots', threading.BoundedSemaphore(4))]:
            self.enterContext(patch.object(bridge, name, value, create=True))
        self.api = self.enterContext(patch.object(bridge, 'trakt_api_json'))

    def test_temporary_failure_does_not_permanently_hide_artwork(self):
        self.api.side_effect = [(503, None), (200, {'images': {'poster': ['img.test/poster.jpg']}})]
        self.assertEqual(bridge.lookup_trakt_images('movie', {'trakt': 1}), {})
        self.assertNotIn('/trakt/movie/1', bridge.trakt_img_mem)
        self.assertEqual(bridge.lookup_trakt_images('movie', {'trakt': 2}), {})
        self.assertEqual(self.api.call_count, 1)
        self.now[0] += 31
        result = bridge.lookup_trakt_images('movie', {'trakt': 1})
        self.assertEqual(result['poster'], 'https://img.test/poster.jpg')
        self.assertEqual(bridge.lookup_trakt_images('movie', {'trakt': 1}), result)
        self.assertEqual(self.api.call_count, 2)

    def test_legacy_empty_cache_can_recover_without_blocking_cached_only_use(self):
        bridge.trakt_img_mem['/trakt/show/2'] = {}
        self.assertEqual(bridge.lookup_trakt_images('show', {'trakt': 2}, fetch_missing=False), {})
        self.api.assert_not_called()
        self.api.return_value = (200, {'images': {'poster': ['https://img.test/poster.jpg'],
                                                   'fanart': ['https://img.test/wide.jpg']}})
        result = bridge.lookup_trakt_images('show', {'trakt': 2})
        self.assertEqual(result, {'poster': 'https://img.test/poster.jpg', 'fanart': 'https://img.test/wide.jpg'})
        self.assertEqual(bridge.lookup_trakt_images('show', {'trakt': 2}, fetch_missing=False), result)

    def test_empty_artwork_is_checked_later_without_hammering(self):
        self.api.side_effect = [(200, {'images': {}}), (200, {'images': {'poster': ['img.test/new.jpg']}})]
        self.assertEqual(bridge.lookup_trakt_images('movie', {'trakt': 1}), {})
        self.assertEqual(bridge.lookup_trakt_images('movie', {'trakt': 1}), {})
        self.assertEqual(self.api.call_count, 1)
        self.now[0] += 3601
        self.assertEqual(bridge.lookup_trakt_images('movie', {'trakt': 1})['poster'], 'https://img.test/new.jpg')

    def test_malformed_artwork_response_does_not_poison_cache_or_other_titles(self):
        for response in [(200, []), (200, {'images': 'bad'}), (200, {'images': {'poster': [{}]}})]:
            with self.subTest(response=response):
                bridge.trakt_img_retry_after.clear()
                bridge.trakt_img_outage_until = 0
                self.api.side_effect = [response, (200, {'images': {'poster': ['img.test/good.jpg']}})]
                self.assertEqual(bridge.lookup_trakt_images('movie', {'trakt': 1}), {})
                self.assertNotIn('/trakt/movie/1', bridge.trakt_img_mem)
                bridge.trakt_img_mem.pop('/trakt/movie/2', None)
                self.assertEqual(bridge.lookup_trakt_images('movie', {'trakt': 2})['poster'], 'https://img.test/good.jpg')

    def test_concurrent_requests_for_one_title_share_one_lookup(self):
        entered, release, followers = threading.Event(), threading.Event(), threading.Event()
        lock = threading.Lock()
        count = [0]
        class CountingFuture(Future):
            def result(self, timeout=None):
                with lock:
                    count[0] += 1
                    if count[0] == 3:
                        followers.set()
                return super().result(timeout)
        def fetch(*_args, **_kwargs):
            entered.set()
            if not release.wait(3):
                raise TimeoutError('fixture not released')
            return 200, {'images': {'poster': ['img.test/poster.jpg']}}
        self.api.side_effect = fetch
        with patch.object(bridge, 'Future', CountingFuture), ThreadPoolExecutor(max_workers=4) as pool:
            futures = [pool.submit(bridge.lookup_trakt_images, 'show', {'trakt': 1}) for _ in range(4)]
            try:
                self.assertTrue(entered.wait(2))
                self.assertTrue(followers.wait(2))
            finally:
                release.set()
            self.assertEqual([f.result(timeout=2)['poster'] for f in futures], ['https://img.test/poster.jpg'] * 4)
        self.assertEqual(self.api.call_count, 1)

    def test_late_failure_does_not_replace_newer_cached_artwork(self):
        entered, release = threading.Event(), threading.Event()
        def fetch(*_args, **_kwargs):
            entered.set()
            if not release.wait(3):
                raise TimeoutError('fixture not released')
            return 503, None
        self.api.side_effect = fetch
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(bridge.lookup_trakt_images, 'movie', {'trakt': 1})
            try:
                self.assertTrue(entered.wait(2))
                with bridge.trakt_lock:
                    bridge.trakt_img_mem['/trakt/movie/1'] = {'poster': 'https://img.test/newer.jpg'}
            finally:
                release.set()
            self.assertEqual(pending.result(timeout=2)['poster'], 'https://img.test/newer.jpg')
        self.assertEqual(bridge.trakt_img_mem['/trakt/movie/1']['poster'], 'https://img.test/newer.jpg')

    def test_busy_artwork_service_does_not_block_iptv_or_play(self):
        entered, release = threading.Event(), threading.Event()
        def fetch(*_args, **_kwargs):
            entered.set()
            if not release.wait(3):
                raise TimeoutError('fixture not released')
            return 503, None
        self.api.side_effect = fetch
        with patch.object(bridge, 'tv_cmds', []), ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(bridge.lookup_trakt_images, 'movie', {'trakt': 1})
            try:
                self.assertTrue(entered.wait(2))
                self.assertEqual(bridge.lookup_trakt_images('movie', {'trakt': 1}, fetch_missing=False), {})
                for file in ('tizen://play?title=Film', 'tizen://channel/Station'):
                    result = bridge.handle_jsonrpc_one({'id': 1, 'method': 'Player.Open', 'params': {'item': {'file': file}}})
                    self.assertEqual(result['result'], 'OK')
                self.assertEqual([cmd['action'] for cmd in bridge.tv_cmds], ['search', 'tune'])
            finally:
                release.set()
            self.assertEqual(pending.result(timeout=2), {})

    def test_cached_artwork_remains_available_during_outage(self):
        bridge.trakt_img_mem['/trakt/movie/2'] = {'poster': 'https://img.test/saved.jpg'}
        self.api.side_effect = OSError('offline')
        self.assertEqual(bridge.lookup_trakt_images('movie', {'trakt': 1}), {})
        self.assertEqual(bridge.lookup_trakt_images('movie', {'trakt': 2})['poster'], 'https://img.test/saved.jpg')
        self.assertEqual(self.api.call_count, 1)

    def test_saturated_artwork_limit_returns_promptly_and_recovers(self):
        for _ in range(4):
            self.assertTrue(bridge.trakt_img_slots.acquire(blocking=False))
        try:
            self.assertEqual(bridge.lookup_trakt_images('movie', {'trakt': 1}), {})
            self.api.assert_not_called()
        finally:
            for _ in range(4):
                bridge.trakt_img_slots.release()
        self.now[0] += 6
        self.api.return_value = (200, {'images': {'poster': ['img.test/poster.jpg']}})
        self.assertEqual(bridge.lookup_trakt_images('movie', {'trakt': 1})['poster'], 'https://img.test/poster.jpg')

    def test_recovered_artwork_reaches_catalog_items_in_background(self):
        updated = threading.Event()
        class CatalogItem(dict):
            def __setitem__(self, key, value):
                super().__setitem__(key, value)
                if key == 'fanart':
                    updated.set()
        item = CatalogItem(traktType='show', traktIds={'trakt': 2}, poster='')
        bridge.trakt_img_mem['/trakt/show/2'] = {}
        self.api.return_value = (200, {'images': {'poster': ['img.test/poster.jpg'],
                                                   'fanart': ['img.test/wide.jpg']}})
        bridge.enrich_trakt_images_bg([item])
        self.assertTrue(updated.wait(2))
        self.assertEqual((item['poster'], item['fanart']),
                         ('https://img.test/poster.jpg', 'https://img.test/wide.jpg'))

    def test_concurrent_first_reads_share_one_artwork_cache(self):
        bridge.trakt_img_mem = None
        first_read, second_read, release = threading.Event(), threading.Event(), threading.Event()
        lock = threading.Lock()
        calls = [0]
        def read(_name, _default):
            with lock:
                calls[0] += 1
                number = calls[0]
            if number == 1:
                first_read.set()
                if not release.wait(3):
                    raise TimeoutError('fixture not released')
            else:
                second_read.set()
            return {}
        def second():
            cache = bridge.get_trakt_img_cache()
            cache['/trakt/movie/1'] = {'poster': 'https://img.test/saved.jpg'}
            return cache
        with patch.object(bridge, 'read_json_file', side_effect=read), ThreadPoolExecutor(max_workers=2) as pool:
            one = pool.submit(bridge.get_trakt_img_cache)
            try:
                self.assertTrue(first_read.wait(2))
                two = pool.submit(second)
                second_read.wait(0.1)
            finally:
                release.set()
            self.assertIs(one.result(timeout=2), two.result(timeout=2))
        self.assertEqual(calls[0], 1)
        self.assertEqual(bridge.trakt_img_mem['/trakt/movie/1']['poster'], 'https://img.test/saved.jpg')


if __name__ == '__main__':
    unittest.main()

from concurrent.futures import Future, ThreadPoolExecutor
import tempfile
import threading
import unittest
from unittest.mock import patch

import epg_server as bridge


class TranslationTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.now = [1000.0]
        for name, value in [('DATA_DIR', folder.name), ('trakt_trans_mem', {}),
                            ('trakt_trans_inflight', {}), ('trakt_trans_retry_after', {}),
                            ('trakt_trans_outage_until', 0.0), ('trakt_trans_clock', lambda: self.now[0]),
                            ('trakt_trans_slots', threading.BoundedSemaphore(4))]:
            self.enterContext(patch.object(bridge, name, value, create=True))
        self.api = self.enterContext(patch.object(bridge, 'trakt_api_json'))

    def test_temporary_failure_recovers_and_does_not_poison_cache(self):
        self.api.side_effect = [(503, None), (200, [{'title': 'Český název', 'overview': 'Popis'}])]
        self.assertEqual(bridge.lookup_cs_translation('movie', {'trakt': 1}), {})
        self.assertNotIn('/trakt/movie/1', bridge.trakt_trans_mem)
        self.assertEqual(bridge.lookup_cs_translation('movie', {'trakt': 2}), {})
        self.assertEqual(self.api.call_count, 1)
        self.now[0] += 31
        self.assertEqual(bridge.lookup_cs_translation('movie', {'trakt': 1})['title'], 'Český název')
        self.assertEqual(bridge.trakt_trans_mem['/trakt/movie/1']['title'], 'Český název')
        self.assertEqual(bridge.lookup_cs_translation('movie', {'trakt': 1})['title'], 'Český název')
        self.assertEqual(self.api.call_count, 2)

    def test_cached_translation_remains_available_during_outage(self):
        bridge.trakt_trans_mem['/trakt/movie/2'] = {'title': 'Uložený název'}
        self.api.side_effect = OSError('offline')
        self.assertEqual(bridge.lookup_cs_translation('movie', {'trakt': 1}), {})
        self.assertEqual(bridge.lookup_cs_translation('movie', {'trakt': 2})['title'], 'Uložený název')
        self.assertEqual(self.api.call_count, 1)

    def test_legacy_empty_entry_is_retried_and_enriched(self):
        bridge.trakt_trans_mem['/trakt/movie/1'] = {}
        self.api.return_value = (200, [{'title': 'Česky', 'overview': 'Popis'}])
        items = [{'u': '/trakt/movie/1', 'n': 'Original', 'origTitle': 'Original', 'y': '2020',
                  'traktType': 'movie', 'traktIds': {'trakt': 1}, 'poster': 'present'}]
        bridge.enrich_cs_titles(items)
        self.assertEqual((items[0]['n'], items[0]['overview']), ('Česky', 'Popis'))
        self.assertEqual(self.api.call_count, 1)

    def test_empty_result_is_retried_later_without_hammering(self):
        self.api.side_effect = [(200, []), (200, [{'title': 'Nově přeloženo'}])]
        self.assertEqual(bridge.lookup_cs_translation('show', {'trakt': 2}), {})
        self.assertEqual(bridge.lookup_cs_translation('show', {'trakt': 2}), {})
        self.assertEqual(self.api.call_count, 1)
        self.now[0] += 3601
        self.assertEqual(bridge.lookup_cs_translation('show', {'trakt': 2})['title'], 'Nově přeloženo')

    def test_backed_off_empty_entries_do_not_starve_other_titles(self):
        bridge.trakt_trans_mem['/trakt/movie/1'] = {}
        bridge.trakt_trans_retry_after['/trakt/movie/1'] = self.now[0] + 60
        self.api.return_value = (200, [{'title': 'Druhý'}])
        items = [{'u': f'/trakt/movie/{n}', 'n': f'Original {n}', 'traktType': 'movie',
                  'traktIds': {'trakt': n}, 'poster': 'present'} for n in (1, 2)]
        bridge.enrich_cs_titles(items, max_fetch=1)
        self.assertEqual([it['n'] for it in items], ['Original 1', 'Druhý'])
        self.assertEqual(self.api.call_count, 1)

    def test_malformed_response_is_not_saved_as_a_missing_translation(self):
        for response in [(200, {'error': 'bad'}), (200, [None]), (200, [{'title': ['bad']}])]:
            with self.subTest(response=response):
                bridge.trakt_trans_retry_after.clear()
                bridge.trakt_trans_outage_until = 0
                self.api.return_value = response
                self.assertEqual(bridge.lookup_cs_translation('movie', {'trakt': 1}), {})
                self.assertNotIn('/trakt/movie/1', bridge.trakt_trans_mem)

    def test_malformed_one_title_does_not_delay_other_translations(self):
        self.api.side_effect = [(200, [None]), (200, [{'title': 'Druhý'}])]
        self.assertEqual(bridge.lookup_cs_translation('movie', {'trakt': 1}), {})
        self.assertEqual(bridge.lookup_cs_translation('movie', {'trakt': 2})['title'], 'Druhý')

    def test_invalid_cached_value_does_not_replace_the_title_during_backoff(self):
        bridge.trakt_trans_mem['/trakt/movie/1'] = {'title': '   '}
        bridge.trakt_trans_retry_after['/trakt/movie/1'] = self.now[0] + 60
        items = [{'u': '/trakt/movie/1', 'n': 'Original', 'traktType': 'movie',
                  'traktIds': {'trakt': 1}, 'poster': 'present'}]
        bridge.enrich_cs_titles(items)
        self.assertEqual(items[0]['n'], 'Original')
        self.api.assert_not_called()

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
            return 200, [{'title': 'Česky'}]
        self.api.side_effect = fetch
        with patch.object(bridge, 'Future', CountingFuture):
            with ThreadPoolExecutor(max_workers=4) as pool:
                futures = [pool.submit(bridge.lookup_cs_translation, 'show', {'trakt': 1}) for _ in range(4)]
                try:
                    self.assertTrue(entered.wait(2))
                    self.assertTrue(followers.wait(2))
                finally:
                    release.set()
                self.assertEqual([f.result(timeout=2)['title'] for f in futures], ['Česky'] * 4)
        self.assertEqual(self.api.call_count, 1)

    def test_existing_positive_translation_is_not_overwritten_by_a_late_failure(self):
        entered, release = threading.Event(), threading.Event()
        def fetch(*_args, **_kwargs):
            entered.set()
            if not release.wait(3):
                raise TimeoutError('fixture not released')
            return 503, None
        self.api.side_effect = fetch
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(bridge.lookup_cs_translation, 'movie', {'trakt': 1})
            try:
                self.assertTrue(entered.wait(2))
                with bridge.trakt_lock:
                    bridge.trakt_trans_mem['/trakt/movie/1'] = {'title': 'Novější'}
            finally:
                release.set()
            self.assertEqual(pending.result(timeout=2)['title'], 'Novější')
        self.assertEqual(bridge.trakt_trans_mem['/trakt/movie/1']['title'], 'Novější')

    def test_saturated_translation_limit_does_not_block_and_recovers(self):
        for _ in range(4):
            self.assertTrue(bridge.trakt_trans_slots.acquire(blocking=False))
        try:
            self.assertEqual(bridge.lookup_cs_translation('movie', {'trakt': 1}), {})
            self.api.assert_not_called()
        finally:
            for _ in range(4):
                bridge.trakt_trans_slots.release()
        self.now[0] += 6
        self.api.return_value = (200, [{'title': 'Česky'}])
        self.assertEqual(bridge.lookup_cs_translation('movie', {'trakt': 1})['title'], 'Česky')

    def test_iptv_and_play_commands_do_not_wait_for_translation(self):
        entered, release = threading.Event(), threading.Event()
        def fetch(*_args, **_kwargs):
            entered.set()
            if not release.wait(3):
                raise TimeoutError('fixture not released')
            return 503, None
        self.api.side_effect = fetch
        with patch.object(bridge, 'tv_cmds', []), ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(bridge.lookup_cs_translation, 'movie', {'trakt': 1})
            try:
                self.assertTrue(entered.wait(2))
                for file in ('tizen://play?title=Film', 'tizen://channel/Station'):
                    response = bridge.handle_jsonrpc_one({'id': 1, 'method': 'Player.Open', 'params': {'item': {'file': file}}})
                    self.assertEqual(response['result'], 'OK')
                self.assertEqual([cmd['action'] for cmd in bridge.tv_cmds], ['search', 'tune'])
            finally:
                release.set()
            self.assertEqual(pending.result(timeout=2), {})

    def test_moviebase_uses_recovered_czech_title(self):
        show = {'title': 'Original', 'year': 2020, 'ids': {'trakt': 42, 'tmdb': 72748}}
        translations = [(503, None), (200, [{'title': 'Český název'}])]
        def fetch(path, **_kwargs):
            if path.startswith('/search/tmdb/'):
                return 200, [{'type': 'show', 'show': show}]
            return translations.pop(0)
        self.api.side_effect = fetch
        with patch.object(bridge, 'lookup_trakt_images', return_value={}):
            first = bridge.resolve_share_uri('https://moviebase.app/show/72748/s1e2')
            self.now[0] += 31
            recovered = bridge.resolve_share_uri('https://moviebase.app/show/72748/s1e2')
        self.assertEqual((first['title'], recovered['title']), ('Original', 'Český název'))
        self.assertEqual((recovered['season'], recovered['episode']), (1, 2))

    def test_concurrent_first_reads_share_one_translation_cache(self):
        bridge.trakt_trans_mem = None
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
        def first():
            return bridge.get_trakt_trans_cache()
        def second():
            cache = bridge.get_trakt_trans_cache()
            cache['/trakt/movie/1'] = {'title': 'Česky'}
            return cache
        with patch.object(bridge, 'read_json_file', side_effect=read), ThreadPoolExecutor(max_workers=2) as pool:
            one = pool.submit(first)
            try:
                self.assertTrue(first_read.wait(2))
                two = pool.submit(second)
                second_read.wait(0.1)
            finally:
                release.set()
            self.assertIs(one.result(timeout=2), two.result(timeout=2))
        self.assertEqual(calls[0], 1)
        self.assertEqual(bridge.trakt_trans_mem['/trakt/movie/1']['title'], 'Česky')


if __name__ == '__main__':
    unittest.main()

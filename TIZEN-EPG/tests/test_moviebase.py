import io
import json
import threading
import unittest
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import epg_server as bridge


class MoviebaseShareTest(unittest.TestCase):
    def setUp(self):
        cache = patch.object(bridge, 'moviebase_metadata_cache', OrderedDict())
        cache.start()
        self.addCleanup(cache.stop)
        commands = patch.object(bridge, 'tv_cmds', [])
        commands.start()
        self.addCleanup(commands.stop)
        api = patch.object(bridge, 'trakt_api_json')
        self.api = api.start()
        self.addCleanup(api.stop)
        translation = patch.object(bridge, 'lookup_cs_translation', return_value={'title': 'Český název'})
        translation.start()
        self.addCleanup(translation.stop)
        images = patch.object(bridge, 'lookup_trakt_images', return_value={})
        images.start()
        self.addCleanup(images.stop)
        network = patch.object(bridge, 'fetch_bytes', side_effect=OSError('unexpected network'))
        network.start()
        self.addCleanup(network.stop)

    def open(self, text):
        return bridge.handle_jsonrpc_one({'jsonrpc': '2.0', 'id': 1, 'method': 'Player.Open',
                                         'params': {'item': {'file': text}}})

    def test_movie_and_show_links_resolve_their_tmdb_identity(self):
        for kind, url, number in [('movie', 'https://moviebase.app/movie/46838', 46838),
                                  ('show', 'https://moviebase.app/show/1396', 1396)]:
            with self.subTest(kind=kind):
                self.api.return_value = (200, [{'type': kind, kind: {'title': 'Original', 'year': 2020,
                                                                     'ids': {'trakt': 42, 'tmdb': number}}}])
                self.assertEqual(self.open(url)['result'], 'OK')
                self.api.assert_called_with(f'/search/tmdb/{number}?type={kind}', auth=False, timeout=5)
                cmd = bridge.tv_cmds[-1]
                self.assertEqual((cmd['title'], cmd['altTitle'], cmd['isSeries']),
                                 ('Český název', 'Original', kind == 'show'))
                self.assertEqual(cmd['traktIds']['tmdb'], number)
                self.assertEqual(bool(cmd.get('chooseEpisode')), kind == 'show')
                self.assertTrue(cmd['allowAutoplay'])
                self.assertEqual(cmd['poster'], f'https://moviebase.app/{kind}/{number}/card.jpg')
                self.assertEqual(cmd['fanart'], cmd['poster'])

    def test_moviebase_share_prefers_cached_poster_without_fetching_art(self):
        self.api.return_value = (200, [{'type': 'movie', 'movie': {'title': 'Original', 'ids': {'trakt': 42, 'tmdb': 46838}}}])
        with patch.object(bridge, 'lookup_trakt_images', return_value={'poster': 'https://art.test/poster.jpg',
                                                                      'fanart': 'https://art.test/wide.jpg'}) as images:
            self.assertEqual(self.open('https://moviebase.app/movie/46838')['result'], 'OK')
        images.assert_called_once_with('movie', {'trakt': 42, 'tmdb': 46838}, fetch_missing=False)
        self.assertEqual((bridge.tv_cmds[-1]['poster'], bridge.tv_cmds[-1]['fanart']),
                         ('https://art.test/poster.jpg', 'https://art.test/wide.jpg'))

    def test_episode_and_season_in_shared_text_keep_exact_numbers(self):
        self.api.return_value = (200, [{'type': 'show', 'show': {'title': 'Original', 'ids': {'tmdb': 1396}}}])
        for suffix, season, episode in [('S02E01', 2, 1), ('S00E03', 0, 3), ('S05', 5, None)]:
            with self.subTest(suffix=suffix):
                result = self.open('Original ' + suffix + ' https://moviebase.app/show/1396')
                self.assertEqual(result['result'], 'OK')
                cmd = bridge.tv_cmds[-1]
                self.assertEqual((cmd['season'], cmd['episode']), (season, episode))
                self.assertEqual(bool(cmd.get('chooseEpisode')), episode is None)

    def test_moviebase_episode_url_given_by_user_preserves_season_and_episode(self):
        self.api.return_value = (200, [{'type': 'show', 'show': {'title': 'Series', 'ids': {'tmdb': 72748}}}])
        for text in ('https://moviebase.app/show/72748/s1e2',
                     'Series S01E02 https://moviebase.app/show/72748/s1e2',
                     'Series S03E04 https://moviebase.app/show/72748/s1e2'):
            with self.subTest(text=text):
                self.assertEqual(self.open(text)['result'], 'OK')
                self.api.assert_called_with('/search/tmdb/72748?type=show', auth=False, timeout=5)
                cmd = bridge.tv_cmds[-1]
                self.assertEqual((cmd['season'], cmd['episode']), (1, 2))
                self.assertFalse(cmd['chooseEpisode'])

    def test_moviebase_show_and_season_urls_given_by_user_open_picker(self):
        self.api.return_value = (200, [{'type': 'show', 'show': {'title': 'Series', 'ids': {'tmdb': 285322}}}])
        for suffix, season in [('', None), ('/s1', 1)]:
            with self.subTest(suffix=suffix):
                self.assertEqual(self.open('https://moviebase.app/show/285322' + suffix)['result'], 'OK')
                cmd = bridge.tv_cmds[-1]
                self.assertEqual((cmd['season'], cmd['episode']), (season, None))
                self.assertTrue(cmd['chooseEpisode'])

    def test_unresolved_or_mismatched_identity_never_becomes_a_generic_search(self):
        for response in [(503, None), (200, []),
                         (200, [{'type': 'movie', 'movie': {'title': 'Wrong', 'ids': {'tmdb': 551}}}])]:
            self.api.return_value = response
            with patch.object(bridge, 'fetch_moviebase_metadata', return_value=None):
                self.assertIn('error', self.open('https://moviebase.app/movie/550'))
            self.assertEqual(bridge.tv_cmds, [])

    def test_trakt_outage_uses_verified_moviebase_metadata_without_losing_episode(self):
        self.api.return_value = (503, None)
        metadata = {'title': 'Original', 'year': '2020', 'poster': 'https://image.tmdb.org/t/p/w500/example.jpg'}
        with patch.object(bridge, 'fetch_moviebase_metadata', return_value=metadata, create=True) as fetch:
            self.assertEqual(self.open('https://moviebase.app/show/72748/s1e2')['result'], 'OK')
        fetch.assert_called_once_with('show', 72748)
        cmd = bridge.tv_cmds[-1]
        self.assertEqual((cmd['title'], cmd['season'], cmd['episode']), ('Original', 1, 2))
        self.assertEqual(cmd['traktIds'], {'tmdb': 72748})
        self.assertEqual(cmd['poster'], metadata['poster'])

    def test_empty_trakt_index_uses_verified_moviebase_metadata_for_new_series(self):
        self.api.return_value = (200, [])
        metadata = {'title': 'New series', 'year': '2026', 'poster': ''}
        with patch.object(bridge, 'fetch_moviebase_metadata', return_value=metadata) as fetch:
            self.assertEqual(self.open('https://moviebase.app/show/285322/s1e2')['result'], 'OK')
        fetch.assert_called_once_with('show', 285322)
        cmd = bridge.tv_cmds[-1]
        self.assertEqual((cmd['title'], cmd['season'], cmd['episode']), ('New series', 1, 2))
        self.assertEqual(cmd['traktIds'], {'tmdb': 285322})
        self.assertFalse(cmd['chooseEpisode'])

    def test_mismatched_trakt_identity_does_not_trigger_fallback(self):
        self.api.return_value = (200, [{'type': 'movie', 'movie': {'title': 'Wrong', 'ids': {'tmdb': 551}}}])
        with patch.object(bridge, 'fetch_moviebase_metadata', create=True) as fetch:
            self.assertIn('error', self.open('https://moviebase.app/movie/550'))
        fetch.assert_not_called()

    def test_fallback_schema_must_identify_the_requested_moviebase_media(self):
        schema = {'@type': 'TVSeries', 'name': 'Series', 'url': 'https://moviebase.app/show/72748',
                  'datePublished': '2017-08-27', 'image': 'https://image.tmdb.org/t/p/w500/poster.jpg'}
        def page(value):
            return ('<html><script type="application/ld+json">' + json.dumps(value) + '</script></html>').encode()
        data = bridge.parse_moviebase_metadata(page(schema), 'show', 72748)
        self.assertEqual((data['title'], data['year'], data['poster']),
                         ('Series', '2017', 'https://image.tmdb.org/t/p/w500/poster.jpg'))
        data = bridge.parse_moviebase_metadata(b'<script type></script>' + page(schema), 'show', 72748)
        self.assertEqual(data['title'], 'Series')
        for value in [dict(schema, **{'@type': 'Movie'}), dict(schema, url='https://moviebase.app/show/1'),
                      dict(schema, url='https://evil.test/show/72748'), dict(schema, name='')]:
            with self.subTest(value=value):
                self.assertIsNone(bridge.parse_moviebase_metadata(page(value), 'show', 72748))
        data = bridge.parse_moviebase_metadata(page(dict(schema, image='http://127.0.0.1/logo')), 'show', 72748)
        self.assertEqual(data['poster'], '')

    def test_fallback_fetch_is_bounded_and_targets_the_canonical_page(self):
        schema = {'@type': 'TVSeries', 'name': 'Series', 'url': 'https://moviebase.app/show/72748'}
        page = ('<script type="application/ld+json">' + json.dumps(schema) + '</script>').encode()
        with patch.object(bridge.moviebase_opener, 'open', return_value=io.BytesIO(page)) as opened:
            self.assertEqual(bridge.fetch_moviebase_metadata('show', 72748)['title'], 'Series')
        self.assertEqual(opened.call_args.args[0].full_url, 'https://moviebase.app/show/72748')
        self.assertEqual(opened.call_args.kwargs['timeout'], 4)
        with patch.object(bridge.moviebase_opener, 'open', return_value=io.BytesIO(b'x' * 262145)):
            self.assertIsNone(bridge.fetch_moviebase_metadata('show', 72749))
        for _ in range(4):
            self.assertTrue(bridge.moviebase_slots.acquire(blocking=False))
        try:
            with patch.object(bridge.moviebase_opener, 'open') as opened:
                self.assertIsNone(bridge.fetch_moviebase_metadata('show', 72749))
                opened.assert_not_called()
        finally:
            for _ in range(4):
                bridge.moviebase_slots.release()

    def test_recent_verified_metadata_is_shared_between_episodes_but_not_media_kinds(self):
        self.api.return_value = (503, None)
        schema = {'@type': 'TVSeries', 'name': 'Shared series', 'url': 'https://moviebase.app/show/72748'}
        data = ('<script type="application/ld+json">' + json.dumps(schema) + '</script>').encode()
        now = [1000]
        with patch.object(bridge.time, 'monotonic', side_effect=lambda: now[0]), \
             patch.object(bridge.moviebase_opener, 'open', side_effect=[io.BytesIO(data), OSError(), OSError()]) as opened:
            self.assertEqual(self.open('https://moviebase.app/show/72748/s1e2')['result'], 'OK')
            self.assertEqual(self.open('https://moviebase.app/show/72748/s2e3')['result'], 'OK')
            self.assertEqual(opened.call_count, 1)
            self.assertEqual([(cmd['title'], cmd['season'], cmd['episode']) for cmd in bridge.tv_cmds],
                             [('Shared series', 1, 2), ('Shared series', 2, 3)])
            self.assertIn('error', self.open('https://moviebase.app/movie/72748'))
            now[0] += 301
            self.assertIn('error', self.open('https://moviebase.app/show/72748/s2e4'))
            self.assertEqual(opened.call_count, 3)

    def test_slow_moviebase_fallback_cannot_override_a_newer_selection(self):
        entered, release = threading.Event(), threading.Event()
        self.api.return_value = (503, None)
        def fetch(_kind, _tmdb):
            entered.set()
            if not release.wait(3):
                raise TimeoutError('fixture not released')
            return {'title': 'Old', 'year': '', 'poster': ''}
        with patch.object(bridge, 'fetch_moviebase_metadata', side_effect=fetch):
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending = pool.submit(self.open, 'https://moviebase.app/show/72748/s1e2')
                try:
                    self.assertTrue(entered.wait(2))
                    self.assertEqual(self.open('tizen://play?title=New')['result'], 'OK')
                    self.assertEqual(self.open('tizen://channel/Station')['result'], 'OK')
                finally:
                    release.set()
                self.assertIn('error', pending.result(timeout=3))
        self.assertEqual([cmd['action'] for cmd in bridge.tv_cmds], ['search', 'tune'])
        self.assertEqual((bridge.tv_cmds[0]['title'], bridge.tv_cmds[1]['key']), ('New', 'Station'))

    def test_ambiguous_episode_text_opens_a_picker_instead_of_guessing(self):
        self.api.return_value = (200, [{'type': 'show', 'show': {'title': 'Original', 'ids': {'tmdb': 1396}}}])
        for suffix in ('S02E01E02', 'S02E01 S02E02', 'S00E00', 'S01E02extra'):
            with self.subTest(suffix=suffix):
                self.assertEqual(self.open('Original ' + suffix + ' https://moviebase.app/show/1396')['result'], 'OK')
                command = bridge.tv_cmds[-1]
                self.assertIsNone(command['episode'])
                self.assertTrue(command['chooseEpisode'])

    def test_moviebase_caption_numbers_are_never_taken_from_query_strings_or_other_urls(self):
        self.api.return_value = (200, [{'type': 'show', 'show': {'title': 'Original', 'ids': {'tmdb': 1396}}}])
        for message, expected in [
            ('https://moviebase.app/show/1396?campaign=S02E03', (None, None)),
            ('https://moviebase.app/show/1396 https://example.test/series/S03E04', (None, None)),
            ('Original S01E02 https://moviebase.app/show/1396?campaign=S02E03', (1, 2)),
            ('https://moviebase.app/show/1396/s0e3?campaign=S02E03', (0, 3)),
        ]:
            with self.subTest(message=message):
                self.assertEqual(self.open(message)['result'], 'OK')
                cmd = bridge.tv_cmds[-1]
                self.assertEqual((cmd['season'], cmd['episode']), expected)
                self.assertEqual(cmd['chooseEpisode'], expected[1] is None)

    def test_shared_tmdb_and_trakt_links_keep_season_and_episode(self):
        show = {'title': 'Original', 'year': 2020, 'ids': {'trakt': 42, 'tmdb': 1396}}
        for url, response, season, episode in [
            ('https://www.themoviedb.org/tv/1396-breaking-bad', (200, [{'type': 'show', 'show': show}]), None, None),
            ('https://www.themoviedb.org/tv/1396/season/2', (200, [{'type': 'show', 'show': show}]), 2, None),
            ('https://www.themoviedb.org/tv/1396/season/0/episode/3', (200, [{'type': 'show', 'show': show}]), 0, 3),
            ('https://trakt.tv/shows/breaking-bad/seasons/2', (200, show), 2, None),
            ('https://trakt.tv/shows/breaking-bad/seasons/2/episodes/1', (200, show), 2, 1),
        ]:
            with self.subTest(url=url):
                self.api.return_value = response
                self.assertEqual(self.open(url)['result'], 'OK')
                cmd = bridge.tv_cmds[-1]
                self.assertEqual((cmd['season'], cmd['episode']), (season, episode))
                self.assertEqual(bool(cmd.get('chooseEpisode')), episode is None)


if __name__ == '__main__':
    unittest.main()

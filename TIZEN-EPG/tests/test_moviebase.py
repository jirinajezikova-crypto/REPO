import unittest
from unittest.mock import patch

import epg_server as bridge


class MoviebaseShareTest(unittest.TestCase):
    def setUp(self):
        commands = patch.object(bridge, 'tv_cmds', [])
        commands.start()
        self.addCleanup(commands.stop)
        api = patch.object(bridge, 'trakt_api_json')
        self.api = api.start()
        self.addCleanup(api.stop)
        translation = patch.object(bridge, 'lookup_cs_translation', return_value={'title': 'Český název'})
        translation.start()
        self.addCleanup(translation.stop)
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
                self.api.assert_called_with(f'/search/tmdb/{number}?type={kind}', auth=False)
                cmd = bridge.tv_cmds[-1]
                self.assertEqual((cmd['title'], cmd['altTitle'], cmd['isSeries']),
                                 ('Český název', 'Original', kind == 'show'))
                self.assertEqual(cmd['traktIds']['tmdb'], number)
                self.assertEqual(bool(cmd.get('chooseEpisode')), kind == 'show')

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
                self.api.assert_called_with('/search/tmdb/72748?type=show', auth=False)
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
        for response in [(503, None), (200, [{'type': 'movie', 'movie': {'title': 'Wrong', 'ids': {'tmdb': 551}}}])]:
            self.api.return_value = response
            self.assertIn('error', self.open('https://moviebase.app/movie/550'))
            self.assertEqual(bridge.tv_cmds, [])

    def test_ambiguous_episode_text_opens_a_picker_instead_of_guessing(self):
        self.api.return_value = (200, [{'type': 'show', 'show': {'title': 'Original', 'ids': {'tmdb': 1396}}}])
        for suffix in ('S02E01E02', 'S02E01 S02E02', 'S00E00', 'S01E02extra'):
            with self.subTest(suffix=suffix):
                self.assertEqual(self.open('Original ' + suffix + ' https://moviebase.app/show/1396')['result'], 'OK')
                command = bridge.tv_cmds[-1]
                self.assertIsNone(command['episode'])
                self.assertTrue(command['chooseEpisode'])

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

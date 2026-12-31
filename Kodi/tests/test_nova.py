import tempfile
import unittest
from pathlib import Path

from test_artwork import Artwork, Catalogue, export_pvr


NOVA = '''#EXTM3U
#EXTINF:-1 tvg-id="Nova.cz" tvg-name="TV Nova" group-title="General",TV Nova
https://nova.invalid/live.m3u8
#EXTINF:-1 tvg-id="NovaFun.cz" tvg-name="Nova Fun" group-title="Entertainment",Nova Fun
https://nova.invalid/fun.m3u8
'''


class NovaPlaylistTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)
        self.cat = Catalogue(self.path / 'catalogue.sqlite')
        self.art = Artwork(self.cat, self.path, 'default.png', 'special://userdata/DATA--IPTV/artwork')
        self.catalogue = {
            'channels': [{'id': 'Nova.cz', 'name': 'TV Nova', 'country': 'CZ', 'categories': ['general']}],
            'streams': [{'channel': 'Nova.cz', 'url': 'https://normal.invalid/live.m3u8'}],
            'logos': [], 'feeds': [],
        }
        self.cat.replace(self.catalogue)

    def test_playlist_adds_alternatives_and_can_be_disabled_without_losing_user_data(self):
        self.cat.toggle('NovaFun.cz')
        self.assertTrue(self.cat.set_nova(True, NOVA))
        self.assertEqual({s['url'] for s in self.cat.streams('Nova.cz')},
                         {'https://normal.invalid/live.m3u8', 'https://nova.invalid/live.m3u8'})
        self.assertEqual(self.cat.channel('NovaFun.cz')['name'], 'Nova Fun')
        self.assertFalse(self.cat.set_nova(True, NOVA))
        m3u, epg = self.path / 'pvr.m3u8', self.path / 'pvr.xml'
        self.assertEqual(export_pvr(self.cat, self.art, m3u, epg)[0], 2)
        self.assertEqual(self.cat.meta('pvr_nova_status'), self.cat.meta('nova_status'))

        self.assertTrue(self.cat.set_nova(False, NOVA))
        self.assertEqual([s['url'] for s in self.cat.streams('Nova.cz')], ['https://normal.invalid/live.m3u8'])
        self.assertIsNone(self.cat.channel('NovaFun.cz'))
        self.assertNotEqual(self.cat.meta('pvr_nova_status'), self.cat.meta('nova_status'))
        self.assertEqual(export_pvr(self.cat, self.art, m3u, epg)[0], 1)
        self.assertEqual(self.cat.meta('pvr_nova_status'), self.cat.meta('nova_status'))
        self.assertTrue(self.cat.set_nova(True, NOVA))
        self.assertEqual(self.cat.list_enriched({'mode': 'fav'})['items'][0]['id'], 'NovaFun.cz')

    def test_catalogue_refresh_reapplies_nova_without_deleting_upstream_stations(self):
        self.cat.set_nova(True, NOVA)
        updated = dict(self.catalogue,
                       channels=self.catalogue['channels'] + [{'id': 'NovaFun.cz', 'name': 'Fun', 'country': 'CZ'}],
                       streams=self.catalogue['streams'] + [{'channel': 'NovaFun.cz', 'url': 'https://normal.invalid/fun'}])
        self.cat.replace(updated)
        self.cat.set_nova(True, NOVA)
        self.cat.set_nova(False, NOVA)
        self.assertEqual(self.cat.channel('NovaFun.cz')['name'], 'Fun')
        self.assertEqual([s['url'] for s in self.cat.streams('NovaFun.cz')], ['https://normal.invalid/fun'])

    def test_invalid_playlist_does_not_replace_the_last_valid_import(self):
        self.cat.set_nova(True, NOVA)
        with self.assertRaises(ValueError):
            self.cat.set_nova(True, '#EXTM3U\n')
        self.assertIsNotNone(self.cat.channel('NovaFun.cz'))

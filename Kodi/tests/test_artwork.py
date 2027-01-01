import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import ModuleType
from urllib.parse import quote
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1] / 'plugin.video.iptv_er'
sys.path.insert(0, str(ROOT))
for module in ('xbmc', 'xbmcvfs'):
    sys.modules.setdefault(module, ModuleType(module))

from resources.lib.artwork import Artwork, image_type
from resources.lib.catalog import Catalogue
from resources.lib.pvr import export_pvr


class StationArtworkTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)
        self.cat = Catalogue(self.path / 'catalogue.sqlite3')
        self.art = Artwork(self.cat, self.path, 'default.png', 'special://userdata/DATA--IPTV/artwork')

    def test_bundle_is_used_by_both_widgets_and_iptv_simple_before_network(self):
        cid = 'DisneyJunior.cz'
        self.cat.replace({
            'channels': [{'id': cid, 'name': 'Disney Junior', 'country': 'CZ'}],
            'streams': [{'channel': cid, 'url': 'https://example.invalid/tv.m3u8'}],
            'logos': [{'channel': cid, 'url': 'https://example.invalid/logo.svg'}],
            'feeds': [],
        })
        row = self.cat.list_enriched()['items'][0]
        artwork = self.art.get_fast(cid, row['name'], row['logo'])
        local = self.path / 'artwork' / artwork.rsplit('/', 1)[-1]
        bundled = ROOT / 'resources' / 'media' / 'stations' / (cid + '.png')
        self.assertEqual(local.read_bytes(), bundled.read_bytes())

        m3u, xml = self.path / 'pvr.m3u8', self.path / 'pvr-epg.xml'
        self.assertEqual(export_pvr(self.cat, self.art, m3u, xml)[0], 1)
        self.assertIn(f'tvg-id="{cid}"', m3u.read_text())
        self.assertIn(f'tvg-logo="{artwork}"', m3u.read_text())
        guide = ElementTree.parse(xml)
        self.assertEqual(guide.find('./channel/icon').get('src'), artwork)
        self.assertEqual(guide.find('./programme/icon').get('src'), f'image://{quote(artwork, safe="")}/')
        self.assertEqual(self.art.get(row), artwork)
        unknown = self.art.get_fast('Other.cz', 'Without art', '')
        self.assertIn('/fallback-', unknown)

    def test_all_bundled_pngs_have_a_recorded_source(self):
        directory = ROOT / 'resources' / 'media' / 'stations'
        sources = json.loads((directory / 'sources.json').read_text())
        self.assertEqual(set(sources), {file.stem for file in directory.glob('*.png')})
        self.assertEqual(len(sources), 10)
        for cid, source in sources.items():
            self.assertTrue(source.startswith('https://'), cid)
            self.assertEqual(image_type((directory / (cid + '.png')).read_bytes()), 'png', cid)

    def test_existing_catalogue_migrates_and_tries_other_raster_logo_after_a_failure(self):
        import sqlite3
        from contextlib import closing
        from unittest.mock import patch

        old_path = self.path / 'older.sqlite3'
        with closing(sqlite3.connect(old_path)) as db, db:
            db.executescript("""
                CREATE TABLE channels(id TEXT PRIMARY KEY,name TEXT NOT NULL,search TEXT NOT NULL,
                    country TEXT,network TEXT,logo TEXT,website TEXT,nsfw INTEGER);
                CREATE TABLE favourites(channel TEXT PRIMARY KEY,added INTEGER);
                INSERT INTO favourites VALUES ('Example.sk',1);
                INSERT INTO channels VALUES ('Example.sk','Example','example','SK','','','',0);
            """)
        cat = Catalogue(old_path)
        self.assertEqual(cat.channel('Example.sk')['logo_variants'], '[]')

        cid = 'Example.sk'
        primary = 'https://example.invalid/missing.png'
        alternate = 'https://example.invalid/working.png'
        cat.replace({
            'channels': [{'id': cid, 'name': 'Example', 'country': 'SK'}],
            'streams': [{'channel': cid, 'url': 'https://example.invalid/tv.m3u8'}],
            'logos': [
                {'channel': cid, 'url': primary, 'format': 'PNG', 'in_use': True},
                {'channel': cid, 'url': alternate, 'format': 'PNG'},
                {'channel': cid, 'url': 'https://example.invalid/skip.svg', 'format': 'SVG'},
            ],
            'feeds': [],
        })
        row = cat.list_enriched({'mode': 'fav'})['items'][0]
        self.assertEqual(row['id'], cid)
        self.assertEqual(row['logo'], primary)
        art = Artwork(cat, self.path, 'default.png', 'special://userdata/DATA--IPTV/artwork')
        self.assertIn('/fallback-', art.get(row))
        fixture = (ROOT / 'resources' / 'media' / 'stations' / 'VIATV.sk.png').read_bytes()
        with patch('resources.lib.artwork._try_download_image',
                   side_effect=[(None, None), (fixture, 'png')]) as download:
            self.assertEqual(art.process(), 1)
        self.assertEqual([call.args[0] for call in download.call_args_list], [primary, alternate])
        self.assertNotIn('/fallback-', art.get(row))

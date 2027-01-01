import tempfile
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path

from test_artwork import Catalogue
from resources.lib.czech_epg import parse_czech, save_czech


def xmltv(now, *titles):
    def stamp(seconds):
        return datetime.fromtimestamp(seconds, timezone.utc).strftime('%Y%m%d%H%M%S +0000')
    rows = []
    for index, title in enumerate(titles):
        title_xml = '' if title is None else '<title>' + title + '</title>'
        rows.append('<programme channel="Local.cz" start="%s" stop="%s">%s</programme>' %
                    (stamp(now + index * 600), stamp(now + (index + 1) * 600), title_xml))
    return ('<tv><channel id="Local.cz"><display-name>Local</display-name></channel>' +
            ''.join(rows) + '</tv>').encode()


class EPGValidationTest(unittest.TestCase):
    def test_untitled_programmes_do_not_replace_existing_external_or_czech_epg(self):
        now = int(time.time())
        with tempfile.TemporaryDirectory() as folder:
            cat = Catalogue(Path(folder) / 'catalogue.sqlite3')
            cat.replace({'channels': [{'id': 'Local.cz', 'name': 'Local', 'country': 'CZ'}],
                         'streams': [{'channel': 'Local.cz', 'url': 'https://tv.invalid/live'}],
                         'logos': [], 'feeds': []})
            channels = [{'id': 'Local.cz', 'name': 'Local'}]
            self.assertEqual(cat.import_epg(xmltv(now, 'Dřívější')), 1)
            saved_czech = parse_czech(xmltv(now, 'Český pořad'), channels, now)
            self.assertEqual(save_czech(cat, saved_czech), (1, 1))
            with self.assertRaises(ValueError):
                cat.import_epg(xmltv(now, None, '   '))
            empty = parse_czech(xmltv(now, None, '   '), channels, now)
            with self.assertRaises(ValueError):
                save_czech(cat, empty)
            with cat.connect() as db:
                self.assertEqual([r['title'] for r in db.execute('SELECT title FROM programmes')], ['Dřívější'])
                self.assertEqual([r['title'] for r in db.execute('SELECT title FROM cz_programmes')], ['Český pořad'])

            self.assertEqual(cat.import_epg(xmltv(now, 'Nový', None)), 1)
            mixed = parse_czech(xmltv(now, None, 'Čerstvý'), channels, now)
            self.assertEqual(save_czech(cat, mixed), (1, 1))
            with cat.connect() as db:
                self.assertEqual([r['title'] for r in db.execute('SELECT title FROM programmes')], ['Nový'])
                self.assertEqual([r['title'] for r in db.execute('SELECT title FROM cz_programmes')], ['Čerstvý'])

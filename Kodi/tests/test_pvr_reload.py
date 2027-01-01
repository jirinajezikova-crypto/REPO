import unittest
from unittest.mock import patch
from xml.etree import ElementTree

from test_artwork import ROOT  # Installs the lightweight Kodi module fixtures.
from resources.lib import pvr


class PVRReloadTest(unittest.TestCase):
    def test_watched_instance_does_not_restart_and_unwatched_waits_for_playback(self):
        watched = ElementTree.fromstring('<settings><setting id="reloadOnLocalFileChange">true</setting></settings>')
        unwatched = ElementTree.fromstring('<settings><setting id="reloadOnLocalFileChange">false</setting></settings>')
        playing = [True]
        class Player:
            def isPlaying(self):
                return playing[0]

        changes = []
        with (patch.object(pvr, '_configured_instances', return_value=[watched]),
              patch.object(pvr, '_set_pvr_enabled', side_effect=lambda state: changes.append(state) or True),
              patch.object(pvr.xbmc, 'Player', Player, create=True),
              patch.object(pvr.xbmc, 'sleep', lambda ms: None, create=True),
              patch.object(pvr, '_pvr_addon', return_value={'enabled': True})):
            self.assertTrue(pvr.reload_pvr())
            self.assertEqual(changes, [])
            with patch.object(pvr, '_configured_instances', return_value=[watched, unwatched]):
                self.assertFalse(pvr.reload_pvr())
                self.assertEqual(changes, [])
                playing[0] = False
                self.assertTrue(pvr.reload_pvr())
                self.assertEqual(changes, [False, True])

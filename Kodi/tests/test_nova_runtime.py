import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class KodiSettingTest(unittest.TestCase):
    def test_running_service_applies_toggle_and_refreshes_existing_export(self):
        root = Path(__file__).resolve().parents[1] / 'plugin.video.iptv_er'
        code = r"""
import os, sys, types
from pathlib import Path
root, folder = sys.argv[1:]
settings = {'nova_enabled': True, 'pvr_auto_refresh': True}
xbmc = types.ModuleType('xbmc')
xbmc.LOGINFO, xbmc.LOGWARNING = 1, 2
xbmc.log = lambda *args: None
xbmc.Monitor = type('Monitor', (), {})
xbmc.Player = type('Player', (), {})
addon = types.ModuleType('xbmcaddon')
class Addon:
    def getAddonInfo(self, key): return root if key == 'path' else os.path.join(folder, 'profile')
    def getSettings(self): return self
    def getBool(self, key): return settings.get(key, False)
    def setBool(self, key, value): settings[key] = value
    def getInt(self, key): return 1
    def getString(self, key): return ''
addon.Addon = Addon
vfs = types.ModuleType('xbmcvfs')
vfs.translatePath = lambda value: folder if value.startswith('special://') else value
sys.modules.update(xbmc=xbmc, xbmcaddon=addon, xbmcvfs=vfs, xbmcgui=types.ModuleType('xbmcgui'))
from resources.lib import runtime as rt
import service
rt.DB.replace({'channels':[{'id':'Other.cz','name':'Other','country':'CZ'}],
               'streams':[{'channel':'Other.cz','url':'https://example.invalid/stream'}],
               'logos':[], 'feeds':[]})
rt.sync_nova()
rt.refresh_pvr_files(silent=True, reload_client=False)
initial = Path(folder, 'pvr.m3u8').read_text()
assert 'Nova.cz' in initial and 'Other.cz' in initial
monitor = service._Monitor()
settings['nova_enabled'] = False
monitor.onSettingsChanged()
service.sync_nova_setting(monitor)
after = Path(folder, 'pvr.m3u8').read_text()
assert 'Nova.cz' not in after and 'Other.cz' in after
settings['nova_enabled'] = True
settings['pvr_auto_refresh'] = False
monitor.onSettingsChanged()
service.sync_nova_setting(monitor)
assert 'Nova.cz' not in Path(folder, 'pvr.m3u8').read_text()
assert rt.DB.channel('Nova.cz') is not None
"""
        with tempfile.TemporaryDirectory() as folder:
            env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1', PYTHONPATH=str(root))
            subprocess.run([sys.executable, '-B', '-c', code, str(root), folder], env=env, check=True,
                           capture_output=True, text=True)

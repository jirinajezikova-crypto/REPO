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
xbmc.LOGINFO, xbmc.LOGWARNING, xbmc.LOGERROR = 1, 2, 3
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
sys.modules.update(xbmc=xbmc, xbmcaddon=addon, xbmcvfs=vfs, xbmcgui=types.ModuleType('xbmcgui'), xbmcplugin=types.ModuleType('xbmcplugin'))
from resources.lib import runtime as rt
from resources.lib import plugin
import service

# A fresh installation already has the bundled stations before the upstream catalogue is ready.
assert rt.DB.meta('updated') == '0'
calls = []
original_sync = rt.sync
rt.sync = lambda: calls.append('unexpected network request')
assert plugin.ensure({'widget': '1'}) is True
assert plugin.ensure({}) is True
assert not calls
assert rt.refresh_pvr_files(silent=True, reload_client=False)[0] == 7
assert 'Nova.cz' in Path(folder, 'pvr.m3u8').read_text()

# Disabling the only stations updates an existing PVR export to an empty playlist.
monitor = service._Monitor()
settings['nova_enabled'] = False
monitor.onSettingsChanged()
service.sync_nova_setting(monitor)
assert Path(folder, 'pvr.m3u8').read_text() == '#EXTM3U\n'
assert '<programme ' not in Path(folder, 'pvr-epg.xml').read_text()
assert rt.DB.meta('pvr_nova_status') == rt.DB.meta('nova_status') == 'off'
settings['nova_enabled'] = True
monitor.onSettingsChanged()
service.sync_nova_setting(monitor)
assert 'Nova.cz' in Path(folder, 'pvr.m3u8').read_text()

# Manual PVR refresh must clear the last NOVA entries when auto refresh is off.
settings['pvr_auto_refresh'] = False
settings['nova_enabled'] = False
monitor.onSettingsChanged()
service.sync_nova_setting(monitor)
assert 'Nova.cz' in Path(folder, 'pvr.m3u8').read_text()
notifications = []
original_notify, original_finish, original_configured = rt.notify, plugin.finish, rt.is_pvr_configured
rt.notify = lambda message: notifications.append(message)
plugin.finish = lambda *args, **kwargs: None
rt.is_pvr_configured = lambda: False
plugin.run(['plugin://plugin.video.iptv_er/', '1', '?action=refresh_pvr'])
assert Path(folder, 'pvr.m3u8').read_text() == '#EXTM3U\n'
assert rt.DB.meta('pvr_nova_status') == 'off'
assert notifications == ['PVR aktualizováno: 0 stanic, 0 pořadů']
rt.notify, plugin.finish, rt.is_pvr_configured = original_notify, original_finish, original_configured
settings.update(nova_enabled=True, pvr_auto_refresh=True)
monitor.onSettingsChanged()
service.sync_nova_setting(monitor)
assert 'Nova.cz' in Path(folder, 'pvr.m3u8').read_text()

# The long-running service still tries the main catalogue automatically on a fresh installation.
settings.update(auto_sync=True, auto_cz_epg=False, auto_epg=False, health_background=False)
class OneIteration:
    def __init__(self):
        import threading
        self.settings_changed = threading.Event()
        self.waits = 0
    def waitForAbort(self, seconds):
        self.waits += 1
        return self.waits > 1
    def abortRequested(self): return False
class Player:
    def check_stall(self): pass
    def isPlayingVideo(self): return False
    def isPlaying(self): return False
original_monitor, original_player = service._Monitor, service._PlayerWatcher
service._Monitor, service._PlayerWatcher = OneIteration, Player
rt.trigger_artwork_bg = lambda: None
rt.sync = lambda: calls.append('background')
service.main()
assert calls == ['background']
service._Monitor, service._PlayerWatcher = original_monitor, original_player
rt.sync = original_sync

# When the bundled source is disabled and no catalogue exists, preserve first-run failure behavior.
rt.DB.set_nova(False, '')
calls.clear()
def unavailable():
    calls.append('attempted')
    raise OSError('offline')
rt.sync = unavailable
rt.notify = lambda message: None
assert plugin.ensure({'widget': '1'}) is False
assert not calls
assert plugin.ensure({}) is False
assert calls == ['attempted']
assert rt.refresh_pvr_files(silent=True, reload_client=False) == (0, 0)
rt.sync = original_sync
rt.sync_nova()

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

# A reload postponed by playback is retried once playback ends.
rt.is_pvr_configured = lambda: True
playing = [True]
attempts = []
def reload_client(log):
    attempts.append('reload')
    return not playing[0]
rt.reload_pvr = reload_client
rt.refresh_pvr_files(silent=True)
assert len(attempts) == 1
assert rt.DB.meta('pvr_reload_pending', '')
service.retry_deferred_pvr(True)
assert len(attempts) == 1
playing[0] = False
service.retry_deferred_pvr(False)
assert len(attempts) == 2
assert not rt.DB.meta('pvr_reload_pending', '')

# Do not erase a newer export's pending reload while finishing an older one.
rt.DB.set_meta('pvr_reload_pending', 'first')
def concurrent_export(log):
    rt.DB.set_meta('pvr_reload_pending', 'newer')
    return True
rt.reload_pvr = concurrent_export
assert rt.retry_pvr_reload() is True
assert rt.DB.meta('pvr_reload_pending', '') == 'newer'
"""
        with tempfile.TemporaryDirectory() as folder:
            env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1', PYTHONPATH=str(root))
            subprocess.run([sys.executable, '-B', '-c', code, str(root), folder], env=env, check=True,
                           capture_output=True, text=True)

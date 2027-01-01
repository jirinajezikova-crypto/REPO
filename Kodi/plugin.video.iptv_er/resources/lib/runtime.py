import os
import shutil
import threading
import time
import xbmc
import xbmcaddon
import xbmcgui
import xbmcvfs

from .artwork import Artwork
from .catalog import Catalogue, download
from .czech_epg import export_czech, refresh_czech
from .pvr import DATA_VFS, configure_iptv_simple, export_pvr, is_pvr_configured, reload_pvr

ADDON = xbmcaddon.Addon()
NAME = '| IPTV.ER |'
ROOT = xbmcvfs.translatePath(str(ADDON.getAddonInfo('path')))
ADDON_DATA = xbmcvfs.translatePath(str(ADDON.getAddonInfo('profile')))
DATA_DIR = xbmcvfs.translatePath(DATA_VFS)
os.makedirs(DATA_DIR, exist_ok=True)

_ART_LOCK = threading.Lock()
_ART_LAST = 0.0
FALLBACK_ICON = os.path.join(ROOT, 'resources', 'media', 'icon.png')


def _migrate_legacy_data():
    """Keep addon_data clean (only settings.xml); move legacy working files into userdata/DATA--IPTV."""
    if not ADDON_DATA or not os.path.isdir(ADDON_DATA):
        return
    if os.path.normpath(ADDON_DATA) == os.path.normpath(DATA_DIR):
        return
    legacy_items = (
        'catalogue.sqlite3',
        'catalogue.sqlite3-wal',
        'catalogue.sqlite3-shm',
        'artwork',
        'cz-guide.xml',
        'favourites.m3u',
        'catalogue.m3u',
        'sync.lock',
    )
    for name in legacy_items:
        src = os.path.join(ADDON_DATA, name)
        dst = os.path.join(DATA_DIR, name)
        if os.path.exists(src) and not os.path.exists(dst):
            try:
                shutil.move(src, dst)
            except OSError:
                pass


_migrate_legacy_data()

DB = Catalogue(os.path.join(DATA_DIR, 'catalogue.sqlite3'))
ART = Artwork(DB, DATA_DIR, FALLBACK_ICON, DATA_VFS + 'artwork')


def trigger_artwork_bg(limit=40):
    global _ART_LAST
    if time.monotonic() - _ART_LAST < 15 or not _ART_LOCK.acquire(blocking=False):
        return
    _ART_LAST = time.monotonic()

    def _run():
        try:
            ART.process(limit)
        except Exception as exc:
            log(f'Artwork BG: {exc}', xbmc.LOGWARNING)
        finally:
            _ART_LOCK.release()

    worker = threading.Thread(target=_run, daemon=True)
    try:
        worker.start()
    except RuntimeError:
        _ART_LOCK.release()
        raise


def _settings():
    try:
        return ADDON.getSettings()
    except Exception:
        return None


def _ensure_v2_playback_defaults():
    if DB.meta('v2_playback_migrated') == '1':
        return
    try:
        s = _settings()
        if s is not None:
            s.setBool('preflight', True)
            s.setBool('stall_watchdog', True)
        else:
            ADDON.setSetting('preflight', 'true')
            ADDON.setSetting('stall_watchdog', 'true')
    except Exception:
        pass
    DB.set_meta('v2_playback_migrated', '1')


_ensure_v2_playback_defaults()


def setting(key, default=''):
    s = _settings()
    if s is not None:
        try:
            val = s.getString(key)
            return val if val != '' else default
        except Exception:
            pass
    return ADDON.getSetting(key) or default


def enabled(key, default=False):
    s = _settings()
    if s is not None:
        try:
            return bool(s.getBool(key))
        except Exception:
            pass
    return (ADDON.getSetting(key) or ('true' if default else 'false')).lower() == 'true'


def number(key, default, low, high):
    s = _settings()
    if s is not None:
        try:
            return max(low, min(high, int(s.getInt(key))))
        except Exception:
            pass
    try:
        return max(low, min(high, int(ADDON.getSetting(key) or default)))
    except ValueError:
        return default


def log(msg, level=xbmc.LOGINFO):
    xbmc.log('[IPTV.ER] ' + str(msg), level)


def notify(msg):
    xbmcgui.Dialog().notification(NAME, str(msg), FALLBACK_ICON, 3500)



def sync_nova():
    active = enabled('nova_enabled', True)
    playlist = ''
    if active:
        with open(os.path.join(ROOT, 'resources', 'nova.m3u'), encoding='utf-8-sig') as stream:
            playlist = stream.read()
    return DB.set_nova(active, playlist)


def pvr_is_configured():
    return is_pvr_configured()


def nova_export_needs_clear():
    return (os.path.isfile(os.path.join(DATA_DIR, 'pvr.m3u8')) and
            DB.meta('nova_status', '') == 'off' and DB.meta('pvr_nova_status', '').startswith('on:'))


def retry_pvr_reload():
    token = DB.meta('pvr_reload_pending', '')
    if not token:
        return True
    if not is_pvr_configured() or not reload_pvr(log):
        return False
    # An export from another Kodi process may have queued a newer reload.
    with DB.connect() as db:
        db.execute("DELETE FROM meta WHERE key='pvr_reload_pending' AND value=?", (token,))
    return True


def refresh_pvr_files(silent=False, reload_client=True, allow_empty=False):
    if not allow_empty and not DB.has_playable_channels():
        return 0, 0
    m3u_path = os.path.join(DATA_DIR, 'pvr.m3u8')
    epg_path = os.path.join(DATA_DIR, 'pvr-epg.xml')
    ch_count, prog_count = export_pvr(
        DB,
        ART,
        m3u_path,
        epg_path,
        scope=number('pvr_scope', 0, 0, 4),
        use_resolver=enabled('pvr_resolver', True),
        start_num=number('pvr_start_num', 1, 1, 1000),
        adaptive=enabled('adaptive', False),
    )
    if reload_client and is_pvr_configured():
        token = f'{os.getpid()}-{threading.get_ident()}-{time.time_ns()}'
        DB.set_meta('pvr_reload_pending', token)
        retry_pvr_reload()
    if not silent:
        notify(f'PVR aktualizováno: {ch_count} stanic, {prog_count} pořadů')
    return ch_count, prog_count


def setup_pvr():
    return configure_iptv_simple(
        pre_export_fn=lambda: refresh_pvr_files(silent=True, reload_client=False),
        log=log,
    )


def sync():
    path = os.path.join(DATA_DIR, 'sync.lock')
    try:
        if os.path.exists(path) and time.time() - os.path.getmtime(path) > 900:
            os.unlink(path)
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(fd)
    except FileExistsError:
        return None
    try:
        result = DB.sync()
        try:
            sync_nova()
        except (OSError, ValueError) as exc:
            log(f'NOVA TV: {exc}', xbmc.LOGWARNING)
        log('Catalogue updated: %s channels, %s stream records' % result)
        if enabled('pvr_auto_refresh', True) and is_pvr_configured():
            refresh_pvr_files(silent=True, reload_client=True)
        return result
    finally:
        try:
            os.unlink(path)
        except FileNotFoundError:
            pass


def refresh_cz(refresh_pvr=True):
    result = refresh_czech(DB, log)
    DB.clear_widget_cache()
    export_czech(DB, os.path.join(DATA_DIR, 'cz-guide.xml'))
    if refresh_pvr and enabled('pvr_auto_refresh', True) and is_pvr_configured():
        refresh_pvr_files(silent=True, reload_client=False)
    return result


def refresh_epg():
    total = 0
    errors = []
    if enabled('auto_cz_epg', True):
        try:
            _, programmes = refresh_cz(refresh_pvr=False)
            total += programmes
        except Exception as exc:
            errors.append(str(exc))
            log('CZ EPG: ' + str(exc), xbmc.LOGWARNING)
    source = setting('epg_url').strip()
    if source:
        try:
            total += DB.import_epg(download(source, limit=96 * 1024 * 1024, timeout=35))
        except Exception as exc:
            errors.append(str(exc))
            log('External EPG: ' + str(exc), xbmc.LOGWARNING)
    if not total:
        raise ValueError('; '.join(errors) or 'Zapni český EPG nebo nastav URL XMLTV.')
    if enabled('pvr_auto_refresh', True) and is_pvr_configured():
        refresh_pvr_files(silent=True, reload_client=True)
    return total


# Apply the saved setting when Kodi opens a list, even if the service has not run yet.
try:
    sync_nova()
except (OSError, ValueError) as exc:
    log(f'NOVA TV: {exc}', xbmc.LOGWARNING)

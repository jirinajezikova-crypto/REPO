import json
from pathlib import Path
import time
import threading
import xbmc
from resources.lib import runtime as rt
from resources.lib.pvr import PVR_LOGO_FORMAT


class _Monitor(xbmc.Monitor):
    def __init__(self):
        super().__init__()
        self.settings_changed = threading.Event()

    def onSettingsChanged(self):
        rt.DB.clear_widget_cache()
        self.settings_changed.set()


class _PlayerWatcher(xbmc.Player):
    def __init__(self):
        super().__init__()
        self.reset()

    def reset(self):
        self.last_pts = -1.0
        self.stalled_since = 0.0
        self.cache_since = 0.0
        self.started_mono = 0.0

    def onPlayBackStarted(self):
        self.reset()
        self.started_mono = time.monotonic()

    def onPlayBackStopped(self):
        self.reset()
        rt.DB.set_meta('active_play', '')

    def onPlayBackEnded(self):
        self.reset()
        rt.DB.set_meta('active_play', '')

    def onPlayBackError(self):
        raw = rt.DB.meta('active_play', '')
        self.reset()
        if not raw:
            return
        try:
            info = json.loads(raw)
        except Exception:
            rt.DB.set_meta('active_play', '')
            return
        rt.DB.set_meta('active_play', '')

        cid = info.get('cid', '')
        retry = int(info.get('retry', 0))
        if not info.get('pvr') and retry < 1 and cid:
            if info.get('adaptive_used'):
                rt.notify('InputStream Adaptive selhal — zkouším přímý přehrávač…')
                xbmc.sleep(300)
                xbmc.executebuiltin(f'PlayMedia(plugin://plugin.video.iptv_er/?action=play&id={cid}&no_adaptive=1&retry={retry + 1})')
                return
            rt.DB.mark_health({'url': info['url'], 'headers': info['headers']}, False)
            streams = rt.DB.streams(cid)
            if any(s['ok'] != 0 for s in streams):
                rt.notify('Stream selhal — zkouším záložní zdroj…')
                xbmc.sleep(300)
                xbmc.executebuiltin(f'PlayMedia(plugin://plugin.video.iptv_er/?action=play&id={cid}&retry={retry + 1})')
                return
        else:
            rt.DB.mark_health({'url': info['url'], 'headers': info['headers']}, False)

    def check_stall(self):
        if not rt.enabled('stall_watchdog', True):
            return
        raw = rt.DB.meta('active_play', '')
        if not raw:
            return
        try:
            info = json.loads(raw)
        except Exception:
            rt.DB.set_meta('active_play', '')
            return

        now_wall = time.time()
        if not self.isPlayingVideo():
            if now_wall - int(info.get('started', 0)) > 25:
                rt.DB.set_meta('active_play', '')
                self.reset()
            return

        if xbmc.getCondVisibility('Player.Paused'):
            self.stalled_since = 0.0
            self.cache_since = 0.0
            return

        now_m = time.monotonic()
        if self.started_mono <= 0:
            self.started_mono = now_m

        try:
            pts = float(self.getTime())
        except Exception:
            pts = self.last_pts

        if abs(pts - self.last_pts) >= 0.2:
            self.last_pts = pts
            self.stalled_since = 0.0
        elif now_m - self.started_mono > 4.0 and self.stalled_since == 0.0:
            self.stalled_since = now_m

        if xbmc.getCondVisibility('Player.Caching'):
            if self.cache_since == 0.0:
                self.cache_since = now_m
        else:
            self.cache_since = 0.0

        stalled = self.stalled_since and (now_m - self.stalled_since >= 12.0)
        caching_stuck = self.cache_since and (now_m - self.cache_since >= 14.0)
        if not (stalled or caching_stuck):
            return

        cid = info.get('cid', '')
        rt.log(f'Playback stalled for {cid}, stopping stream {info.get("url")}', xbmc.LOGWARNING)
        rt.DB.mark_health({'url': info['url'], 'headers': info['headers']}, False)
        rt.DB.set_meta('active_play', '')
        self.reset()
        self.stop()

        retry = int(info.get('retry', 0))
        if not info.get('pvr') and retry < 1 and cid:
            streams = rt.DB.streams(cid)
            if any(s['ok'] != 0 for s in streams):
                rt.notify('Stream neodpovídá — zkouším záložní zdroj…')
                xbmc.sleep(600)
                xbmc.executebuiltin(f'PlayMedia(plugin://plugin.video.iptv_er/?action=play&id={cid}&retry={retry + 1})')
                return
        rt.notify('Stream kanálu zamrzl nebo neodpovídá.')


def _refresh_pvr_artwork(playing):
    if not (Path(rt.DATA_DIR) / 'pvr.m3u8').is_file():
        return

    if rt.DB.meta('pvr_logo_format') != PVR_LOGO_FORMAT:
        # Migrate previously generated playlists, including those configured manually.
        if not playing:
            rt.refresh_pvr_files(silent=True)
        return

    if (
        rt.enabled('pvr_auto_refresh', True)
        and rt.DB.meta('pvr_artwork_pending') == '1'
        and rt.DB.meta('pvr_artwork_revision') != rt.DB.meta('artwork_revision')
    ):
        # IPTV Simple reads the updated playlist on its regular refresh.
        rt.refresh_pvr_files(silent=True, reload_client=False)



def sync_nova_setting(monitor):
    if monitor.settings_changed.is_set():
        monitor.settings_changed.clear()
        try:
            rt.sync_nova()
        except Exception:
            monitor.settings_changed.set()
            raise
    # Refresh the existing export even if a plugin invocation applied the change first.
    if (rt.enabled('pvr_auto_refresh', True) and
            (Path(rt.DATA_DIR) / 'pvr.m3u8').is_file() and
            rt.DB.meta('pvr_nova_status', '') != rt.DB.meta('nova_status', '')):
        rt.refresh_pvr_files(silent=True, reload_client=True, allow_empty=rt.nova_export_needs_clear())


def retry_deferred_pvr(playing):
    if not playing and rt.DB.meta('pvr_reload_pending', ''):
        rt.retry_pvr_reload()


def main():
    monitor = _Monitor()
    player = _PlayerWatcher()

    last_sync = 0.0
    last_epg = 0.0
    last_check = 0.0
    last_cz = 0.0
    last_pvr = 0.0
    last_bg = 0.0
    last_pvr_art = 0.0
    last_pvr_retry = 0.0

    if monitor.waitForAbort(20):
        return

    while not monitor.abortRequested():
        now = time.time()
        try:
            player.check_stall()
            sync_nova_setting(monitor)
            if now - last_pvr_retry >= 60:
                last_pvr_retry = now
                retry_deferred_pvr(player.isPlaying())
            rt.trigger_artwork_bg()

            if now - last_bg >= 60:
                last_bg = now
                updated = int(rt.DB.meta('updated'))
                available = bool(updated) or rt.DB.has_playable_channels()
                if rt.enabled('auto_sync', True) and available and now - last_sync > 900:
                    last_sync = now
                    if not updated or now - updated > rt.number('sync_hours', 24, 6, 168) * 3600:
                        rt.sync()

                if rt.enabled('auto_cz_epg', True) and available and now - last_cz > 900:
                    last_cz = now
                    if now - int(rt.DB.meta('cz_epg_updated')) > 6 * 3600:
                        try:
                            channels, programmes = rt.refresh_cz()
                            rt.log(f'CZ EPG: {channels} stations, {programmes} programmes')
                        except Exception as exc:
                            rt.log(f'CZ EPG: {exc}', xbmc.LOGWARNING)

                epg_url = rt.setting('epg_url').strip()
                if epg_url and rt.enabled('auto_epg', True) and now - last_epg > 900:
                    last_epg = now
                    if now - int(rt.DB.meta('epg_updated')) > 6 * 3600:
                        from resources.lib.catalog import download
                        rt.DB.import_epg(download(epg_url, limit=96 * 1024 * 1024, timeout=35))
                        if rt.enabled('pvr_auto_refresh', True):
                            rt.refresh_pvr_files(silent=True)

                if rt.enabled('pvr_auto_refresh', True) and updated and now - last_pvr > 3600:
                    last_pvr = now
                    if rt.pvr_is_configured() and int(rt.DB.meta('pvr_updated')) < max(updated, int(rt.DB.meta('cz_epg_updated')), int(rt.DB.meta('epg_updated'))):
                        rt.refresh_pvr_files(silent=True)

                if updated and now - last_pvr_art > 300:
                    last_pvr_art = now
                    _refresh_pvr_artwork(player.isPlaying())

                if rt.enabled('health_background', False) and now - last_check > 1800 and not player.isPlaying():
                    last_check = now
                    rt.DB.check_batch(5)
        except Exception as exc:
            rt.log(f'Service: {exc}', xbmc.LOGWARNING)

        wait_sec = 2 if (player.isPlayingVideo() or rt.DB.meta('active_play', '')) else 10
        if monitor.waitForAbort(wait_sec):
            break


if __name__ == '__main__':
    main()

"""Kodi PVR (pvr.iptvsimple) playlist, EPG, local artwork and instance setup."""
import json
import os
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, urlencode
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape, quoteattr

import xbmc
import xbmcvfs

from .catalog import playback_url

PVR_ADDON_ID = 'pvr.iptvsimple'
DATA_VFS = 'special://userdata/DATA--IPTV/'
PVR_M3U_VFS = DATA_VFS + 'pvr.m3u8'
PVR_EPG_VFS = DATA_VFS + 'pvr-epg.xml'
PVR_LOGO_FORMAT = 'local-image-v2'

_EXPORT_LOCK = threading.Lock()
_XML_CTRL_RE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]')

CATEGORY_CS = {
    'animation': 'Animované',
    'auto': 'Auto-Moto',
    'business': 'Ekonomika',
    'classic': 'Klasika',
    'comedy': 'Komedie',
    'cooking': 'Vaření',
    'culture': 'Kultura',
    'documentary': 'Dokumenty',
    'education': 'Vzdělávání',
    'entertainment': 'Zábava',
    'family': 'Rodina',
    'general': 'Všeobecné',
    'kids': 'Děti',
    'legislative': 'Politika',
    'lifestyle': 'Životní styl',
    'movies': 'Filmy',
    'music': 'Hudba',
    'news': 'Zpravodajství',
    'outdoor': 'Outdoor',
    'public': 'Veřejnoprávní',
    'religious': 'Náboženství',
    'science': 'Věda',
    'series': 'Seriály',
    'shop': 'Nakupování',
    'sports': 'Sport',
    'travel': 'Cestování',
    'weather': 'Počasí',
    'undefined': 'Ostatní',
    'relax': 'Relax',
}

COUNTRY_CS = {
    'CZ': 'Česko',
    'SK': 'Slovensko',
    'GB': 'Velká Británie',
    'US': 'USA',
    'DE': 'Německo',
    'PL': 'Polsko',
    'AT': 'Rakousko',
}


def _xml(s):
    return escape(_XML_CTRL_RE.sub('', str(s or '')))


def _attr(s):
    return _XML_CTRL_RE.sub('', str(s or '')).replace('"', "'").replace('\n', ' ').replace('\r', ' ')


def _xml_attr(value):
    return quoteattr(_XML_CTRL_RE.sub('', value))


def _programme_thumbnail(path):
    # Kodi 22 serializes the current event's raw thumbnail into PVR.GetChannels.
    # Supply the image URI there; IPTV Simple still receives a VFS path for the channel.
    return f'image://{quote(path, safe="")}/' if path else ''


def _scope_where(scope):
    if scope == 1:
        return "c.nsfw=0 AND (c.country='CZ' OR EXISTS(SELECT 1 FROM favourites f WHERE f.channel=c.id))"
    if scope == 2:
        return 'c.nsfw=0 AND EXISTS(SELECT 1 FROM favourites f WHERE f.channel=c.id)'
    if scope == 3:
        return "c.nsfw=0 AND (c.country IN ('CZ','SK','GB','US') OR EXISTS(SELECT 1 FROM favourites f WHERE f.channel=c.id))"
    if scope == 4:
        return 'c.nsfw=0'
    return "c.nsfw=0 AND (c.country IN ('CZ','SK') OR EXISTS(SELECT 1 FROM favourites f WHERE f.channel=c.id))"


def _group_label(country, cat_ids, fav):
    parts = []
    if fav:
        parts.append('Oblíbené')
    parts.append(COUNTRY_CS.get(country, country or 'Ostatní'))
    for cid in cat_ids[:1]:
        if cid in CATEGORY_CS:
            parts.append(CATEGORY_CS[cid])
    return ';'.join(dict.fromkeys(parts))


def export_pvr(cat, art_mgr, m3u_path, epg_path, scope=0, use_resolver=True, start_num=1, adaptive=False):
    """Export Kodi VFS artwork that Kodi can serve through its own image endpoint."""
    with _EXPORT_LOCK:
        artwork_revision = cat.meta('artwork_revision')
        where = _scope_where(int(scope))
        with cat.connect() as db:
            db.execute('BEGIN')  # Use one catalogue snapshot for channels, groups and streams.
            nova_row = db.execute("SELECT value FROM meta WHERE key='nova_status'").fetchone()
            nova_status = nova_row[0] if nova_row else ''
            channels = db.execute(
                f"""SELECT c.id,c.name,c.country,c.logo,c.logo_variants,z.url AS cz_logo,
                    EXISTS(SELECT 1 FROM favourites f WHERE f.channel=c.id) AS favourite
                    FROM channels c LEFT JOIN cz_logos z ON z.channel=c.id
                    WHERE {where} AND EXISTS(SELECT 1 FROM streams s WHERE s.channel=c.id)
                    ORDER BY favourite DESC,
                    CASE c.country WHEN 'CZ' THEN 0 WHEN 'SK' THEN 1 ELSE 2 END,
                    c.search, c.id"""
            ).fetchall()

            cat_map = {}
            for r in db.execute(
                f"""SELECT f.channel,f.value FROM facets f JOIN channels c ON c.id=f.channel
                    WHERE f.kind='category' AND f.value<>'xxx' AND ({where})
                    ORDER BY f.channel,f.value"""
            ):
                cat_map.setdefault(r['channel'], []).append(r['value'])

            best_streams = {}
            if not use_resolver:
                best_streams = {r['channel']: r for r in db.execute(
                    f"""SELECT s.channel,s.url,s.headers FROM channels c JOIN streams s ON s.rowid=(
                        SELECT candidate.rowid FROM streams candidate
                        LEFT JOIN health h ON h.url=candidate.url AND h.headers=candidate.headers AND h.checked>?
                        WHERE candidate.channel=c.id
                        ORDER BY CASE h.ok WHEN 1 THEN 0 WHEN 0 THEN 2 ELSE 1 END,
                                 candidate.height DESC, candidate.feed, candidate.url
                        LIMIT 1) WHERE {where}""",
                    (int(time.time()) - 86400,),
                )}

        queue = []
        m3u_lines = ['#EXTM3U']
        exported_channels = []
        chno = max(1, int(start_num))

        for ch in channels:
            cid = ch['id']
            logo_path = art_mgr.get_fast(cid, ch['name'], ch['logo'], ch['cz_logo'], queue,
                                        variants=ch['logo_variants'])
            cats = cat_map.get(cid, [])
            group = _group_label(ch['country'], cats, bool(ch['favourite']))

            m3u_lines.append(
                f'#EXTINF:-1 tvg-id="{_attr(cid)}" tvg-name="{_attr(ch["name"])}" '
                f'tvg-chno="{chno}" tvg-logo="{_attr(logo_path)}" group-title="{_attr(group)}",{_attr(ch["name"])}'
            )
            if use_resolver:
                query = urlencode({'action': 'play', 'id': cid, 'pvr': '1'})
                m3u_lines.append(f'plugin://plugin.video.iptv_er/?{query}')
            else:
                s = best_streams[cid]
                clean = s['url'].split('?', 1)[0].lower()
                if adaptive and clean.endswith(('.m3u8', '.mpd')):
                    m3u_lines.append('#KODIPROP:inputstream=inputstream.adaptive')
                    mime = 'application/dash+xml' if clean.endswith('.mpd') else 'application/vnd.apple.mpegurl'
                    m3u_lines.append(f'#KODIPROP:inputstream.adaptive.manifest_type={"mpd" if clean.endswith(".mpd") else "hls"}')
                    m3u_lines.append(f'#KODIPROP:mimetype={mime}')
                headers = json.loads(s['headers'])
                if headers.get('User-Agent'):
                    m3u_lines.append('#EXTVLCOPT:http-user-agent=' + headers['User-Agent'])
                if headers.get('Referer'):
                    m3u_lines.append('#EXTVLCOPT:http-referrer=' + headers['Referer'])
                m3u_lines.append(playback_url(s))

            exported_channels.append((
                cid,
                ch['name'],
                ch['country'] or '',
                logo_path,
                [CATEGORY_CS[x] for x in cats if x in CATEGORY_CS],
            ))
            chno += 1

        art_mgr.flush_queue(queue, prioritize=False)

        suffix = f'.{os.getpid()}.{threading.get_ident()}.tmp'
        m3u_target = Path(m3u_path)
        m3u_tmp = m3u_target.with_name(m3u_target.name + suffix)
        m3u_tmp.write_text('\n'.join(m3u_lines) + '\n', encoding='utf-8')

        epg_target = Path(epg_path)
        epg_tmp = epg_target.with_name(epg_target.name + suffix)
        now = int(time.time())
        min_stop = now - 6 * 3600
        exported_ids = {c[0] for c in exported_channels}
        thumbnail_by_cid = {c[0]: _programme_thumbnail(c[3]) for c in exported_channels}
        genres_by_cid = {c[0]: c[4] for c in exported_channels}

        def fmt(ts):
            return datetime.fromtimestamp(ts, timezone.utc).strftime('%Y%m%d%H%M%S +0000')

        prog_count = 0
        has_live_epg = set()

        with cat.connect() as db:
            with open(epg_tmp, 'w', encoding='utf-8') as fh:
                fh.write('<?xml version="1.0" encoding="UTF-8"?>\n')
                fh.write('<tv generator-info-name="IPTV.ER">\n')
                for cid, cname, _, logo_path, _ in exported_channels:
                    fh.write(f'  <channel id="{_xml(cid)}">\n')
                    fh.write(f'    <display-name>{_xml(cname)}</display-name>\n')
                    if logo_path:
                        fh.write(f'    <icon src={_xml_attr(logo_path)}/>\n')
                    fh.write('  </channel>\n')

                covered_ext = set()
                for r in db.execute(
                    'SELECT tvg,start,stop,title,description FROM programmes WHERE stop>? ORDER BY tvg,start',
                    (min_stop,),
                ):
                    tvg = r['tvg'].split('@', 1)[0]
                    if tvg not in exported_ids:
                        continue
                    covered_ext.add(tvg)
                    if r['start'] <= now < r['stop']:
                        has_live_epg.add(tvg)
                    icon_src = thumbnail_by_cid[tvg]
                    fh.write(f'  <programme start="{fmt(r["start"])}" stop="{fmt(r["stop"])}" channel="{_xml(tvg)}">\n')
                    fh.write(f'    <title>{_xml(r["title"])}</title>\n')
                    if r['description']:
                        fh.write(f'    <desc>{_xml(r["description"])}</desc>\n')
                    if icon_src:
                        fh.write(f'    <icon src={_xml_attr(icon_src)}/>\n')
                    for g in genres_by_cid.get(tvg, [])[:2]:
                        fh.write(f'    <category>{_xml(g)}</category>\n')
                    fh.write('  </programme>\n')
                    prog_count += 1

                for r in db.execute(
                    'SELECT tvg,start,stop,title,description FROM cz_programmes WHERE stop>? ORDER BY tvg,start',
                    (min_stop,),
                ):
                    tvg = r['tvg']
                    if tvg not in exported_ids or tvg in covered_ext:
                        continue
                    if r['start'] <= now < r['stop']:
                        has_live_epg.add(tvg)
                    icon_src = thumbnail_by_cid[tvg]
                    fh.write(f'  <programme start="{fmt(r["start"])}" stop="{fmt(r["stop"])}" channel="{_xml(tvg)}">\n')
                    fh.write(f'    <title lang="cs">{_xml(r["title"])}</title>\n')
                    if r['description']:
                        fh.write(f'    <desc lang="cs">{_xml(r["description"])}</desc>\n')
                    if icon_src:
                        fh.write(f'    <icon src={_xml_attr(icon_src)}/>\n')
                    for g in genres_by_cid.get(tvg, [])[:2]:
                        fh.write(f'    <category lang="cs">{_xml(g)}</category>\n')
                    fh.write('  </programme>\n')
                    prog_count += 1

                slot_base = (now // 3600) * 3600 - 3600
                for cid, cname, country_code, _, genres in exported_channels:
                    if cid in has_live_epg:
                        continue
                    c_label = COUNTRY_CS.get(country_code, country_code)
                    desc = f'Živé televizní vysílání stanice {cname} ({c_label}).'
                    for idx in range(4):
                        s_ts = slot_base + idx * 6 * 3600
                        e_ts = s_ts + 6 * 3600
                        fh.write(f'  <programme start="{fmt(s_ts)}" stop="{fmt(e_ts)}" channel="{_xml(cid)}">\n')
                        fh.write(f'    <title lang="cs">{_xml(cname)} · Živé vysílání</title>\n')
                        fh.write(f'    <desc lang="cs">{_xml(desc)}</desc>\n')
                        if thumbnail := thumbnail_by_cid[cid]:
                            fh.write(f'    <icon src={_xml_attr(thumbnail)}/>\n')
                        for g in genres[:2]:
                            fh.write(f'    <category lang="cs">{_xml(g)}</category>\n')
                        fh.write('  </programme>\n')
                        prog_count += 1

                fh.write('</tv>\n')
            os.replace(epg_tmp, epg_target)
            os.replace(m3u_tmp, m3u_target)
            db.executemany(
                'INSERT OR REPLACE INTO meta VALUES (?,?)',
                (
                    ('pvr_updated', str(now)),
                    ('pvr_logo_format', PVR_LOGO_FORMAT),
                    ('pvr_nova_status', nova_status),
                    ('pvr_artwork_revision', artwork_revision),
                    ('pvr_artwork_pending', str(int(bool(queue)))),
                ),
            )

        return len(exported_channels), prog_count


def _jsonrpc(method, params):
    payload = json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params})
    try:
        return json.loads(xbmc.executeJSONRPC(payload))
    except Exception:
        return {}


def pvr_diag():
    res = _jsonrpc(
        'PVR.GetChannels',
        {'channelgroupid': 'alltv', 'properties': ['channel', 'thumbnail'], 'limits': {'start': 0, 'end': 3}},
    )
    channels = res.get('result', {}).get('channels') or []
    return [(c.get('channel', ''), c.get('thumbnail', '')) for c in channels]


def _pvr_addon():
    res = _jsonrpc('Addons.GetAddonDetails', {'addonid': PVR_ADDON_ID, 'properties': ['enabled']})
    return res.get('result', {}).get('addon')


def _set_pvr_enabled(enabled):
    response = _jsonrpc('Addons.SetAddonEnabled', {'addonid': PVR_ADDON_ID, 'enabled': enabled})
    return response.get('result') == 'OK'


def _pvr_profile_dir():
    return Path(xbmcvfs.translatePath(f'special://profile/addon_data/{PVR_ADDON_ID}/'))


def _read_instance(path):
    try:
        root = ET.parse(path).getroot()
    except (OSError, ET.ParseError):
        return None
    return root if root.tag == 'settings' else None


def _uses_pvr_export(root):
    if root is None:
        return False
    plain_path = root.findtext("./setting[@id='m3uPath']", '').strip()
    path_type = root.findtext("./setting[@id='m3uPathType']", '0').strip()
    return path_type == '0' and bool(plain_path) and (
        plain_path == PVR_M3U_VFS
        or os.path.normcase(os.path.normpath(plain_path))
        == os.path.normcase(os.path.normpath(xbmcvfs.translatePath(PVR_M3U_VFS)))
    )


def _find_target_instance(profile_dir):
    existing = set()
    for path in sorted(profile_dir.glob('instance-settings-*.xml')):
        match = re.fullmatch(r'instance-settings-(\d+)\.xml', path.name)
        if match:
            existing.add(int(match[1]))
            if _uses_pvr_export(_read_instance(path)):
                return path

    first = profile_dir / 'instance-settings-1.xml'
    default = _read_instance(first)
    if default is not None and all(
        not (setting.text or '').strip()
        for setting in default
        if setting.get('id') in {'m3uPath', 'm3uUrl', 'xtreamServer'}
    ):
        return first
    instance_id = 1
    while instance_id in existing:
        instance_id += 1
    return profile_dir / f'instance-settings-{instance_id}.xml'


def _configured_instances():
    for path in _pvr_profile_dir().glob('instance-settings-*.xml'):
        root = _read_instance(path)
        if _uses_pvr_export(root):
            yield root


def is_pvr_configured():
    return next(_configured_instances(), None) is not None


def reload_pvr(log=lambda msg: None):
    instances = list(_configured_instances())
    if instances and all(
        root.findtext("./setting[@id='reloadOnLocalFileChange']", 'false').strip().lower() == 'true'
        for root in instances
    ):
        # Piers watches local files; avoid restarting every instance on each export.
        return True
    if not (_pvr_addon() or {}).get('enabled'):
        return False
    if xbmc.Player().isPlaying():
        log('PVR reload deferred while playback is active')
        return False
    if not _set_pvr_enabled(False):
        return False
    xbmc.sleep(900)
    if not _set_pvr_enabled(True):
        log('PVR IPTV Simple Client could not be enabled again')
        return False
    log('PVR IPTV Simple Client reloaded')
    return True


def configure_iptv_simple(pre_export_fn=None, log=lambda msg: None):
    """Configure the instance for this export, preserving other sources and settings."""
    addon = _pvr_addon()
    if addon is None:
        xbmc.executebuiltin(f'InstallAddon({PVR_ADDON_ID})')
        deadline = time.monotonic() + 15
        while addon is None and time.monotonic() < deadline:
            xbmc.sleep(500)
            addon = _pvr_addon()
    if addon is None:
        return False, 'Doplněk PVR IPTV Simple Client není nainstalován. Potvrď instalaci v Kodi a akci opakuj.'
    if xbmc.Player().isPlaying():
        return False, 'Před nastavením IPTV Simple Client zastav přehrávání.'

    extra_msg = ''
    if pre_export_fn is not None:
        ch_count, prog_count = pre_export_fn()
        if ch_count:
            extra_msg = f'\nExportováno {ch_count} stanic a {prog_count} pořadů do DATA--IPTV.'

    was_enabled = addon.get('enabled', False)
    if was_enabled:
        if not _set_pvr_enabled(False):
            return False, 'IPTV Simple Client se nepodařilo zastavit.'
        xbmc.sleep(500)

    try:
        profile_dir = _pvr_profile_dir()
        profile_dir.mkdir(parents=True, exist_ok=True)
        target = _find_target_instance(profile_dir)
        root = _read_instance(target)
        if root is None:
            root = ET.Element('settings', version='2')
        settings = {
            'kodi_addon_instance_name': 'IPTV.ER',
            'kodi_addon_instance_enabled': 'true',
            'm3uPathType': '0',
            'm3uPath': PVR_M3U_VFS,
            'm3uCache': 'false',
            'm3uRefreshMode': '1',
            'reloadOnLocalFileChange': 'true',
            'epgPathType': '0',
            'epgPath': PVR_EPG_VFS,
            'epgCache': 'false',
            'useLogosLocalPathOnly': 'false',
            'logoFromEpg': '1',
            'useEpgGenreText': 'true',
        }
        if root.find("./setting[@id='m3uRefreshIntervalMins']") is None:
            settings['m3uRefreshIntervalMins'] = '60'

        for key, value in settings.items():
            node = root.find(f"./setting[@id='{key}']")
            if node is None:
                node = ET.SubElement(root, 'setting', id=key)
            node.attrib.pop('default', None)
            node.text = value
        ET.indent(root, space='    ')
        tmp = target.with_name(f'{target.name}.{os.getpid()}.{threading.get_ident()}.tmp')
        try:
            ET.ElementTree(root).write(tmp, encoding='utf-8', xml_declaration=True)
            os.replace(tmp, target)
        finally:
            tmp.unlink(missing_ok=True)
    except Exception:
        if was_enabled:
            _set_pvr_enabled(True)
        raise

    if not _set_pvr_enabled(True):
        return False, 'Nastavení bylo uloženo. Zapni IPTV Simple Client v nastavení Kodi.'
    log(f'Configured {PVR_ADDON_ID} at {target.name}')
    return True, f'PVR IPTV Simple Client nastaven ({target.name}).{extra_msg}'

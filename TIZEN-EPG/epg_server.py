#!/usr/bin/env python3

import calendar
import gzip
import hashlib
import html as html_lib
import io
import json
import math
import os
import random
import re
import socket
import struct
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zlib

from bisect import bisect_right
from collections import OrderedDict, deque
from concurrent.futures import Future
from email.utils import parsedate_to_datetime
from functools import lru_cache
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from operator import itemgetter

import tubehaus





PORT = int(os.environ.get("PORT", "58082"))
ES_PORT = int(os.environ.get("ES_PORT", "9777"))
ES_ADVERTISED_PORT = int(os.environ.get("ES_ADVERTISED_PORT", str(ES_PORT)))

INTERVAL_SEC = int(os.environ.get("INTERVAL_SEC", "14400"))
HOURS_AHEAD = int(os.environ.get("HOURS_AHEAD", "48"))

DATA_DIR = "/app/data"

UA = "Mozilla/5.0 (compatible; TizenER-EPG/1.0)"

TRAKT_CLIENT_ID = os.environ.get("TRAKT_CLIENT_ID", "gU_-4K9PZ16ucM0hDbXa_y_Yy9wWPLI8xL7rUync24o")
TRAKT_CLIENT_SECRET = os.environ.get("TRAKT_CLIENT_SECRET", "")





SOURCES = {
    "cz": {
        "m3u": [
            "https://iptv-org.github.io/iptv/languages/ces.m3u",
            "https://iptv-org.github.io/iptv/countries/cz.m3u",
        ],
        "skip": {
            "iHypnosisTV.uk@SD",
            "EbS.be@SD",
            "EbSPlus.be@SD",
            "MISATV.ro@Czech",
            "InvestigationDiscovery.hu@SD",
        },
        "epg": [
            "https://iptv-epg.org/files/epg-cz.xml.gz",
            "https://epgshare01.online/epgshare01/epg_ripper_CZ1.xml.gz",
            "https://epgshare01.online/epgshare01/epg_ripper_SK1.xml.gz",
            "https://www.open-epg.com/files/czech.xml.gz",
        ],
        "epg_out": "epg.json",
        "m3u_out": "ces.m3u",
        "missing_out": "missing-cz.json",
    },
    "sk": {
        "m3u": [
            "https://iptv-org.github.io/iptv/languages/slk.m3u",
        ],
        "skip": set(),
        "epg": [
            "https://epgshare01.online/epgshare01/epg_ripper_SK1.xml.gz",
            "https://epgshare01.online/epgshare01/epg_ripper_CZ1.xml.gz",
            "https://www.open-epg.com/files/czech.xml.gz",
        ],
        "epg_out": "epg-sk.json",
        "m3u_out": "slk.m3u",
        "missing_out": "missing-sk.json",
    },
}


MAPPING = {
    "AMCEurope.uk": "AMC.cz",
    "AnimalPlanet.cz": "Animal.Planet.cz",
    "ArenaSport1.sk": "Arena.Sport.1.HD.sk",
    "AXNBlack.us": "AXN.Black.cz",
    "AXNCEE.es": "AXN.cz",
    "AXNWhite.us": "AXN.White.cz",
    "BarrandovKrimi.cz": "Barrandov.Krimi.cz",
    "CanalPlusActionEurope.nl": "Canal+.Action.cz",
    "CanalPlusCesko.cz": "Canal+.cz",
    "CanalPlusSport1.cz": "Canal+.Sport.cz",
    "CartoonNetworkCEE.uk": "Cartoon.Network.cz",
    "CartoonitoCEE.uk": "Cartoonito.cz",
    "Cinemax2.cz": "Cinemax.2.cz",
    "Cinemax.cz": "Cinemax.cz",
    "CNNPrimaNews.cz": "CNN.Prima.News.cz",
    "CT1.cz": "ČT1.cz",
    "CT2.cz": "ČT2.cz",
    "CT24.cz": "ČT24.cz",
    "CTDecko.cz": "ČT.:D.cz",
    "CTSport.cz": "ČT.sport.cz",
    "DiscoveryChannel.cz": "Discovery.Channel.cz",
    "DisneyChannel.cz": "Disney.Channel.cz",
    "DisneyChannel.hu": "Disney.Channel.cz",
    "DisneyJunior.cz": "Disney.Junior.cz",
    "Eurosport1.fr": "Eurosport.1.cz",
    "Eurosport2.fr": "Eurosport.2.cz",
    "FilmPlus.cz": "Film+.cz",
    "FoodNetwork.cz": "Food.Network.cz",
    "GolfChannel.cz": "Golf.Channel.cz",
    "HBO2.cz": "HBO2.cz",
    "HBO3.cz": "HBO3.cz",
    "HBO.cz": "HBO.cz",
    "HGTV.cz": "HGTV.cz",
    "History.cz": "History.Channel.cz",
    "InvestigationDiscovery.cz": "ID.cz",
    "Jihoceskatelevize.cz": "Jihočeská.televize.cz",
    "JimJam.hu": "Jim.Jam.cz",
    "JimJamEurope.uk": "Jim.Jam.cz",
    "KinoBarrandov.cz": "Barrandov.Kino.cz",
    "LoveNature.ca": "Love.Nature.cz",
    "MinimaxCEE.cz": "Minimax.cz",
    "MnauTV.cz": "Mňau.TV.cz",
    "NationalGeographic.cz": "National.Geographic.cz",
    "NationalGeographicWild.cz": "National.Geographic.Wild.cz",
    "Nickelodeon.cz": "Nickelodeon.cz",
    "Nicktoons.cz": "Nicktoons.cz",
    "Ocko.cz": "Óčko.cz",
    "OckoBlack.cz": "Óčko.Black.cz",
    "OckoExpres.cz": "Óčko.Expres.cz",
    "OckoStar.cz": "Óčko.Star.cz",
    "PolarTV.cz": "POLAR.cz",
    "Prima.cz": "Prima.cz",
    "PrimaCool.cz": "Prima.Cool.cz",
    "PrimaKrimi.cz": "Prima.Krimi.cz",
    "PrimaLove.cz": "Prima.LOVE.cz",
    "PrimaMax.cz": "Prima.MAX.cz",
    "PrimaShow.cz": "Prima.Show.cz",
    "PrimaStar.cz": "Prima.Star.cz",
    "PrimaZoom.cz": "Prima.ZOOM.cz",
    "RetroMusicTV.cz": "Retro.Music.TV.cz",
    "SlagerMuzika.cz": "Šlágr.Muzika.cz",
    "SlagerOriginal.cz": "Šlágr.Originál.cz",
    "Spektrum.cz": "Spektrum.cz",
    "SpektrumHome.cz": "Spektrum.Home.cz",
    "Sport1.cz": "Sport1.cz",
    "Sport2.cz": "Sport2.cz",
    "SportyTV.cz": "Sporty.TV.cz",
    "TelevizePrerov.cz": "Televize.Přerov.cz",
    "TelevizeSeznam.cz": "Seznam.cz.TV.cz",
    "TheFishingHuntingChannel.hu": "Fishing.&.Hunting.cz",
    "TLC.cz": "TLC.cz",
    "TravelChannel.cz": "Travel.Channel.cz",
    "Travelxp.in": "Travelxp.HD.cz",
    "TVBarrandov.cz": "Barrandov.cz",
    "TVBrno1.cz": "TV.Brno.1.cz",
    "TVNoe.cz": "Noe.cz",
    "TVNoePlus.cz": "Noe+.cz",
    "TVPaprika.cz": "TV.Paprika.cz",
    "UTV.cz": "ÚTV.cz",
    "ViasatEpicDrama.uk": "Epic.Drama.cz",
    "ViasatExplore.cz": "Viasat.Explore.cz",
    "ViasatHistory.cz": "Viasat.History.cz",
    "ViasatNature.cz": "Viasat.Nature.cz",
    "WarnerTV.cz": "Warner.TV.cz",
    "YachtingTV.cz": "Yachting.TV.cz",
}


STAMP_RE = re.compile(
    r"^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2}):?(\d{2}))?"
)
ATTR_RE = re.compile(r'([\w-]+)="([^"]*)"')
SUFFIX_RE = re.compile(
    r"\s+(?:fhd|uhd|hd|sd|hevc|4k|cz|sk|czechia|czech\s+republic|czech)$", re.I
)
ONSCREEN_EP_RE = re.compile(r"\bS(\d{1,2})\s*E(\d{1,3})\b|\b(\d{1,2})x(\d{1,3})\b", re.I)


status = {"cz": {}, "sk": {}}
refresh_lock = threading.Lock()
last_manual_refresh = float("-inf")
epg_retry_after = {}
EPG_RATE_LIMIT_FALLBACK = 300


def norm_key(s):
    s = unicodedata.normalize("NFKD", str(s or ""))
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    return re.sub(r"[^a-z0-9]", "", s)


def strip_base(s):
    return re.sub(r"\.(cz|sk)$", "", str(s or "").split("@")[0], flags=re.I)


def strip_suffix(s):
    return SUFFIX_RE.sub("", str(s or "")).strip()


def parse_stamp(s):
    m = STAMP_RE.match((s or "").strip())
    if not m:
        return None
    y, mo, d, h, mi, sec = [int(x) for x in m.groups()[:6]]
    ts = calendar.timegm((y, mo, d, h, mi, sec, 0, 0, 0))
    if m.group(7):
        off = (int(m.group(8)) * 60 + int(m.group(9))) * (-1 if m.group(7) == "-" else 1)
        ts -= off * 60
    return ts


def extract_ep(elem):
    for ep_el in elem.findall("episode-num"):
        sys_name = (ep_el.attrib.get("system") or "").lower()
        txt = (ep_el.text or "").strip()
        if not txt:
            continue
        if sys_name == "xmltv_ns":
            parts = txt.split(".")
            if len(parts) >= 2:
                s_part = parts[0].split("/")[0].strip()
                e_part = parts[1].split("/")[0].strip()
                if s_part.isdigit() and e_part.isdigit():
                    s_num = int(s_part) + 1
                    e_num = int(e_part) + 1
                    if 1 <= s_num <= 99 and 1 <= e_num <= 999:
                        return f"S{s_num:02d}E{e_num:02d}"
        else:
            m = ONSCREEN_EP_RE.search(txt)
            if m:
                s_num = int(m.group(1) or m.group(3))
                e_num = int(m.group(2) or m.group(4))
                if 1 <= s_num <= 99 and 1 <= e_num <= 999:
                    return f"S{s_num:02d}E{e_num:02d}"
    return ""


def fetch_bytes(url, timeout=90, headers=None):
    hdrs = {"User-Agent": UA}
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def atomic_write(filename, content_bytes):
    os.makedirs(DATA_DIR, exist_ok=True)
    path = os.path.join(DATA_DIR, filename)
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(content_bytes)
    os.replace(tmp, path)


def publish_guide_file(filename, payload):
    # Keeping the file identity lets Yatse reuse the parsed programme snapshot.
    try:
        with open(os.path.join(DATA_DIR, filename), "rb") as stream:
            if stream.read(len(payload) + 1) == payload:
                return
    except OSError:
        pass
    atomic_write(filename, payload)


def read_json_file(filename, default):
    path = os.path.join(DATA_DIR, filename)
    if not os.path.exists(path):
        return default
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def write_json_file(filename, obj):
    try:
        atomic_write(filename, json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
        return True
    except Exception:
        return False


def valid_iptv_logo(url):
    url = str(url or "").strip()
    if url.startswith("//"):
        url = "https:" + url
    return url if re.fullmatch(r'https?://[^\s"<>]+', url) else ""


def with_m3u_logo(line, logo):
    for attribute in ATTR_RE.finditer(line):
        if attribute[1] == "tvg-logo":
            return line[:attribute.start(2)] + logo + line[attribute.end(2):]
    offset = re.match(r"#EXTINF:[^,\s]*", line).end()
    return line[:offset] + f' tvg-logo="{logo}"' + line[offset:]


def merge_m3u(texts, skip_ids=None, fallback_logos=None):
    skip_ids = skip_ids or set()
    fallback_logos = fallback_logos or {}
    entries = {}
    logos = {}
    for text in texts:
        block, attrs = [], {}
        for raw_line in text.splitlines():
            l = raw_line.strip()
            if not l or l.startswith("#EXTM3U"):
                continue
            if l.startswith("#EXTINF:"):
                block = [l]
                attrs = dict(ATTR_RE.findall(l))
            elif l.startswith("#"):
                if block:
                    block.append(l)
            elif re.match(r"^https?://", l, re.I):
                if block:
                    block.append(l)
                    tid = attrs.get("tvg-id", "")
                    if tid not in skip_ids:
                        entries.setdefault(tid or l, (block, tid, attrs.get("tvg-logo")))
                        logo = valid_iptv_logo(attrs.get("tvg-logo"))
                        if tid and logo:
                            logos.setdefault(tid, logo)
                    block, attrs = [], {}
    lines = ["#EXTM3U"]
    for block, tid, original_logo in entries.values():
        if not valid_iptv_logo(original_logo):
            logo = logos.get(tid) or valid_iptv_logo(fallback_logos.get(tid))
            if logo:
                block[0] = with_m3u_logo(block[0], logo)
        lines.append("\n".join(block))
    return ("\n".join(lines) + "\n").encode("utf-8")


def parse_m3u(text):
    channels = []
    block_attrs = None
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#EXTINF:"):
            attrs = dict(ATTR_RE.findall(line))
            tid = attrs.get("tvg-id", "")
            base_id = tid.split("@")[0] if tid else ""
            no_quotes = re.sub(r'"[^"]*"', "", line)
            parts = no_quotes.split(",", 1)
            name = parts[1].strip() if len(parts) > 1 else attrs.get("tvg-name", tid)
            name = re.sub(r" \(Czech Republic\)| \(\d+[pi]\)", "", name)
            name = re.sub(r"^CT(\d)", r"ČT\1", name)
            name = re.sub(r"^CT Sport", "ČT sport", name)
            name = re.sub(r"^CT Decko", "ČT :D", name)
            name = re.sub(r"^Ocko", "Óčko", name)
            block_attrs = {
                "id": tid,
                "base": base_id,
                "name": name,
                "logo": attrs.get("tvg-logo", ""),
                "group": (attrs.get("group-title") or "Ostatní").split(";")[0],
            }
        elif re.match(r"^https?://", line, re.I) and block_attrs is not None:
            block_attrs["url"] = line
            block_attrs["key"] = block_attrs["id"] or line
            block_attrs["epg"] = MAPPING.get(block_attrs["base"]) or block_attrs["id"] or block_attrs["name"]
            block_attrs["num"] = len(channels) + 1
            channels.append(block_attrs)
            block_attrs = None
    return channels


def build_wanted(channels, use_mapping):
    exact = {}
    norm = {}
    names = {}

    def add_key(raw, target):
        if not raw:
            return
        exact[raw] = target
        nk = norm_key(raw)
        if len(nk) >= 2 and nk not in norm:
            norm[nk] = target
        nb = norm_key(strip_base(raw))
        if len(nb) >= 2 and nb not in norm:
            norm[nb] = target

    if use_mapping:
        for src_id, dst_id in MAPPING.items():
            add_key(src_id, dst_id)
            add_key(dst_id, dst_id)

    for ch in channels:
        base = ch["base"]
        target = (MAPPING.get(base) if use_mapping else None) or base or ch["name"]
        if base:
            add_key(base, target)
        if ch["id"]:
            add_key(ch["id"], target)
        nm = ch["name"]
        if nm:
            nn = norm_key(nm)
            if len(nn) >= 2 and nn not in names:
                names[nn] = target
            ns = norm_key(strip_suffix(nm))
            if len(ns) >= 3 and ns not in names:
                names[ns] = target

    return exact, norm, names


def match_id(cid, exact, norm):
    if cid in exact:
        return exact[cid]
    nc = norm_key(cid)
    if nc in norm:
        return norm[nc]
    nb = norm_key(strip_base(cid))
    if len(nb) >= 2 and nb in norm:
        return norm[nb]
    return None


def parse_xmltv(raw_bytes, wanted, now, skip_targets=None, logos=None):
    exact, norm, names = wanted
    skip_targets = skip_targets or set()
    min_stop = now - 600
    max_start = now + HOURS_AHEAD * 3600
    cid_to_target = {}
    db = {}
    ep_count = 0

    bio = io.BytesIO(raw_bytes)
    stream = gzip.GzipFile(fileobj=bio) if raw_bytes[:2] == b"\x1f\x8b" else bio
    try:
        ctx = ET.iterparse(stream, events=("start", "end"))
        _, root = next(ctx)
        for event, elem in ctx:
            if event != "end":
                continue
            if elem.tag == "channel":
                cid = elem.attrib.get("id", "")
                if cid:
                    # Match artwork only by playlist ID or explicit EPG mapping, never by name.
                    logo_target = exact.get(cid)
                    if logos is not None and logo_target and logo_target not in logos:
                        for icon in elem.findall("icon"):
                            logo = valid_iptv_logo(icon.get("src"))
                            if logo:
                                logos[logo_target] = logo
                                break
                    target = match_id(cid, exact, norm)
                    if not target:
                        for dn_el in elem.findall("display-name"):
                            dn = (dn_el.text or "").strip()
                            if not dn:
                                continue
                            nd = norm_key(dn)
                            ns = norm_key(strip_suffix(dn))
                            if nd in names:
                                target = names[nd]
                                break
                            if len(ns) >= 3 and ns in names:
                                target = names[ns]
                                break
                    if target and target not in skip_targets:
                        cid_to_target[cid] = target
                elem.clear()
                root.clear()
            elif elem.tag == "programme":
                cid = elem.attrib.get("channel", "")
                target = cid_to_target.get(cid) or match_id(cid, exact, norm)
                if target and target not in skip_targets:
                    start = parse_stamp(elem.attrib.get("start"))
                    stop = parse_stamp(elem.attrib.get("stop"))
                    if start is not None and stop is not None and start < stop and stop > min_stop and start <= max_start:
                        title_el = elem.find("title")
                        title = re.sub(r"\s+", " ", (title_el.text or "")).strip() if title_el is not None else ""
                        if title:
                            ep = extract_ep(elem)
                            if ep:
                                ep_count += 1
                                db.setdefault(target, []).append([start, stop, title, ep])
                            else:
                                db.setdefault(target, []).append([start, stop, title])
                elem.clear()
                root.clear()
    finally:
        if stream is not bio:
            stream.close()

    for k, arr in list(db.items()):
        arr.sort(key=lambda x: x[0])
        clean = []
        for item in arr:
            if not clean or clean[-1][0] != item[0] or clean[-1][2] != item[2]:
                clean.append(item)
        db[k] = clean

    return db, ep_count


def refresh_iptv_playlist(cfg, info, persist_ids):
    filename = cfg["m3u_out"]
    try:
        with open(os.path.join(DATA_DIR, filename), encoding="utf-8-sig", errors="replace") as old:
            previous_text = old.read()
    except OSError:
        previous_text = ""
    previous = parse_m3u(previous_text)
    previous_logos = {ch["id"]: ch["logo"] for ch in previous if ch["id"] and ch["logo"]}
    urls = cfg["m3u"] if isinstance(cfg["m3u"], list) else [cfg["m3u"]]
    texts, errors = [], []
    for url in urls:
        try:
            text = fetch_bytes(url, timeout=30).decode("utf-8-sig", errors="replace")
            if (not text.lstrip().startswith("#EXTM3U") or
                    re.search(r"^#EXT-X-(TARGETDURATION|STREAM-INF):", text, re.M) or not parse_m3u(text)):
                raise ValueError("no valid stations in playlist")
            texts.append(text)
        except Exception as exc:
            errors.append(f"{url}: {exc}")
            print(f"[iptv] M3U failed ({url}): {exc}")

    # A partial refresh must not drop all stations from the unavailable source.
    info["m3u_partial"] = bool(errors and texts)
    if errors and previous:
        texts = [previous_text]
        info["m3u_cached"] = True
    payload = merge_m3u(texts, cfg.get("skip"), previous_logos)
    channels = parse_m3u(payload.decode("utf-8"))
    if not channels:
        errors.append("no playable stations after filtering")
        info["m3u_cached"] = bool(previous)
        return previous, previous_logos, [], b"", errors
    try:
        if persist_ids:
            pvr_channels(previous)  # Claim existing IDs before the first reordered playlist is published.
            pvr_channels(channels)
        if payload != previous_text.encode("utf-8"):
            atomic_write(filename, payload)
    except (OSError, ValueError) as exc:
        errors.append(f"could not publish playlist: {exc}")
        info["m3u_cached"] = bool(previous)
        return previous, previous_logos, [], b"", errors
    info["m3u_ok"] = not errors
    return channels, previous_logos, texts, payload, errors


def retain_missing_epg(merged, stations, cfg, use_mapping, now):
    path = os.path.join(DATA_DIR, cfg["epg_out"])
    try:
        previous = read_lan_epg(path, file_fingerprint(path))
    except (OSError, ValueError):
        return 0
    targets = {(MAPPING.get(ch["base"]) if use_mapping else None) or ch["base"] or ch["name"]
               for ch in stations}
    cached = 0
    for target in sorted(targets):
        programmes = previous.get(target)
        if not isinstance(programmes, list):
            continue
        active = [p for p in programmes if isinstance(p, list) and len(p) >= 3
                  and type(p[0]) is int and type(p[1]) is int and p[0] < p[1] and isinstance(p[2], str) and p[2].strip()
                  and p[1] > now - 600 and p[0] <= now + HOURS_AHEAD * 3600]
        if not active:
            continue
        fresh = merged.get(target)
        if fresh:
            # Only attach an unambiguous, continuous tail; never replace fresh
            # programmes or fill a gap with an old schedule that may have changed.
            boundary = max(row[1] for row in fresh)
            by_start = {}
            for row in active:
                by_start.setdefault(row[0], []).append(row)
            tail = []
            while boundary in by_start and len(by_start[boundary]) == 1:
                row = by_start[boundary][0]
                tail.append(row)
                boundary = row[1]
            if tail:
                merged[target] = fresh + tail
                cached += 1
        else:
            merged[target] = active
            cached += 1
    return cached


def epg_retry_delay(header):
    if not header:
        return EPG_RATE_LIMIT_FALLBACK
    raw = header.strip()
    try:
        if re.fullmatch(r"[0-9]+", raw):
            seconds = float(raw)
        else:
            retry_date = parsedate_to_datetime(raw)
            if retry_date.tzinfo is None:
                return EPG_RATE_LIMIT_FALLBACK
            seconds = retry_date.timestamp() - time.time()
        if math.isfinite(seconds):
            return max(1, math.ceil(seconds))
    except (ValueError, TypeError, OverflowError, OSError):
        pass
    return EPG_RATE_LIMIT_FALLBACK


def download_guide(lang, url):
    remaining = epg_retry_after.get(url, 0) - time.monotonic()
    if remaining > 0:
        raise OSError(f"HTTP 429: retry in {math.ceil(remaining)} s")
    epg_retry_after.pop(url, None)
    print(f"[{lang}] Fetching EPG: {url}")
    try:
        return fetch_bytes(url, timeout=90)
    except urllib.error.HTTPError as exc:
        if exc.code != 429:
            raise
        delay = epg_retry_delay(exc.headers.get("Retry-After") if exc.headers else None)
        epg_retry_after[url] = time.monotonic() + delay
        exc.close()
        raise OSError(f"HTTP 429: retry in {delay} s") from None


def update_lang(lang, read_guide=download_guide):
    cfg = SOURCES[lang]
    now = time.time()
    info = {
        "updated": int(now),
        "m3u_ok": False,
        "m3u_cached": False,
        "m3u_partial": False,
        "epg_ok": False,
        "epg_cached_channels": 0,
        "epg_sources": {},
        "channels": 0,
        "missing_count": 0,
        "episodes_found": 0,
        "bytes": 0,
        "error": None,
    }
    channels, previous_logos, m3u_texts, m3u_bytes, playlist_errors = refresh_iptv_playlist(cfg, info, lang == "cz")
    info["m3u_channels"] = len(channels)
    errors = [f"M3U: {error}" for error in playlist_errors]

    use_mapping = lang == "cz"
    # Prepare the guide before NOVA is enabled on the TV, without adding its streams to the LAN M3U.
    guide_stations = channels + load_nova_channels() if use_mapping else channels
    wanted = build_wanted(guide_stations, use_mapping=use_mapping)
    merged = {}
    epg_logos = {}
    total_eps = 0
    epg_failed = False

    for url in cfg["epg"]:
        try:
            raw = read_guide(lang, url)
            part_logos = {}
            part, eps = parse_xmltv(raw, wanted, now, skip_targets=set(merged), logos=part_logos)
            for target, logo in part_logos.items():
                epg_logos.setdefault(target, logo)
            added = 0
            for k, arr in part.items():
                if k not in merged and arr:
                    merged[k] = arr
                    added += 1
            total_eps += eps
            info["epg_sources"][url] = added
            print(f"[{lang}] +{added} channels ({eps} eps) from {url}")
        except Exception as e:
            epg_failed = True
            errors.append(f"{url}: {e}")
            print(f"[{lang}] EPG failed ({url}): {e}")

    if m3u_texts and epg_logos:
        enriched_logos = dict(previous_logos)
        for ch in channels:
            base = ch["base"]
            target = (MAPPING.get(base) if lang == "cz" else None) or base
            if ch["id"] and target in epg_logos:
                enriched_logos[ch["id"]] = epg_logos[target]
        enriched = merge_m3u(m3u_texts, cfg.get("skip"), enriched_logos)
        if enriched != m3u_bytes:
            try:
                atomic_write(cfg["m3u_out"], enriched)
            except OSError as exc:
                print(f"[{lang}] Could not save EPG logos: {exc}")

    fresh_enough = len(merged) >= 3
    if fresh_enough and epg_failed:
        info["epg_cached_channels"] = retain_missing_epg(merged, guide_stations, cfg, use_mapping, now)

    merged_norm = set()
    for k in merged.keys():
        merged_norm.add(norm_key(k))
        merged_norm.add(norm_key(strip_base(k)))

    missing = []
    for ch in channels:
        base = ch["base"]
        target = (MAPPING.get(base) if lang == "cz" else None) or base or ch["name"]
        ok = (
            target in merged
            or norm_key(target) in merged_norm
            or norm_key(strip_base(target)) in merged_norm
            or (base and norm_key(strip_base(base)) in merged_norm)
            or norm_key(ch["name"]) in merged_norm
            or norm_key(strip_suffix(ch["name"])) in merged_norm
        )
        if not ok:
            missing.append({"id": ch["id"], "name": ch["name"]})

    if fresh_enough:
        payload = json.dumps(merged, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        publish_guide_file(cfg["epg_out"], payload)
        publish_guide_file(cfg["missing_out"], json.dumps(missing, ensure_ascii=False, indent=2).encode("utf-8"))
        info["epg_ok"] = True
        info["channels"] = len(merged)
        info["missing_count"] = len(missing)
        info["episodes_found"] = total_eps
        info["bytes"] = len(payload)
        info["error"] = "; ".join(errors) if errors else None
        print(f"[{lang}] MERGED OK: {len(merged)} channels, {len(missing)} missing, {total_eps} episodes, {len(payload)} bytes")
    else:
        info["error"] = "; ".join(errors) or f"too few channels matched ({len(merged)})"

    status[lang] = info
    return info["epg_ok"] and info["m3u_ok"]


def refresh_guide_files():
    shared = set(SOURCES["cz"]["epg"]) & set(SOURCES["sk"]["epg"])
    downloads = {}
    remaining = 16 * 1024 * 1024

    def read_guide(lang, url):
        nonlocal remaining
        if url in downloads:
            raw, error = downloads.pop(url)
            if error is not None:
                raise OSError(error)
            print(f"[{lang}] Reusing EPG from this refresh: {url}")
            return raw
        try:
            raw = download_guide(lang, url)
        except Exception as exc:
            if lang == "cz" and url in shared:
                downloads[url] = (None, str(exc))
            raise
        if lang == "cz" and url in shared and len(raw) <= remaining:
            downloads[url] = (raw, None)
            remaining -= len(raw)
        return raw

    results = []
    for lang in ("cz", "sk"):
        try:
            results.append(update_lang(lang, read_guide))
        except Exception as exc:
            # A failed output file or malformed feed in one region must not skip the other.
            print(f"[{lang}] refresh failed: {exc}")
            status[lang] = {**status.get(lang, {}), "updated": int(time.time()),
                            "m3u_ok": False, "epg_ok": False, "error": str(exc)}
            results.append(False)
    return all(results)


def update_all():
    with refresh_lock:
        return refresh_guide_files()


def manual_refresh_worker():
    try:
        refresh_guide_files()
    except Exception as exc:
        print(f"[refresh] error: {exc}")
    finally:
        refresh_lock.release()


def start_manual_refresh():
    global last_manual_refresh
    if not refresh_lock.acquire(blocking=False):
        return False
    started = False
    try:
        now = time.monotonic()
        if now - last_manual_refresh < 30:
            return False
        previous = last_manual_refresh
        last_manual_refresh = now
        try:
            # The worker owns the lock from admission through final publication.
            threading.Thread(target=manual_refresh_worker, daemon=True).start()
        except RuntimeError:
            last_manual_refresh = previous
            return False
        started = True
        return True
    finally:
        if not started:
            refresh_lock.release()


def bg_loop():
    while True:
        try:
            ok = update_all()
            time.sleep(INTERVAL_SEC if ok else 300)
        except Exception as e:
            print(f"[loop] error: {e}")
            time.sleep(300)


# ==============================================================================
# TRAKT.TV PROXY, COMPACT LIST BUILDER & SERVER-SIDE TRANSLATION CACHE
# ==============================================================================


trakt_lock = threading.Lock()
trakt_session_lock = threading.RLock()
trakt_refresh_lock = threading.Lock()
trakt_session_revision = 0
trakt_session_epoch = 0
trakt_session_order = {}
trakt_trans_mem = None
trakt_trans_init_lock = threading.Lock()
trakt_trans_inflight = {}
trakt_trans_retry_after = {}
trakt_trans_outage_until = 0.0
trakt_trans_clock = time.monotonic
trakt_trans_slots = threading.BoundedSemaphore(4)
trakt_img_mem = None
trakt_img_init_lock = threading.Lock()
trakt_img_inflight = {}
trakt_img_retry_after = {}
trakt_img_outage_until = 0.0
trakt_img_clock = time.monotonic
trakt_img_slots = threading.BoundedSemaphore(4)
trakt_list_mem = {}
trakt_list_unavailable_until = {}
trakt_list_inflight = {}
trakt_list_wait_slots = threading.BoundedSemaphore(8)
trakt_list_revision = 0
GENRE_CS = {
    "action": "Akční", "adventure": "Dobrodružný", "animation": "Animovaný", "anime": "Anime",
    "comedy": "Komedie", "crime": "Krimi", "documentary": "Dokumentární", "drama": "Drama",
    "family": "Rodinný", "fantasy": "Fantasy", "history": "Historický", "horror": "Horor",
    "music": "Hudební", "musical": "Muzikál", "mystery": "Mysteriózní", "romance": "Romantický",
    "science-fiction": "Sci-Fi", "sci-fi": "Sci-Fi", "sport": "Sportovní", "sports": "Sportovní",
    "thriller": "Thriller", "war": "Válečný", "western": "Western", "biography": "Životopisný",
}


def get_trakt_session():
    with trakt_session_lock:
        return read_json_file("trakt_session.json", None)


def save_trakt_session(sess, preserve_epoch=False):
    global trakt_session_revision, trakt_session_epoch
    with trakt_session_lock:
        previous = get_trakt_session()
        if sess is None:
            p = os.path.join(DATA_DIR, "trakt_session.json")
            if os.path.exists(p):
                try:
                    os.remove(p)
                except Exception:
                    return False
        elif not write_json_file("trakt_session.json", sess):
            return False
        auth_fields = ("access_token", "refresh_token", "client_id", "client_secret", "redirect_uri")
        if not preserve_epoch and (not isinstance(previous, dict) or not isinstance(sess, dict) or
                                   any(previous.get(key) != sess.get(key) for key in auth_fields)):
            trakt_session_epoch += 1
            invalidate_trakt_lists()
        trakt_session_revision += 1
        return True


def sync_trakt_session(sess, sync_id, sequence):
    with trakt_session_lock:
        if sync_id or sequence:
            if not re.fullmatch(r"[a-z0-9-]{1,48}", sync_id or "") or not re.fullmatch(r"[1-9]\d{0,15}", sequence or ""):
                raise ValueError("Invalid session sequence")
            seq = int(sequence)
            if seq <= trakt_session_order.get(sync_id, 0):
                return False
        if not save_trakt_session(sess):
            raise OSError("Cannot save Trakt session")
        if sync_id:
            trakt_session_order.pop(sync_id, None)
            trakt_session_order[sync_id] = seq
            if len(trakt_session_order) > 32:
                del trakt_session_order[next(iter(trakt_session_order))]
        return True


def get_trakt_trans_cache():
    global trakt_trans_mem
    if trakt_trans_mem is None:
        with trakt_trans_init_lock:
            if trakt_trans_mem is None:
                trakt_trans_mem = read_json_file("trakt_trans.json", {})
    return trakt_trans_mem


def get_trakt_img_cache():
    global trakt_img_mem
    if trakt_img_mem is None:
        with trakt_img_init_lock:
            if trakt_img_mem is None:
                trakt_img_mem = read_json_file("trakt_images.json", {})
    return trakt_img_mem


def trakt_http(kind, path, method="GET", body=None, token="", client_id="", timeout=15):
    base = "https://auth.trakt.tv" if kind == "auth" else "https://api.trakt.tv"
    url = base + path
    cid = client_id or (get_trakt_session() or {}).get("client_id") or TRAKT_CLIENT_ID
    hdrs = {
        "User-Agent": "TizenER/1.0",
        "Accept": "application/json",
        "Content-Type": "application/json",
        "trakt-api-version": "2",
        "trakt-api-key": cid,
    }
    if token:
        hdrs["Authorization"] = f"Bearer {token}"
    raw_body = json.dumps(body).encode("utf-8") if isinstance(body, (dict, list)) else body
    req = urllib.request.Request(url, data=raw_body, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as he:
        return he.code, he.read()


def refresh_trakt_session_if_needed():
    with trakt_session_lock:
        sess = get_trakt_session()
        epoch = trakt_session_epoch
    if not sess or not sess.get("access_token"):
        return None
    now = int(time.time())
    exp = int(sess.get("created_at") or 0) + int(sess.get("expires_in") or 86400)
    if now < exp - 600:
        return sess
    with trakt_refresh_lock:
        with trakt_session_lock:
            sess2 = get_trakt_session()
            revision = trakt_session_revision
            if not sess2 or epoch != trakt_session_epoch:
                return None
        exp2 = int(sess2.get("created_at") or 0) + int(sess2.get("expires_in") or 86400)
        if now < exp2 - 600:
            return sess2
        rt = sess2.get("refresh_token")
        prior_access = sess2.get("access_token")
        cid = sess2.get("client_id") or TRAKT_CLIENT_ID
        csec = sess2.get("client_secret") or TRAKT_CLIENT_SECRET
        if not rt or not cid:
            return sess2
        for redir in [sess2.get("redirect_uri") or "http://localhost", "urn:ietf:wg:oauth:2.0:oob", "http://localhost"]:
            payload = {
                "refresh_token": rt,
                "client_id": cid,
                "redirect_uri": redir,
                "grant_type": "refresh_token",
            }
            if csec:
                payload["client_secret"] = csec
            st, raw = trakt_http("auth", "/oauth/token", "POST", payload, client_id=cid)
            if st == 200:
                try:
                    d = json.loads(raw.decode("utf-8"))
                    sess2["access_token"] = d.get("access_token", sess2["access_token"])
                    sess2["refresh_token"] = d.get("refresh_token") or rt
                    sess2["expires_in"] = d.get("expires_in") or 86400
                    sess2["created_at"] = d.get("created_at") or now
                    sess2["redirect_uri"] = redir
                    with trakt_session_lock:
                        if epoch != trakt_session_epoch:
                            return None
                        if revision != trakt_session_revision:
                            current = get_trakt_session()
                            if not current or (current.get("access_token"), current.get("refresh_token")) != (prior_access, rt):
                                return current
                        return sess2 if save_trakt_session(sess2, preserve_epoch=True) else None
                except Exception:
                    pass
            elif st in (401, 403):
                break
        with trakt_session_lock:
            return get_trakt_session() if epoch == trakt_session_epoch else None


def trakt_api_json(path, method="GET", body=None, auth=False, client_id="", timeout=12, session_epoch=None):
    tok = ""
    if auth:
        with trakt_session_lock:
            epoch = trakt_session_epoch
            if session_epoch is not None and session_epoch != epoch:
                return 401, {"error": "Přihlášení Trakt.tv se změnilo"}
        sess = refresh_trakt_session_if_needed()
        with trakt_session_lock:
            changed = epoch != trakt_session_epoch
        if changed or not sess or not sess.get("access_token"):
            return 401, {"error": "Trakt.tv není přihlášen"}
        tok = sess["access_token"]
        client_id = client_id or sess.get("client_id") or TRAKT_CLIENT_ID
    try:
        st, raw = trakt_http("api", path, method, body, token=tok, client_id=client_id, timeout=timeout)
        if auth:
            with trakt_session_lock:
                if epoch != trakt_session_epoch:
                    return 401, {"error": "Přihlášení Trakt.tv se změnilo"}
        if st == 401 and auth:
            sess = refresh_trakt_session_if_needed()
            with trakt_session_lock:
                changed = epoch != trakt_session_epoch
            if not changed and sess and sess.get("access_token"):
                st, raw = trakt_http("api", path, method, body, token=sess["access_token"], client_id=client_id, timeout=timeout)
                with trakt_session_lock:
                    if epoch != trakt_session_epoch:
                        return 401, {"error": "Přihlášení Trakt.tv se změnilo"}
        data = json.loads(raw.decode("utf-8")) if raw else None
        return st, data
    except Exception:
        return 0, None


def clean_ids(ids):
    if not isinstance(ids, dict):
        return {}
    return {k: ids[k] for k in ("trakt", "slug", "imdb", "tmdb", "tvdb") if ids.get(k)}


def map_genres_cs(genres):
    out = []
    for g in (genres or [])[:3]:
        gl = str(g).lower()
        out.append(GENRE_CS.get(gl, gl.capitalize()))
    return ", ".join(out)


def shorten(text, limit=200):
    s = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(s) > limit:
        s = s[: limit - 3].rsplit(" ", 1)[0] + "…"
    return s


def extract_img_url(media, key):
    imgs = (media or {}).get("images") or {}
    val = imgs.get(key)
    raw = ""
    if isinstance(val, list) and val:
        raw = str(val[0] or "")
    elif isinstance(val, dict):
        raw = str(val.get("medium") or val.get("thumb") or val.get("full") or "")
    elif isinstance(val, str):
        raw = val
    raw = raw.strip()
    if not raw:
        return ""
    return raw if raw.startswith(("http://", "https://")) else ("https://" + raw.lstrip("/"))


def usable_cs_translation(value):
    return (isinstance(value, dict) and
            any(isinstance(value.get(field), str) and value[field].strip() for field in ('title', 'overview')))


def cs_translation_due(key):
    with trakt_lock:
        if usable_cs_translation(get_trakt_trans_cache().get(key)):
            return False
        if key in trakt_trans_inflight:
            return True
        now = trakt_trans_clock()
        return now >= trakt_trans_outage_until and now >= trakt_trans_retry_after.get(key, 0)


def defer_cs_translation(key, until):
    # Called with trakt_lock held; bound negative and transient retry state.
    trakt_trans_retry_after.pop(key, None)
    trakt_trans_retry_after[key] = until
    if len(trakt_trans_retry_after) > 512:
        del trakt_trans_retry_after[next(iter(trakt_trans_retry_after))]


def lookup_cs_translation(mtype, ids):
    global trakt_trans_outage_until
    tid = ids.get("trakt") or ids.get("slug")
    if not tid:
        return None
    key = f"/trakt/{mtype}/{tid}"
    with trakt_lock:
        cache = get_trakt_trans_cache()
        cached = cache.get(key)
        if usable_cs_translation(cached):
            return cached
        pending = trakt_trans_inflight.get(key)
        leader = pending is None
        if leader:
            now = trakt_trans_clock()
            if now < trakt_trans_outage_until or now < trakt_trans_retry_after.get(key, 0):
                return {}
            if not trakt_trans_slots.acquire(blocking=False):
                defer_cs_translation(key, now + 5)
                return {}
            pending = trakt_trans_inflight[key] = Future()
    if not leader:
        try:
            return pending.result(timeout=9)
        except TimeoutError:
            return {}
    ep = f"/{'shows' if mtype == 'show' else 'movies'}/{urllib.parse.quote(str(ids.get('slug') or tid))}/translations/cs"
    res = {}
    try:
        try:
            st, data = trakt_api_json(ep, auth=False, timeout=8)
        except Exception:
            st, data = 0, None
        valid = st == 200 and isinstance(data, list)
        if valid and data:
            t = data[0]
            valid = (isinstance(t, dict) and
                     all(t.get(field) is None or isinstance(t.get(field), str) for field in ('title', 'overview')))
            if valid:
                res = {'title': (t.get('title') or '').strip(), 'overview': shorten(t.get('overview') or '', 200)}
        with trakt_lock:
            cache = get_trakt_trans_cache()
            cached = cache.get(key)
            now = trakt_trans_clock()
            if usable_cs_translation(cached):
                res = cached
            elif valid and usable_cs_translation(res):
                cache[key] = res
                trakt_trans_retry_after.pop(key, None)
                if len(cache) > 500:
                    for k in list(cache.keys())[:150]:
                        del cache[k]
                write_json_file('trakt_trans.json', cache)
            elif valid:
                res = {}
                defer_cs_translation(key, now + 3600)
            else:
                res = {}
                defer_cs_translation(key, now + 30)
                if st == 0 or st == 429 or (isinstance(st, int) and st >= 500):
                    trakt_trans_outage_until = max(trakt_trans_outage_until, now + 30)
    except Exception:
        res = {}
        with trakt_lock:
            defer_cs_translation(key, trakt_trans_clock() + 30)
    finally:
        with trakt_lock:
            if trakt_trans_inflight.get(key) is pending:
                del trakt_trans_inflight[key]
        trakt_trans_slots.release()
        pending.set_result(res)
    return res


def usable_trakt_images(value):
    return (isinstance(value, dict) and
            any(isinstance(value.get(field), str) and value[field].strip() for field in ('poster', 'fanart')))


def valid_trakt_image_payload(data):
    if not isinstance(data, dict):
        return False
    images = data.get('images')
    if images is None:
        return True
    if not isinstance(images, dict):
        return False
    for field in ('poster', 'fanart'):
        value = images.get(field)
        if isinstance(value, list):
            if any(item is not None and not isinstance(item, str) for item in value):
                return False
        elif isinstance(value, dict):
            if any(value.get(key) is not None and not isinstance(value.get(key), str)
                   for key in ('medium', 'thumb', 'full')):
                return False
        elif value is not None and not isinstance(value, str):
            return False
    return True


def defer_trakt_images(key, until):
    # Called with trakt_lock held; bound negative and transient retry state.
    trakt_img_retry_after.pop(key, None)
    trakt_img_retry_after[key] = until
    if len(trakt_img_retry_after) > 512:
        del trakt_img_retry_after[next(iter(trakt_img_retry_after))]


def lookup_trakt_images(mtype, ids, fetch_missing=True):
    global trakt_img_outage_until
    tid = ids.get("trakt") or ids.get("slug")
    if not tid:
        return {}
    key = f"/trakt/{mtype}/{tid}"
    with trakt_lock:
        cache = get_trakt_img_cache()
        cached = cache.get(key)
        if usable_trakt_images(cached):
            return cached
        if not fetch_missing:
            return {}
        pending = trakt_img_inflight.get(key)
        leader = pending is None
        if leader:
            now = trakt_img_clock()
            if now < trakt_img_outage_until or now < trakt_img_retry_after.get(key, 0):
                return {}
            if not trakt_img_slots.acquire(blocking=False):
                defer_trakt_images(key, now + 5)
                return {}
            pending = trakt_img_inflight[key] = Future()
    if not leader:
        try:
            return pending.result(timeout=9)
        except TimeoutError:
            return {}
    ep = f"/{'shows' if mtype == 'show' else 'movies'}/{urllib.parse.quote(str(ids.get('slug') or tid))}?extended=images"
    res = {}
    try:
        try:
            st, data = trakt_api_json(ep, auth=False, timeout=8)
        except Exception:
            st, data = 0, None
        valid = st == 200 and valid_trakt_image_payload(data)
        if valid:
            poster = extract_img_url(data, 'poster')
            fanart = extract_img_url(data, 'fanart')
            if poster or fanart:
                res = {'poster': poster, 'fanart': fanart or poster}
        with trakt_lock:
            cache = get_trakt_img_cache()
            cached = cache.get(key)
            now = trakt_img_clock()
            if usable_trakt_images(cached):
                res = cached
            elif valid and usable_trakt_images(res):
                cache[key] = res
                trakt_img_retry_after.pop(key, None)
                if len(cache) > 600:
                    for k in list(cache.keys())[:150]:
                        del cache[k]
                write_json_file('trakt_images.json', cache)
            elif valid:
                res = {}
                defer_trakt_images(key, now + 3600)
            else:
                res = {}
                defer_trakt_images(key, now + 30)
                if st == 0 or st == 429 or (isinstance(st, int) and st >= 500):
                    trakt_img_outage_until = max(trakt_img_outage_until, now + 30)
    except Exception:
        res = {}
        with trakt_lock:
            defer_trakt_images(key, trakt_img_clock() + 30)
    finally:
        with trakt_lock:
            if trakt_img_inflight.get(key) is pending:
                del trakt_img_inflight[key]
        trakt_img_slots.release()
        pending.set_result(res)
    return res


def normalize_trakt_item(mtype, media, extra=None):
    extra = extra or {}
    ids = clean_ids(media.get("ids"))
    tid = ids.get("trakt") or ids.get("slug") or urllib.parse.quote(media.get("title") or "x")
    key = f"/trakt/{mtype}/{tid}"
    tr = get_trakt_trans_cache().get(key) or {}
    im_cached = get_trakt_img_cache().get(key) or {}
    cs_title = extra.get("csTitle") or tr.get("title") or ""
    overview = tr.get("overview") or shorten(media.get("overview") or "", 200)
    rating = media.get("rating")
    poster = extract_img_url(media, "poster") or im_cached.get("poster") or ""
    fanart = extract_img_url(media, "fanart") or im_cached.get("fanart") or poster
    if not poster:
        cp_url = csfd_poster_for_title(cs_title, media.get("title") or "", media.get("year") or "")
        if cp_url:
            poster = cp_url
            fanart = fanart or cp_url
    elif not im_cached:
        with trakt_lock:
            ic = get_trakt_img_cache()
            ic[key] = {"poster": poster, "fanart": fanart}
    return {
        "u": key,
        "n": cs_title or media.get("title") or "Neznámý titul",
        "origTitle": media.get("title") or "",
        "csTitle": cs_title,
        "alt": media.get("title") or "",
        "y": str(media.get("year") or ""),
        "r": f"{round(rating * 10)}%" if rating else "",
        "g": map_genres_cs(media.get("genres")),
        "i": "",
        "poster": poster,
        "fanart": fanart,
        "c": overview,
        "overview": overview,
        "series": mtype == "show",
        "traktType": mtype,
        "airedEpisodes": media.get("aired_episodes") or 0,
        "traktIds": ids,
        "season": int(extra.get("season") or 0),
        "seasonKnown": extra.get("season") is not None and extra.get("season") != "",
        "episode": int(extra.get("episode") or 0),
        "epTitle": extra.get("epTitle") or "",
        "progress": int(extra.get("progress") or 0),
        "playbackId": int(extra.get("playbackId") or 0),
        "isNextEp": bool(extra.get("isNextEp")),
        "listedAt": extra.get("listedAt") or "",
    }


def enrich_cs_titles(items, max_fetch=10):
    cache = get_trakt_trans_cache()
    fetched = 0
    for it in items:
        if not usable_cs_translation(cache.get(it["u"])) and fetched < max_fetch and cs_translation_due(it["u"]):
            tr = lookup_cs_translation(it["traktType"], it["traktIds"])
            fetched += 1
        else:
            tr = cache.get(it["u"]) if usable_cs_translation(cache.get(it["u"])) else None
        if tr:
            if tr.get("title"):
                it["csTitle"] = tr["title"]
                it["n"] = tr["title"]
            if tr.get("overview"):
                it["overview"] = tr["overview"]
                it["c"] = tr["overview"]
        if not it.get("poster"):
            cp_url = csfd_poster_for_title(it.get("csTitle") or it.get("n"), it.get("origTitle") or "", it.get("y") or "")
            if cp_url:
                it["poster"] = cp_url
                it["fanart"] = it.get("fanart") or cp_url
    return items


def enrich_trakt_images_bg(items, max_fetch=25):
    missing = [it for it in items if not it.get("poster") and (it.get("traktIds") or {}).get("trakt")]
    if not missing:
        return
    def _worker():
        for it in missing[:max_fetch]:
            im = lookup_trakt_images(it["traktType"], it["traktIds"], fetch_missing=True)
            if im and im.get("poster"):
                it["poster"] = im["poster"]
                it["fanart"] = im.get("fanart") or im["poster"]
    threading.Thread(target=_worker, daemon=True).start()


def invalidate_trakt_lists():
    global trakt_list_revision
    with trakt_session_lock:
        trakt_list_revision += 1
        trakt_list_mem.clear()
        trakt_list_unavailable_until.clear()


def build_trakt_list(tab, force=False):
    now = time.time()
    ttl = 90 if tab == 5 else (180 if tab in (6, 7) else 300)
    with trakt_session_lock:
        epoch = trakt_session_epoch
        cache_revision = trakt_list_revision
        cached = trakt_list_mem.get(tab)
        if not force and cached and (now - cached["at"] < ttl or
                                     (now - cached["at"] < 3600 and now < cached.get("retry_at", 0))):
            return 200, cached["items"]

        if not force and now < trakt_list_unavailable_until.get(tab, 0):
            return 503, {"error": "Seznam Trakt.tv není dostupný"}

        key = (tab, epoch, cache_revision)
        pending = trakt_list_inflight.get(key)
        leader = pending is None
        if leader:
            pending = trakt_list_inflight[key] = Future()
    if not leader:
        if pending.done():
            result = pending.result()
        elif not trakt_list_wait_slots.acquire(blocking=False):
            if pending.done():
                result = pending.result()
            else:
                with trakt_session_lock:
                    if epoch != trakt_session_epoch:
                        return 401, {"error": "Přihlášení Trakt.tv se změnilo"}
                    current = trakt_list_mem.get(tab)
                    if (not force and cache_revision == trakt_list_revision and current and
                            time.time() - current["at"] < 3600):
                        return 200, current["items"]
                return 503, {"error": "Seznam Trakt.tv se právě načítá", "reason": "busy"}
        else:
            try:
                result = pending.result()
            finally:
                trakt_list_wait_slots.release()
        with trakt_session_lock:
            if epoch != trakt_session_epoch:
                return 401, {"error": "Přihlášení Trakt.tv se změnilo"}
        return result
    try:
        result = refresh_trakt_list(tab, now, epoch, cache_revision)
    except Exception as exc:
        pending.set_exception(exc)
        raise
    else:
        pending.set_result(result)
        return result
    finally:
        with trakt_session_lock:
            trakt_list_inflight.pop(key, None)


def refresh_trakt_list(tab, now, epoch, cache_revision):
    incomplete = False

    def list_api(path, **kwargs):
        nonlocal incomplete
        status, data = trakt_api_json(path, session_epoch=epoch, **kwargs)
        endpoint = path.partition("?")[0]
        if status != 200:
            incomplete = True
            return status, None
        if endpoint.endswith("/progress/watched"):
            if not isinstance(data, dict) or (data.get("next_episode") is not None and
                                             not isinstance(data["next_episode"], dict)):
                incomplete = True
                return status, None
        elif not isinstance(data, list):
            incomplete = True
            return status, None
        else:
            fields = ()
            if endpoint.endswith("/episodes"):
                fields = ("show", "episode")
            elif not endpoint.startswith("/recommendations/"):
                fields = ("movie",) if endpoint.endswith("/movies") or endpoint.startswith("/movies/") else ("show",)
            valid = [row for row in data if isinstance(row, dict) and
                     all(isinstance(row.get(field), dict) and row[field] for field in fields)]
            if len(valid) != len(data):
                incomplete = True
            data = valid
        return status, data

    def publish(items):
        with trakt_session_lock:
            if epoch != trakt_session_epoch:
                return 401, {"error": "Přihlášení Trakt.tv se změnilo"}
            current = trakt_list_mem.get(tab)
            if incomplete:
                if cache_revision == trakt_list_revision and current and time.time() - current["at"] < 3600:
                    current["retry_at"] = time.time() + 30
                    return 200, current["items"]
                if not items:
                    if cache_revision == trakt_list_revision and tab in (5, 6, 7, 8):
                        trakt_list_unavailable_until[tab] = time.time() + 30
                    return 503, {"error": "Seznam Trakt.tv není dostupný"}
                return 200, items
            if cache_revision == trakt_list_revision and (not current or current["at"] <= now):
                trakt_list_unavailable_until.pop(tab, None)
                trakt_list_mem[tab] = {"at": now, "items": items}
            return 200, items

    if tab == 5:
        st_m, pm = list_api("/sync/playback/movies?limit=25&extended=full,images", auth=True, timeout=10)
        if st_m == 401:
            return 401, {"error": "Přihlas se k Trakt.tv"}
        st_e, pe = list_api("/sync/playback/episodes?limit=25&extended=full,images", auth=True, timeout=10)
        st_w, ws = list_api("/sync/watched/shows?extended=noseasons", auth=True, timeout=10)
        out = []
        seen_show = set()
        for row in (pm if isinstance(pm, list) else []):
            if isinstance(row, dict) and row.get("movie"):
                out.append(normalize_trakt_item("movie", row["movie"], {
                    "progress": round(row.get("progress") or 0),
                    "playbackId": row.get("id") or 0,
                    "listedAt": row.get("paused_at") or "",
                }))
        for row in (pe if isinstance(pe, list) else []):
            if isinstance(row, dict) and row.get("show") and row.get("episode"):
                sid = (row["show"].get("ids") or {}).get("trakt")
                if sid:
                    seen_show.add(sid)
                out.append(normalize_trakt_item("show", row["show"], {
                    "season": row["episode"].get("season"),
                    "episode": row["episode"].get("number"),
                    "epTitle": row["episode"].get("title") or "",
                    "progress": round(row.get("progress") or 0),
                    "playbackId": row.get("id") or 0,
                    "listedAt": row.get("paused_at") or "",
                }))
        ws_list = [x for x in (ws if isinstance(ws, list) else []) if isinstance(x, dict)]
        ws_sorted = sorted(ws_list, key=lambda x: str(x.get("last_watched_at") or ""), reverse=True)
        added_next = attempts = 0
        for row in ws_sorted:
            if added_next >= 3 or attempts >= 6:
                break
            sh = row.get("show") or {}
            sid = (sh.get("ids") or {}).get("trakt")
            if not sid or sid in seen_show:
                continue
            seen_show.add(sid)
            attempts += 1
            st_p, prog = list_api(f"/shows/{sid}/progress/watched?hidden=false&specials=false&count_specials=false", auth=True, timeout=8)
            if st_p in (0, 401, 403, 429) or st_p >= 500:
                break
            if st_p == 200 and isinstance(prog, dict) and prog.get("next_episode") and (prog.get("completed", 0) < prog.get("aired", 0)):
                ne = prog["next_episode"]
                out.append(normalize_trakt_item("show", sh, {
                    "season": ne.get("season"),
                    "episode": ne.get("number"),
                    "epTitle": ne.get("title") or "",
                    "isNextEp": True,
                    "listedAt": row.get("last_watched_at") or "",
                }))
                added_next += 1
        out.sort(key=lambda x: str(x.get("listedAt") or ""), reverse=True)
        out = enrich_cs_titles(out[:40], max_fetch=8)
        enrich_trakt_images_bg(out, max_fetch=15)
        return publish(out)

    if tab in (6, 7):
        kind = "favorites" if tab == 6 else "watchlist"
        st_m, mv = list_api(f"/sync/{kind}/movies?page=1&limit=45&extended=full,images", auth=True, timeout=10)
        if st_m == 401:
            return 401, {"error": "Přihlas se k Trakt.tv"}
        st_s, sh = list_api(f"/sync/{kind}/shows?page=1&limit=45&extended=full,images", auth=True, timeout=10)
        out = []
        for row in (mv if isinstance(mv, list) else []):
            if isinstance(row, dict) and row.get("movie"):
                out.append(normalize_trakt_item("movie", row["movie"], {"listedAt": row.get("listed_at") or ""}))
        for row in (sh if isinstance(sh, list) else []):
            if isinstance(row, dict) and row.get("show"):
                out.append(normalize_trakt_item("show", row["show"], {"listedAt": row.get("listed_at") or ""}))
        out.sort(key=lambda x: str(x.get("listedAt") or ""), reverse=True)
        out = enrich_cs_titles(out[:80], max_fetch=12)
        enrich_trakt_images_bg(out, max_fetch=25)
        return publish(out)

    pg = random.randint(1, 5)
    buckets = []
    if get_trakt_session():
        _, rm = list_api("/recommendations/movies?limit=20&ignore_collected=false&extended=full,images", auth=True, timeout=10)
        _, rs = list_api("/recommendations/shows?limit=20&ignore_collected=false&extended=full,images", auth=True, timeout=10)
        for m in (rm if isinstance(rm, list) else []):
            if isinstance(m, dict) and m.get("ids"):
                buckets.append(normalize_trakt_item("movie", m))
        for s in (rs if isinstance(rs, list) else []):
            if isinstance(s, dict) and s.get("ids"):
                buckets.append(normalize_trakt_item("show", s))
    _, tm = list_api(f"/movies/trending?page={pg}&limit=16&extended=full,images", auth=False, timeout=10)
    _, ts = list_api(f"/shows/trending?page={pg}&limit=16&extended=full,images", auth=False, timeout=10)
    for row in (tm if isinstance(tm, list) else []):
        if isinstance(row, dict) and row.get("movie"):
            buckets.append(normalize_trakt_item("movie", row["movie"]))
    for row in (ts if isinstance(ts, list) else []):
        if isinstance(row, dict) and row.get("show"):
            buckets.append(normalize_trakt_item("show", row["show"]))
    random.shuffle(buckets)
    seen, out = set(), []
    for it in buckets:
        if it["u"] not in seen:
            seen.add(it["u"])
            out.append(it)
    out = enrich_cs_titles(out[:50], max_fetch=12)
    enrich_trakt_images_bg(out, max_fetch=25)
    return publish(out)


# ==============================================================================
# CSFD CACHE & KODI IMAGE PROXY (ARTWORK FOR YATSE)
# ==============================================================================

csfd_mem = None
csfd_title_idx = None


def get_csfd_cache():
    global csfd_mem
    if csfd_mem is None:
        csfd_mem = read_json_file("csfd_cache.json", {"charts": [[], [], [], []], "favs": []})
    return csfd_mem


def rebuild_csfd_title_idx():
    global csfd_title_idx
    idx = {}
    csfd = get_csfd_cache()
    for arr in [csfd.get("favs") or []] + list(csfd.get("charts") or []):
        for it in (arr or []):
            p = csfd_poster_url(it)
            if not p:
                continue
            yr = str(it.get("y") or "")
            for field in (it.get("n"), it.get("alt"), it.get("origTitle")):
                nk = norm_key(field)
                if nk:
                    idx.setdefault((nk, yr), p)
                    idx.setdefault((nk, ""), p)
    csfd_title_idx = idx
    return idx


def csfd_poster_for_title(title, orig_title="", year=""):
    idx = csfd_title_idx if csfd_title_idx is not None else rebuild_csfd_title_idx()
    yr = str(year or "")
    for t in (title, orig_title):
        nk = norm_key(t)
        if not nk:
            continue
        if (nk, yr) in idx:
            return idx[(nk, yr)]
        if (nk, "") in idx:
            return idx[(nk, "")]
    return ""


def csfd_poster_url(it):
    i = (it or {}).get("i") or ""
    if not i:
        return ""
    return i if i.startswith(("http://", "https://")) else ("https://image.pmgstatic.com" + i)


def normalize_image_url(url):
    u = str(url or "").strip()
    if not u:
        return ""
    m = re.match(r"^https?://upload\.wikimedia\.org/wikipedia/commons/([0-9a-f]/[0-9a-f]{2})/([^/?#]+\.svg)(?:\?.*)?$", u, re.I)
    if m:
        return f"https://upload.wikimedia.org/wikipedia/commons/thumb/{m.group(1)}/{m.group(2)}/320px-{m.group(2)}.png"
    return u


def kodi_image_uri(url):
    u = normalize_image_url(url)
    if not u:
        return ""
    if u.startswith("image://"):
        return u
    return "image://" + urllib.parse.quote(u, safe="") + "/"


def kodi_playback_art(item, title, page):
    poster_url = item.get("poster")
    if not poster_url and page == "play":
        poster_url = csfd_poster_for_title(item.get("showtitle") or title, year=item.get("year"))
    poster = kodi_image_uri(poster_url)
    thumb = kodi_image_uri(item.get("thumb"))
    fanart = kodi_image_uri(item.get("fanart")) or poster or thumb
    return {key: url for key, url in {"poster": poster, "thumb": thumb or poster or fanart, "fanart": fanart}.items() if url}


def decode_kodi_image_path(path):
    raw = str(path or "")
    for prefix in ("/image/", "/images/", "image/", "images/"):
        if raw.startswith(prefix):
            raw = raw[len(prefix):]
            break
    for _ in range(4):
        if raw.startswith("image://"):
            raw = raw[len("image://"):].removesuffix("/")
        elif raw.startswith(("http://", "https://")):
            break
        else:
            decoded = urllib.parse.unquote(raw)
            if decoded == raw:
                break
            raw = decoded
    return normalize_image_url(raw)


CHANNEL_ART = re.compile(r"tizen://channel-art/([1-9][0-9]{0,9})(?:-([0-9a-f]{8}))?[.]png")


def channel_logo_url(channel, station=b""):
    logo = str(channel.get("logo") or "").strip()
    if logo.startswith("//"):
        logo = "https:" + logo
    if station and re.split(r"[?#]", logo, maxsplit=1)[0].lower().endswith((".svg", ".svgz")):
        return ""
    return normalize_image_url(logo) if logo.startswith(("http://", "https://")) else ""


def channel_logo_revision(logo, station_revision):
    return f"{zlib.crc32(logo.encode('utf-8'), station_revision):08x}" if logo or station_revision else None


def kodi_channel_art(channel):
    station, station_revision = channel_station_art(channel)
    logo = channel_logo_url(channel, station)
    revision = channel_logo_revision(logo, station_revision) or channel_fallback_revision(channel)
    return kodi_image_uri(f"tizen://channel-art/{pvr_channel_id(channel)}-{revision}.png")


@lru_cache(maxsize=128)
def channel_badge_png(number):
    # Three pixel wide digits, enlarged for a legible fallback thumbnail.
    glyphs = ("111101101101111", "010110010010111", "111001111100111", "111001111001111",
              "101101111001001", "111100111001111", "111100111101111", "111001001001001",
              "111101111101111", "111101111001111")
    width, height, scale = 112, 64, 5
    left = (width - (len(number) * 4 - 1) * scale) // 2
    top = (height - 5 * scale) // 2
    background = bytes.fromhex("162535")
    foreground = bytes.fromhex("f6fafc")
    pixels = [bytearray(background * width) for _ in range(height - 4)]
    for i, digit in enumerate(number):
        glyph = glyphs[int(digit)]
        for y in range(5):
            for x in range(3):
                if glyph[y * 3 + x] == "1":
                    col = (left + (i * 4 + x) * scale) * 3
                    for row in range(top + y * scale, top + (y + 1) * scale):
                        pixels[row][col:col + scale * 3] = foreground * scale
    pixels.extend([bytes.fromhex("50e6bf") * width] * 4)

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"".join(b"\0" + row for row in pixels))) + chunk(b"IEND", b""))


image_fetch_lock = threading.Lock()
image_fetch_inflight = {}
image_fetch_retry_until = {}
image_download_slots = threading.BoundedSemaphore(4)
image_wait_slots = threading.BoundedSemaphore(8)
IMAGE_FRESH_AGE = 7 * 86400
IMAGE_STALE_AGE = 30 * 86400
IMAGE_RETRY_AGE = 300
IMAGE_RETRY_DELAY = 30
IMAGE_RETRY_LIMIT = 512
IMAGE_MAX_BYTES = 16 * 1024 * 1024


class ImageBusy(Exception):
    pass


def fetch_cached_image(url, *, timeout=10):
    if not url or not url.startswith(("http://", "https://")):
        return None, "", 0
    cache_dir = os.path.join(DATA_DIR, "img_cache")
    key = (cache_dir, url)
    with image_fetch_lock:
        pending = image_fetch_inflight.get(key)
        leader = pending is None
        if leader:
            pending = image_fetch_inflight[key] = Future()
    if not leader:
        if pending.done():
            return pending.result()
        if not image_wait_slots.acquire(blocking=False):
            if pending.done():
                return pending.result()
            cached = read_cached_image(*image_cache_paths(cache_dir, url))
            if cached[0]:
                return cached
            raise ImageBusy()
        try:
            return pending.result(timeout=timeout)
        except TimeoutError:
            cached = read_cached_image(*image_cache_paths(cache_dir, url))
            if cached[0]:
                return cached
            raise ImageBusy()
        finally:
            image_wait_slots.release()
    try:
        result = read_or_download_image(url, cache_dir, timeout)
    except Exception as exc:
        pending.set_exception(exc)
        raise
    else:
        pending.set_result(result)
        return result
    finally:
        with image_fetch_lock:
            image_fetch_inflight.pop(key, None)


def defer_image_retry(key):
    with image_fetch_lock:
        image_fetch_retry_until.pop(key, None)
        image_fetch_retry_until[key] = time.monotonic() + IMAGE_RETRY_DELAY
        if len(image_fetch_retry_until) > IMAGE_RETRY_LIMIT:
            del image_fetch_retry_until[next(iter(image_fetch_retry_until))]


def image_cache_paths(cache_dir, url):
    h = hashlib.sha1(url.encode("utf-8")).hexdigest()
    return os.path.join(cache_dir, h + ".bin"), os.path.join(cache_dir, h + ".meta")


def read_cached_image(data_path, meta_path):
    try:
        age = time.time() - os.path.getmtime(data_path)
        if age < IMAGE_STALE_AGE:
            with open(data_path, "rb") as f:
                data = f.read(IMAGE_MAX_BYTES + 1)
            with open(meta_path, "r", encoding="utf-8") as f:
                ctype = f.read().strip() or "image/jpeg"
            if 0 < len(data) <= IMAGE_MAX_BYTES and ctype.lower().startswith("image/") and "svg" not in ctype.lower():
                if age < IMAGE_FRESH_AGE:
                    return data, ctype, 86400
                return data, ctype, IMAGE_RETRY_AGE
    except (OSError, UnicodeError):
        pass
    return None, "", 0


def read_or_download_image(url, cache_dir, timeout):
    data_path, meta_path = image_cache_paths(cache_dir, url)
    stale = read_cached_image(data_path, meta_path)
    if stale[2] == 86400:
        return stale
    key = (cache_dir, url)
    with image_fetch_lock:
        if image_fetch_retry_until.get(key, 0) > time.monotonic():
            return stale
        image_fetch_retry_until.pop(key, None)
    hdrs = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}
    if "pmgstatic.com" in url:
        hdrs["Referer"] = "https://www.csfd.cz/"
    try:
        req = urllib.request.Request(url, headers=hdrs)
        if not image_download_slots.acquire(blocking=False):
            if stale[0]:
                return stale
            raise ImageBusy()
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = resp.read(IMAGE_MAX_BYTES + 1)
                ctype = resp.headers.get("Content-Type") or ""
        finally:
            image_download_slots.release()
        ctype = ctype.partition(";")[0].strip().lower()
        if not data or len(data) > IMAGE_MAX_BYTES:
            defer_image_retry(key)
            return stale
        if not ctype or ctype == "application/octet-stream":
            if data[:8] == b"\x89PNG\r\n\x1a\n":
                ctype = "image/png"
            elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
                ctype = "image/webp"
            elif data.startswith(b"\xff\xd8\xff"):
                ctype = "image/jpeg"
        if not ctype.startswith("image/") or "svg" in ctype:
            defer_image_retry(key)
            return stale
        try:
            os.makedirs(cache_dir, exist_ok=True)
            with open(data_path, "wb") as f:
                f.write(data)
            with open(meta_path, "w", encoding="utf-8") as f:
                f.write(ctype)
        except OSError:
            # The downloaded artwork can still be served when disk caching is unavailable.
            pass
        return data, ctype, 86400
    except ImageBusy:
        raise
    except Exception:
        defer_image_retry(key)
        return stale


# ==============================================================================
# TV REMOTE BRIDGE + SHARE RESOLVER + KODI JSON-RPC & UDP EVENTSERVER FOR YATSE
# ==============================================================================

tv_cond = threading.Condition()
tv_cmd_seq = 0
playback_intent = 0
tv_local_intent = ""
tv_local_order = {}
tv_cmds = []
tv_epoch = str(time.time_ns())
tv_process_started = time.monotonic()
tv_state_order = {}
tv_poll_start = {}
tv_state_seen = None
tv_last_state_gap = None
tv_last_report_session = ""
tv_report_trace = deque(maxlen=24)
TV_STATE_TTL = 20.0
TV_COMMAND_TTL = 15.0
TV_STATE_SESSION_ID = re.compile(r"[a-z0-9-]{1,48}")
# Leave room under the container's PID limit for playback, guide and health requests.
tv_poll_wait_slots = threading.BoundedSemaphore(8)
tv_state = {
    "page": "iptv",
    "playing": False,
    "iptvConnecting": False,
    "paused": False,
    "title": "",
    "show": "",
    "time": 0,
    "duration": 0,
    "channel": "",
    "channelKey": "",
    "volume": 100,
    "muted": False,
    "item": None,
    "updated": 0,
}
kodi_playlist = []
kodi_audio_playlist = []
playlist_lock = threading.Lock()
tube_queue_sessions = {}
tube_rpc_slots = threading.BoundedSemaphore(3)
tube_cached_rpc_slots = threading.BoundedSemaphore(2)
pending_audio = {}
confirmed_audio = {}
AUDIO_COMMAND_TTL = 15.0
pending_pause = None
PAUSE_COMMAND_TTL = 5.0
pending_seek = None
SEEK_COMMAND_TTL = 12.0
VOLUME_ACTIONS = {
    "volumeup": ("volume", "increment"), "volup": ("volume", "increment"),
    "volumeplus": ("volume", "increment"), "volume_up": ("volume", "increment"),
    "volumedown": ("volume", "decrement"), "voldown": ("volume", "decrement"),
    "volumeminus": ("volume", "decrement"), "volume_down": ("volume", "decrement"),
    "mute": ("muted", "toggle"), "volumemute": ("muted", "toggle"),
}

KEY_NAME_TO_CODE = {
    "up": 38, "dpad_up": 38, "moveup": 38,
    "down": 40, "dpad_down": 40, "movedown": 40,
    "left": 37, "dpad_left": 37, "moveleft": 37, "stepback": 37, "smallstepback": 37,
    "right": 39, "dpad_right": 39, "moveright": 39, "stepforward": 39,
    "select": 13, "enter": 13, "return": 13, "dpad_center": 13, "osd": 13, "showosd": 13, "a": 13,
    "back": 10009, "backspace": 10009, "escape": 10009, "browser_back": 10009,
    "previousmenu": 10009, "parentdir": 10009, "close": 10009, "b": 10009,
    "info": 457, "display": 457, "i": 457, "codecinfo": 457, "playerprocessinfo": 457,
    "contextmenu": 404, "showvideomenu": 404, "menu": 404, "title": 404, "c": 404, "m": 404,
    "guide": 406, "epg": 406, "blue": 406,
    "home": 403, "red": 403, "start": 403,
    "green": 404, "yellow": 405,
    "play": 415, "pause": 19, "playpause": 10252, "play_pause": 10252, "space": 10252,
    "stop": 413, "x": 413,
    "fastforward": 417, "forward": 417, "f": 417,
    "rewind": 412, "reverse": 412, "r": 412,
    "pageup": 427, "pageplus": 427, "channelup": 427, "plus": 427, "bigstepforward": 427,
    "pagedown": 428, "pageminus": 428, "channeldown": 428, "minus": 428, "bigstepback": 428,
    "chapterorbigstepforward": 39, "chapterorbigstepback": 37,
    "skipnext": 39, "next": 39, "skipplus": 39, "period": 39,
    "skipprevious": 37, "previous": 37, "skipminus": 37, "comma": 37,
    "0": 48, "zero": 48, "numpadzero": 48, "number0": 48,
    "1": 49, "one": 49, "numpadone": 49, "number1": 49,
    "2": 50, "two": 50, "numpadtwo": 50, "number2": 50,
    "3": 51, "three": 51, "numpadthree": 51, "number3": 51,
    "4": 52, "four": 52, "numpadfour": 52, "number4": 52,
    "5": 53, "five": 53, "numpadfive": 53, "number5": 53,
    "6": 54, "six": 54, "numpadsix": 54, "number6": 54,
    "7": 55, "seven": 55, "numpadseven": 55, "number7": 55,
    "8": 56, "eight": 56, "numpadeight": 56, "number8": 56,
    "9": 57, "nine": 57, "numpadnine": 57, "number9": 57,
}


def reserve_playback_intent():
    global playback_intent
    with tv_cond:
        playback_intent += 1
        return playback_intent


def push_current_playback(cmd, intent):
    with tv_cond:
        if intent != playback_intent:
            return None
        return push_tv_cmd(cmd)


def push_tv_cmd(cmd):
    global tv_cmd_seq, playback_intent
    with tv_cond:
        action = cmd.get("action")
        selection = ((action in ("tune", "search", "play_url", "nav") or
             (action == "tube_play" and not cmd.get("continuation") and not cmd.get("queueSession"))) or
                (action == "key" and cmd.get("code") == 413))
        if selection:
            playback_intent += 1
        tv_cmd_seq += 1
        entry = dict(cmd)
        if selection:
            entry.update(intentVersion=playback_intent, intentEpoch=tv_epoch, tvLocalIntent=tv_local_intent)
        entry["seq"] = tv_cmd_seq
        entry["ts"] = time.time()
        tv_cmds.append(dict(entry, _queued_at=time.monotonic()))
        if len(tv_cmds) > 40:
            del tv_cmds[:-40]
        tv_cond.notify_all()
        return entry


def pending_tv_commands(since):
    # Called under tv_cond. Keep the public wall-clock timestamp for older clients.
    cutoff = time.monotonic() - TV_COMMAND_TTL
    return [{key: value for key, value in cmd.items() if key != "_queued_at"}
            for cmd in tv_cmds if cmd["seq"] > since and cmd["_queued_at"] > cutoff]


def tv_poll_baseline(session):
    # Called under tv_cond. A poll can arrive before the TV's first state report.
    if not TV_STATE_SESSION_ID.fullmatch(session):
        return None
    now = time.monotonic()
    announced = tv_state_order.get(session)
    if announced is not None:
        return announced[1] if now - announced[2] < TV_COMMAND_TTL else None
    start = tv_poll_start.get(session)
    if start is None or now - start[1] >= TV_COMMAND_TTL:
        tv_poll_start.pop(session, None)
        start = tv_poll_start[session] = (tv_cmd_seq, now)
        # Pending polls must not displace the revisions of established TV sessions.
        if len(tv_poll_start) > 16:
            del tv_poll_start[next(iter(tv_poll_start))]
    return start[0]


def queue_block_display_rows(cmd):
    return dict(enumerate((tubehaus.queue_display_row(row) for row in cmd["items"]), cmd.get("queueStart", 0)))


def start_tube_queue(cmd, files, prepared, playlist):
    display = dict(enumerate(prepared))
    if not display and playlist:
        # A Yatse edit after Player.Open must not change the visible playing queue.
        for i, entry in enumerate(playlist):
            label = entry.get("label")
            if isinstance(label, str) and label != entry["file"]:
                display[i] = ("", label[:120], "", 0, 0)
    display.update(queue_block_display_rows(cmd))
    with tv_cond:
        queue_id = f"{tv_epoch}-{tv_cmd_seq + 1}"
        tube_queue_sessions[queue_id] = (files, cmd["kind"], display)
        if len(tube_queue_sessions) > 8:
            del tube_queue_sessions[next(iter(tube_queue_sessions))]
        push_tv_cmd(dict(cmd, queueId=queue_id, queueSize=len(files), queueBlockSize=tubehaus.MAX_QUEUE))


def saved_tube_queue(queue_id):
    with tv_cond:
        return tube_queue_sessions.get(queue_id) if isinstance(queue_id, str) else None


def resolve_tube_queue_block(queue_id, saved, position, *, cached_only=False):
    if not saved or type(position) is not int or not 0 <= position < len(saved[0]):
        return None
    cmd = tubehaus.play_queue(saved[0], position, kind=saved[1], cached_only=cached_only)
    if not cmd:
        return None
    labels = queue_block_display_rows(cmd)
    with tv_cond:
        current = tube_queue_sessions.get(queue_id)
        if current and current[0] is saved[0]:
            # Replace the index so concurrent playlist reads retain their snapshot.
            display = current[2] if len(current) > 2 else {}
            tube_queue_sessions[queue_id] = (current[0], current[1], {**display, **labels})
    return dict(cmd, queueId=queue_id, queueSize=len(saved[0]), queueBlockSize=tubehaus.MAX_QUEUE, continuation=True)


def kodi_window_navigation(window, directory=""):
    root = tubehaus.ROOT + "/"
    path = directory.lower().strip().rstrip("/") if isinstance(directory, str) else ""
    kind = path[len(root):].partition("/")[0] if path.startswith(root) else ""
    if not kind and window == "musicvideos":
        kind = "video"
    if not kind and "music" in window:
        kind = "music"
    if kind in ("music", "video"):
        if tubehaus.catalog.enabled:
            return {"action": "nav", "target": "tube", "kind": kind}
        return None
    if "tv" in window or "pvr" in window:
        return {"action": "nav", "target": "iptv"}
    if "video" in window or "movie" in window:
        return {"action": "nav", "target": "play"}
    return None


def dispatch_kodi_action_or_button(name):
    low = str(name or "").strip().lower()
    if not low:
        return False
    if "activatewindow" in low:
        parts = re.search(r"activatewindow\(([^,)]+)(?:,([^,)]*))?", low)
        window, directory = (parts[1], parts[2] or "") if parts else (low, "")
        command = kodi_window_navigation(window.strip(" \"'"), directory.strip(" \"'"))
        if command:
            push_tv_cmd(command)
            return True
    m_act = re.match(r"^(?:xbmc\.)?action\(([^,)]+)", low)
    if m_act:
        low = m_act.group(1).strip()
    if low.startswith("playercontrol("):
        low = low[len("playercontrol("):].rstrip(")")
    if low in VOLUME_ACTIONS:
        queue_audio(*VOLUME_ACTIONS[low])
        return True
    if low in ("skipnext", "next", "skipplus", "skipprevious", "previous", "skipminus"):
        with tv_cond:
            state = tv_state_snapshot()
            if state.get("page") == "tube":
                session = state.get("tubeQueueSession")
                scope = {"queueSession": session} if session else {}
                push_tv_cmd({"action": "tube_step", "delta": -1 if low in ("skipprevious", "previous", "skipminus") else 1, **scope})
                return True
    if low in KEY_NAME_TO_CODE:
        code = KEY_NAME_TO_CODE[low]
        if code in (19, 415, 10252, 413, 417, 412):
            with tv_cond:
                state = tv_state_snapshot()
                session = state.get("tubeQueueSession") if state.get("page") == "tube" else ""
                scope = stop_scope(state) if code == 413 else ({"queueSession": session} if session else {})
                if code in (412, 417) and state.get("page") == "play" and state.get("playLoadingSession"):
                    scope = {"playLoadingSession": state["playLoadingSession"]}
                push_tv_cmd({"action": "key", "code": code, **scope})
        else:
            push_tv_cmd({"action": "key", "code": code})
        return True
    return False


def queue_audio(key, value):
    with tv_cond:
        if key == "volume":
            if value in ("increment", "decrement"):
                value = max(0, min(100, tv_state[key] + (1 if value == "increment" else -1)))
            elif type(value) is not int or not 0 <= value <= 100:
                raise ValueError("Invalid volume")
        elif value == "toggle":
            value = not tv_state[key]
        elif type(value) is not bool:
            raise ValueError("Invalid mute")
        entry = push_tv_cmd({"action": "volume" if key == "volume" else "mute", key: value})
        pending_audio[key] = (entry["seq"], time.monotonic())
        tv_state[key] = value
        return value


def tv_player_id(state):
    return 0 if state.get("page") == "tube" and state.get("mediaType") == "audio" else 1


def has_iptv_item(state):
    return state.get("page") == "iptv" and (state.get("playing") or state.get("iptvConnecting") is True)


def stop_scope(state):
    # A Stop during a queue or automatic search also applies after it starts the next item.
    for reported, command in (("tubeQueueSession", "queueSession"), ("playLoadingSession", "playLoadingSession")):
        if state.get(reported):
            return {command: state[reported]}
    if has_iptv_item(state) and state.get("playSession"):
        # A previous remote tune may be queued but not reported by the TV yet.
        # Keep Stop in command order so it can still cancel that selection.
        if state.get("iptvTunePending") or any(
                cmd["action"] == "tune" for cmd in pending_tv_commands(state.get("iptvCommandSeq", 0))):
            return {}
        return {"playSession": state["playSession"]}
    if state.get("page") in ("play", "tube") and state.get("playing") and state.get("playSession"):
        return {"playSession": state["playSession"]}
    return {}


def pause_session(state):
    if state.get("tubeQueueSession") and type(state.get("tubeQueuePaused")) is bool:
        return ("queueSession", state["tubeQueueSession"])
    if state.get("page") in ("play", "tube") and state.get("playing") and state.get("playSession"):
        return ("playSession", state["playSession"])
    if state.get("playLoadingSession") and type(state.get("playLoadingPaused")) is bool:
        return ("playLoadingSession", state["playLoadingSession"])
    return None


def queue_play_pause(play, scope):
    global pending_pause
    with tv_cond:
        state = tv_state_snapshot()
        if scope and scope["playerId"] != tv_player_id(state):
            return None
        session = pause_session(state)
        pause_key = ({"queueSession": "tubeQueuePaused", "playLoadingSession": "playLoadingPaused"}.get(session[0], "paused")
                     if session else "paused")
        playing = bool(state.get(pause_key)) if play == "toggle" else play
        if session:
            scope_key, token = session
            entry = push_tv_cmd({"action": "key", "code": 415 if playing else 19, scope_key: token, **scope})
            pending_pause = (session, entry["seq"], not playing, time.monotonic())
        else:
            code = 10252 if play == "toggle" else (415 if play else 19)
            push_tv_cmd({"action": "key", "code": code, **scope})
        return int(playing)


def queue_seek(cmd, scope):
    global pending_seek
    with tv_cond:
        state = tv_state_snapshot()
        duration = state.get("duration") or 0
        if (state.get("page") not in ("play", "tube") or not state.get("playing") or duration <= 0
                or (scope and scope["playerId"] != tv_player_id(state))):
            return None
        if cmd["action"] == "seek_delta":
            target = (state.get("time") or 0) + cmd["sec"]
        elif cmd["action"] == "seek_pct":
            target = duration * (cmd["pct"] / 100)
        else:
            target = cmd["sec"]
        session = state.get("playSession")
        if session and type(state.get("seekPending")) is bool:
            target = max(0, min(duration - 1, target))
            entry = push_tv_cmd({"action": "seek_sec", "sec": target, "playSession": session, **scope})
            pending_seek = (session, entry["seq"], target, time.monotonic())
        else:
            target = max(0, min(duration, target))
            command = {**cmd, **scope}
            if session:
                command["playSession"] = session
            push_tv_cmd(command)
        return target, duration


def valid_tube_queue_block(value):
    if not isinstance(value, dict):
        return None
    start, size, rows = (value.get(key) for key in ("start", "size", "rows"))
    if (type(start) is not int or type(size) is not int or not 0 <= start < size <= 10000
            or not isinstance(rows, list) or not 0 < len(rows) <= min(500, size - start)):
        return None
    clean = []
    for row in rows:
        if (not isinstance(row, list) or len(row) != 5 or not isinstance(row[0], str)
                or not re.fullmatch(r"[A-Za-z0-9_-]{11}", row[0])):
            return None
        media, title, artist, library_id, duration = row
        clean.append((media, title[:120] if isinstance(title, str) else "",
                      artist[:100] if isinstance(artist, str) else "",
                      library_id if type(library_id) is int and 0 < library_id < 1 << 31 else 0,
                      int(duration) if type(duration) in (int, float) and 0 <= duration <= 604800 else 0))
    return {"start": start, "size": size, "rows": tuple(clean)}


def update_tv_state(state):
    global tv_state_seen, tv_last_state_gap, tv_last_report_session, pending_pause, pending_seek
    with tv_cond:
        state = dict(state)
        session = state.pop("stateSession", "")
        revision = state.pop("stateSeq", 0)
        valid_session = isinstance(session, str) and TV_STATE_SESSION_ID.fullmatch(session) and type(revision) is int and revision > 0
        if valid_session:
            now = time.monotonic()
            start = tv_poll_start.get(session)
            known = tv_state_order.get(session)
            active = tv_state_order.get(tv_last_report_session)
            # After a handoff, a larger revision from the old page is still stale.
            # Also reject an older initial poll's delayed first report.
            superseded = (session != tv_last_report_session and active is not None and
                          (known is not None or (start is not None and start[1] < active[2])))
            if superseded or (known is not None and revision <= known[0]):
                trace_tv_report(state, False, False)
                return
            tv_poll_start.pop(session, None)
            if start is None or now - start[1] >= TV_COMMAND_TTL:
                start = (tv_cmd_seq, now)
            _, initial_cursor, first_seen = known if known is not None else (0, *start)
            # Keep the first advertised cursor across reports and bound the tracked sessions.
            tv_state_order.pop(session, None)
            tv_state_order[session] = (revision, initial_cursor, first_seen)
            if len(tv_state_order) > 16:
                del tv_state_order[next(iter(tv_state_order))]
        changed_session = bool(valid_session and tv_last_report_session and tv_last_report_session != session)
        seq = state.pop("audioSeq", 0)
        command_seq = state.pop("commandSeq", 0)
        if state.pop("epoch", tv_epoch) != tv_epoch:
            seq = command_seq = 0
        if type(seq) is not int or not 0 <= seq <= tv_cmd_seq:
            seq = 0
        playback = state.get("playSession")
        if not isinstance(playback, str) or not re.fullmatch(r"[a-z0-9-]{1,48}", playback):
            playback = ""
        state["playSession"] = playback
        queue_session = state.get("tubeQueueSession")
        state["tubeQueueSession"] = (
            queue_session if state.get("page") == "tube" and isinstance(queue_session, str)
            and re.fullmatch(r"queue-\d{1,16}-\d{1,16}", queue_session) else ""
        )
        if not state["tubeQueueSession"] or type(state.get("tubeQueuePaused")) is not bool:
            state["tubeQueuePaused"] = None
        state["tubeQueueBlock"] = valid_tube_queue_block(state.get("tubeQueueBlock")) if state["tubeQueueSession"] else None
        loading_item = state.get("tubeLoadingItem")
        loading_type = "song" if state.get("mediaType") == "audio" else "musicvideo"
        state["tubeLoadingItem"] = (
            loading_item if state["tubeQueueSession"] and not state.get("playing")
            and isinstance(loading_item, dict) and loading_item.get("type") == loading_type
            and isinstance(loading_item.get("title"), str) and loading_item["title"].strip() else None
        )
        loading = state.get("playLoadingSession")
        state["playLoadingSession"] = (
            loading if state.get("page") == "play" and not state.get("playing") and isinstance(loading, str)
            and re.fullmatch(r"load-\d{1,16}-\d{1,16}", loading) else ""
        )
        if not state["playLoadingSession"] or type(state.get("playLoadingPaused")) is not bool:
            state["playLoadingSession"] = ""
            state["playLoadingPaused"] = None
        else:
            state["paused"] = state["playLoadingPaused"]
        state["iptvConnecting"] = (state.get("page") == "iptv" and not state.get("playing")
                                   and state.get("iptvConnecting") is True
                                   and isinstance(state.get("channel"), str) and bool(state["channel"].strip()))
        state["iptvTunePending"] = state.get("page") == "iptv" and state.get("iptvTunePending") is True
        state["iptvCommandSeq"] = (command_seq if state.get("page") == "iptv" and
                                   type(command_seq) is int and 0 <= command_seq <= tv_cmd_seq else 0)
        if pending_pause:
            expected_session, expected_seq, _, _ = pending_pause
            if (pause_session(state) != expected_session or
                    (type(command_seq) is int and command_seq >= expected_seq)):
                pending_pause = None
        if type(state.get("seekPending")) is not bool:
            state["seekPending"] = None
        if pending_seek:
            expected_session, expected_seq, _, _ = pending_seek
            if (not state.get("playing") or playback != expected_session or
                    (state["seekPending"] is False and type(command_seq) is int and command_seq >= expected_seq)):
                pending_seek = None
        if type(state.get("novaEnabled")) is not bool:
            state["novaEnabled"] = False
        state["tubeQueueJump"] = state.get("page") == "tube" and state.get("tubeQueueJump") is True
        state.setdefault("channelSource", "")
        state.setdefault("item", None)
        state.setdefault("tracks", {})
        state.setdefault("trackSession", "")
        state.setdefault("position", 0)
        state.setdefault("queueId", "")
        now = time.monotonic()
        for key, cls in (("volume", int), ("muted", bool)):
            if key not in state:
                continue
            value = state.pop(key)
            if type(value) is not cls or (key == "volume" and not 0 <= value <= 100):
                continue
            if seq < confirmed_audio.get(key, 0):
                continue
            expected, sent = pending_audio.get(key, (0, now))
            if seq < expected and now - sent < AUDIO_COMMAND_TTL:
                continue
            tv_state[key] = value
            confirmed_audio[key] = seq
            pending_audio.pop(key, None)
        tv_state.update(state, updated=int(time.time()))
        if tv_state_seen is not None and now - tv_state_seen >= TV_STATE_TTL:
            tv_last_state_gap = (now, now - tv_state_seen)
        tv_state_seen = now
        if valid_session:
            tv_last_report_session = session
        trace_tv_report(state, True, changed_session)


def trace_tv_report(state, accepted, changed_session):
    # Called under tv_cond; keep only coarse diagnostics, never media or device identifiers.
    page = state.get("page")
    duration = state.get("duration")
    tv_report_trace.append((time.monotonic(), {
        "accepted": accepted, "sessionChanged": changed_session,
        "page": page if page in ("iptv", "play", "tube") else "other",
        "playing": state.get("playing") is True,
        "durationKnown": (type(duration) is int and duration > 0 or
                          type(duration) is float and math.isfinite(duration) and duration > 0),
    }))


def tv_bridge_health():
    with tv_cond:
        now = time.monotonic()
        seen = tv_state_seen
        gap = tv_last_state_gap
        reports = [dict(entry, ageSeconds=max(0, int(now - when))) for when, entry in tv_report_trace]
    age = max(0, int(now - seen)) if seen is not None else None
    last_gap = {"durationSeconds": int(gap[1]), "endedAgeSeconds": int(now - gap[0])} if gap else None
    return {"connected": seen is not None and now - seen < TV_STATE_TTL,
            "stateAgeSeconds": age, "stateTimeoutSeconds": TV_STATE_TTL, "recentReports": reports,
            "lastStateGap": last_gap, "serverUptimeSeconds": int(now - tv_process_started)}


def tv_state_snapshot():
    with tv_cond:
        snapshot = tv_state.copy()
        seen, waiting, seeking = tv_state_seen, pending_pause, pending_seek
    now = time.monotonic()
    snapshot["connected"] = seen is not None and now - seen < TV_STATE_TTL
    if seen is not None and not snapshot["connected"]:
        snapshot.update(playing=False, paused=False, title="", show="", item=None, tracks={},
                        channel="", channelKey="", iptvConnecting=False, iptvTunePending=False,
                        time=0, duration=0, position=0, playSession="", queueId="",
                        tubeQueueSession="", tubeQueueBlock=None, tubeLoadingItem=None, playLoadingSession="", playLoadingPaused=None)
    if waiting and pause_session(snapshot) == waiting[0] and now - waiting[3] < PAUSE_COMMAND_TTL:
        if waiting[0][0] == "queueSession":
            snapshot["tubeQueuePaused"] = waiting[2]
        elif waiting[0][0] == "playLoadingSession":
            snapshot["playLoadingPaused"] = waiting[2]
        if snapshot.get("playing") or waiting[0][0] == "playLoadingSession":
            snapshot["paused"] = waiting[2]
    if (seeking and snapshot.get("playing") and snapshot.get("playSession") == seeking[0] and
            now - seeking[3] < SEEK_COMMAND_TTL):
        snapshot["time"] = seeking[2]
    return snapshot


def kodi_current_item(state):
    if state.get("playing"):
        item = state.get("item")
    elif state.get("page") == "tube" and state.get("tubeQueueSession"):
        item = state.get("tubeLoadingItem")
    else:
        item = None
    return item if isinstance(item, dict) else None


def kodi_playing_item(state, programme_lookup=None):
    ready = bool(state.get("playing"))
    audio = tv_player_id(state) == 0
    title = kodi_player_title(state)
    result = {"label": title, "title": title, "file": "", "type": "unknown"}
    item = kodi_current_item(state)
    if item is not None:
        result.update({key: item[key] for key in ("id", "type", "season", "episode", "showtitle", "title", "artist",
                                                  "duration", "album", "originaltitle", "plot", "genre") if key in item})
        result["title"] = result["label"] = result.get("title") or title
        if item.get("rating"):
            result["rating"] = kodi_rating(item["rating"])
        year = str(item.get("year") or "")
        result["year"] = int(year) if year.isdigit() else 0
        art = kodi_playback_art(item, title if ready else result["title"], state.get("page"))
        thumbnail = art.get("thumb", "") if audio else art.get("poster") or art.get("thumb", "")
        result.update(thumbnail=thumbnail, fanart=art.get("fanart", ""), art=art)
        if result["type"] == "episode":
            for key in ("poster", "fanart"):
                if key in result["art"]:
                    result["art"]["tvshow." + key] = result["art"][key]
    elif has_iptv_item(state):
        result["type"] = "channel"
        channel = active_iptv_channel(state)
        if channel:
            result["id"] = pvr_channel_id(channel)
            if ready:
                programme, _ = (programme_lookup or lan_programme_now)(channel)
                if programme:
                    result.update(title=programme[2], label=programme[2])
        logo = kodi_channel_art(channel) if channel else kodi_iptv_fallback_art(state)
        if logo:
            result.update(thumbnail=logo, art={"thumb": logo, "icon": logo})
    return result


def kodi_player_title(state):
    if state.get("iptvConnecting") is True:
        return state.get("channel") or "Tizen.ER"
    return state.get("title") or state.get("channel") or "Tizen.ER"


def kodi_playlist_rows(state, playlistid, entries):
    if playlistid != tv_player_id(state):
        return entries, None
    block = state.get("tubeQueueBlock")
    if state.get("tubeQueueSession") and block:
        start, size, rows = (block[key] for key in ("start", "size", "rows"))
        selected = state.get("position")
        current = kodi_current_item(state)
        saved = saved_tube_queue(state.get("queueId"))
        files = saved[0] if saved and len(saved[0]) == size else ()
        display = saved[2] if files and len(saved) > 2 else {}
        labels = ({entry["file"]: entry["label"] for entry in entries if entry.get("file") and entry.get("label")}
                  if files and not display else {})
        audio = playlistid == 0

        def render(position):
            file = files[position] if files else ""
            if current and position == selected:
                return {**kodi_playing_item(state), "file": file}
            entry = {"type": "song" if audio else "musicvideo", "file": file}
            known = display.get(position, ("", "", "", 0, 0))
            if 0 <= position - start < len(rows):
                live = rows[position - start]
                if known[0] and known[0] != live[0]:
                    known = live
                media, title, artist, library_id, duration = (value or fallback for value, fallback in zip(live, known))
            else:
                media, title, artist, library_id, duration = known
            title = title or labels.get(file) or media or f"{'Skladba' if audio else 'Video'} {position + 1}"
            thumb = kodi_image_uri(tubehaus.uri(media)) if media else ""
            entry.update(artist=[artist] if artist else [], duration=duration)
            if thumb:
                entry.update(thumbnail=thumb, art={"thumb": thumb})
            if library_id:
                entry["id"] = library_id
            return {**entry, "label": title, "title": title}

        return range(size), render
    if not entries and state.get("page") == "play" and state.get("playing"):
        # A size-only read does not need to look up the title's artwork.
        return range(1), lambda _: kodi_playing_item(state)
    return entries, None


def event_server_loop():
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("0.0.0.0", ES_PORT))
        print(f"Kodi UDP EventServer listening on 0.0.0.0:{ES_PORT}")
    except Exception as e:
        print(f"[es] Failed to bind UDP port {ES_PORT}: {e}")
        return

    while True:
        try:
            data, addr = sock.recvfrom(2048)
            if len(data) < 32 or data[:4] != b"XBMC":
                continue
            ptype = struct.unpack("!H", data[6:8])[0]
            psize = struct.unpack("!H", data[16:18])[0]
            payload = data[32:32 + psize] if psize else data[32:]
            if ptype in (0x01, 0x02, 0x05):
                continue
            if ptype == 0x03 and len(payload) >= 6:
                code, flags, _amt = struct.unpack("!HHH", payload[:6])
                if (flags & 0x04) and not (flags & 0x02):
                    continue
                rest = payload[6:].split(b"\x00")
                _map_name = rest[0].decode("utf-8", errors="replace") if len(rest) > 0 else ""
                btn_name = rest[1].decode("utf-8", errors="replace").strip() if len(rest) > 1 else ""
                handled = dispatch_kodi_action_or_button(btn_name) if btn_name else False
                if not handled and code in {13: 13, 27: 10009, 8: 10009, 37: 37, 38: 38, 39: 39, 40: 40}:
                    push_tv_cmd({"action": "key", "code": {13: 13, 27: 10009, 8: 10009, 37: 37, 38: 38, 39: 39, 40: 40}[code]})
                    handled = True
                print(f"[es] BUTTON from {addr[0]} map={_map_name!r} btn={btn_name!r} code={code} flags={flags:#x} -> {handled}")
            elif ptype == 0x0A and len(payload) >= 2:
                msg = payload[1:].split(b"\x00", 1)[0].decode("utf-8", errors="replace").strip()
                handled = dispatch_kodi_action_or_button(msg)
                print(f"[es] ACTION from {addr[0]} msg={msg!r} -> {handled}")
        except Exception as e:
            print(f"[es] error: {e}")


pvr_id_lock = threading.Lock()
PVR_ID_FILE = "pvr-channel-ids.json"


def file_fingerprint(path):
    try:
        info = os.stat(path)
        return info.st_ino, info.st_mtime_ns, info.st_size
    except FileNotFoundError:
        return None


@lru_cache(maxsize=4)
def pvr_id_registry(path, fingerprint):
    if fingerprint is None:
        return {}
    with open(path, "r", encoding="utf-8") as stream:
        ids = json.load(stream)
    if (not isinstance(ids, dict) or any(not isinstance(key, str) or type(value) is not int or
                                         not 0 < value < 1 << 31 for key, value in ids.items()) or
            len(set(ids.values())) != len(ids)):
        raise ValueError("invalid PVR station ID registry")
    return ids


def pvr_channels(channels):
    if not channels:
        return []
    with pvr_id_lock:
        path = os.path.join(DATA_DIR, PVR_ID_FILE)
        ids = pvr_id_registry(path, file_fingerprint(path))
        missing = dict.fromkeys(channel["key"] for channel in channels if channel["key"] not in ids)
        if missing:
            # The registry includes retired stations. Only scan and copy it when assigning new IDs.
            next_id = max(ids.values(), default=0) + 1
            if next_id + len(missing) > 1 << 31:
                raise ValueError("PVR station IDs exhausted")
            ids = {**ids, **dict(zip(missing, range(next_id, next_id + len(missing))))}
            atomic_write(PVR_ID_FILE, json.dumps(ids, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
        return [dict(ch, pvrid=ids[ch["key"]]) for ch in channels]


def pvr_channel_id(channel):
    return channel.get("pvrid", channel["num"])


@lru_cache(maxsize=2)
def read_lan_playlist(path, fingerprint):
    with open(path, "r", encoding="utf-8", errors="replace") as f:
        return parse_m3u(f.read())


@lru_cache(maxsize=2)
def read_lan_channels(path, fingerprint, registry_fingerprint):
    return pvr_channels(read_lan_playlist(path, fingerprint))


def load_lan_channels():
    path = os.path.join(DATA_DIR, "ces.m3u")
    try:
        stat = os.stat(path)
        # Playlist updates replace the file atomically; check the identity before reusing its parsed rows.
        registry = os.path.join(DATA_DIR, PVR_ID_FILE)
        return read_lan_channels(path, (stat.st_ino, stat.st_mtime_ns, stat.st_size),
                                 file_fingerprint(registry))
    except (OSError, ValueError):
        return []


def active_iptv_channel(state):
    if not has_iptv_item(state):
        return None
    key = state.get("channelKey")
    if not key:
        return None
    source = state.get("channelSource")
    if source == "external":
        return None
    channels = load_pvr_nova_channels(len(load_lan_channels())) if source == "nova" else load_lan_channels()
    wanted = "nova:" + key if source == "nova" else key
    return next((channel for channel in channels if channel["key"] == wanted), None)


IPTV_ART_GROUPS = {"documentary", "entertainment", "general", "kids", "movies",
                   "music", "news", "public", "religious", "sports"}


def kodi_iptv_fallback_art(state):
    group = state.get("channelArtGroup")
    if not isinstance(group, str):
        return ""
    group = group.strip().lower()
    group = group if group in IPTV_ART_GROUPS else "undefined"
    return kodi_image_uri(f"tizen://iptv-category/{group}.png")


@lru_cache(maxsize=11)
def load_iptv_category_art(group):
    name = group if group in IPTV_ART_GROUPS else "undefined"
    path = os.path.join(os.path.dirname(__file__), "iptv-art", name + ".png")
    try:
        with open(path, "rb") as stream:
            return stream.read()
    except OSError:
        return b""


@lru_cache(maxsize=1)
def bundled_station_art():
    here = os.path.dirname(os.path.abspath(__file__))
    # Releases ship identical PNGs alongside the category art; checkouts share the Kodi source files.
    packaged = os.path.join(here, "iptv-art", "stations")
    checkout = os.path.join(here, "..", "Kodi", "plugin.video.iptv_er", "resources", "media", "stations")
    path = packaged if os.path.isdir(packaged) else checkout
    images = {}
    try:
        for name in os.listdir(path):
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,99}[.]png", name):
                continue
            try:
                with open(os.path.join(path, name), "rb") as stream:
                    image = stream.read()
            except OSError:
                continue
            if image.startswith(b"\x89PNG\r\n\x1a\n"):
                images[name[:-4]] = (image, zlib.crc32(image))
    except OSError:
        pass
    return images


def channel_station_art(channel):
    station_id = str(channel.get("id") or "").partition("@")[0]
    return bundled_station_art().get(station_id, (b"", 0)) if station_id else (b"", 0)


def channel_art_category(channel):
    group = str(channel.get("group") or "").strip().lower() if channel else ""
    if not group:
        return ""
    return group if group in IPTV_ART_GROUPS else "undefined"


@lru_cache(maxsize=11)
def channel_category_revision(group):
    art = load_iptv_category_art(group) if group else b""
    return f"{zlib.crc32(art):08x}" if art else ""


def channel_fallback_revision(channel):
    category = channel_category_revision(channel_art_category(channel))
    badge = str(channel["num"])[-5:]
    return category or f"{zlib.crc32(f'badge-v1:{badge}'.encode()):08x}"


def fetch_channel_art(route):
    number, revision = route.groups()
    channel = next((item for item in load_pvr_channels() if pvr_channel_id(item) == int(number)), None)
    if channel is None:
        state = tv_state_snapshot()
        if state.get("channelSource") == "nova" and state.get("novaEnabled") is not True:
            active = active_iptv_channel(state)
            if active and pvr_channel_id(active) == int(number):
                channel = active
    station, station_revision = channel_station_art(channel) if channel else (b"", 0)
    logo = channel_logo_url(channel, station) if channel else ""
    logo_revision = channel_logo_revision(logo, station_revision)
    if logo and logo_revision == revision:
        try:
            data, ctype, max_age = fetch_cached_image(logo, timeout=3)
        except ImageBusy:
            data, ctype, max_age = None, "", 0
        if data and ctype.startswith("image/"):
            return data, ctype, max_age
    group = channel_art_category(channel)
    category = load_iptv_category_art(group) if group and not station else b""
    still_current = channel is not None and revision == (logo_revision or channel_fallback_revision(channel))
    badge = str(channel["num"]) if channel else number
    # A temporarily hidden station can reappear at the same artwork URL.
    max_age = (86400 if not logo and still_current else 300) if channel else 0
    return station or category or channel_badge_png(badge[-5:]), "image/png", max_age


class EPGProgrammes(list):
    __slots__ = ("ordered",)

    def __init__(self, programmes):
        super().__init__(programmes)
        self.ordered = None


@lru_cache(maxsize=2)
def read_lan_epg(path, fingerprint):
    # Callers share this snapshot until the file is replaced; do not mutate it.
    with open(path, "r", encoding="utf-8") as stream:
        guide = json.load(stream)
    if not isinstance(guide, dict):
        return {}
    return {key: EPGProgrammes(rows) if isinstance(rows, list) else rows for key, rows in guide.items()}


def load_lan_epg():
    path = os.path.join(DATA_DIR, "epg.json")
    try:
        stat = os.stat(path)
        return read_lan_epg(path, (stat.st_ino, stat.st_mtime_ns, stat.st_size))
    except (OSError, ValueError):
        return {}


def lan_channel_programmes(channel, guide):
    # Explicit mapping/exact feed first, then the base ID used by the XMLTV importer.
    for key in (channel.get("epg"), channel.get("id"), channel.get("base")):
        if key and (programmes := guide.get(key)):
            return programmes
    return ()


programme_start, programme_end = itemgetter(0), itemgetter(1)


def first_unfinished_programme(programmes, now):
    if not isinstance(programmes, EPGProgrammes):
        return None
    if programmes.ordered is None:
        start = end = float("-inf")
        for row in programmes:
            if (not isinstance(row, list) or len(row) < 3 or type(row[0]) is not int
                    or type(row[1]) is not int or not (start <= row[0] < row[1] and end <= row[1])):
                programmes.ordered = False
                return None
            start, end = row[0], row[1]
        programmes.ordered = True
    if programmes.ordered:
        return bisect_right(programmes, now, key=programme_end)
    return None


def lan_programme_pair(channel, guide, now):
    programmes = lan_channel_programmes(channel, guide)
    first = None
    # A short prefix takes less work to scan than two binary searches.
    if isinstance(programmes, EPGProgrammes) and len(programmes) > 16:
        boundary = programmes[15]
        if isinstance(boundary, list) and len(boundary) >= 2 and type(boundary[1]) is int and boundary[1] <= now:
            first = first_unfinished_programme(programmes, now)
    if first is not None:
        if first >= len(programmes):
            return None, None
        current = programmes[first]
        if current[0] > now:
            return None, current
        next_index = bisect_right(programmes, now, lo=first + 1, key=programme_start)
        return current, programmes[next_index] if next_index < len(programmes) else None
    current = None
    for programme in programmes:
        if programme[0] > now:
            return current, programme
        if current is None and now < programme[1]:
            current = programme
    return current, None


def lan_programme_now(channel, now=None):
    if now is None:
        now = time.time()
    return lan_programme_pair(channel, load_lan_epg(), now)[0], now


NOVA_PLAYLIST_FILE = os.path.join(os.path.dirname(__file__), "iptv-art", "nova.m3u")


@lru_cache(maxsize=2)
def read_nova_playlist(path, fingerprint):
    with open(path, encoding="utf-8-sig") as stream:
        return parse_m3u(stream.read())


def load_nova_channels():
    try:
        fingerprint = file_fingerprint(NOVA_PLAYLIST_FILE)
        return read_nova_playlist(NOVA_PLAYLIST_FILE, fingerprint) if fingerprint else []
    except OSError:
        return []


def load_pvr_nova_channels(offset, *, channels=None):
    if channels is None:
        channels = load_nova_channels()
    extras = [dict(channel, key="nova:" + channel["key"], tuneKey=channel["key"],
                   tuneSource="nova", num=offset + index)
              for index, channel in enumerate(channels, 1)]
    try:
        return pvr_channels(extras)
    except (OSError, ValueError) as exc:
        print(f"[pvr] NOVA station IDs unavailable: {exc}")
        return []


def load_pvr_channels(*, nova_enabled=None):
    channels = load_lan_channels()
    if nova_enabled is None:
        nova_enabled = tv_state_snapshot().get("novaEnabled") is True
    if not nova_enabled:
        return channels
    return channels + load_pvr_nova_channels(len(channels))


def channel_tune_command(channel):
    return {"action": "tune", "key": channel.get("tuneKey", channel["key"]),
            "source": "nova" if channel.get("tuneSource") == "nova" else "lan"}


class _MoviebaseSchemaParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.active = False
        self.parts = []
        self.blocks = []

    def handle_starttag(self, tag, attrs):
        script_type = dict(attrs).get('type')
        if tag == 'script' and isinstance(script_type, str) and script_type.lower() == 'application/ld+json':
            self.active = True
            self.parts = []

    def handle_data(self, data):
        if self.active:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == 'script' and self.active:
            self.blocks.append(''.join(self.parts))
            self.active = False


def parse_moviebase_metadata(raw, kind, tmdb_id):
    parser = _MoviebaseSchemaParser()
    parser.feed(raw.decode('utf-8', errors='replace'))
    expected_url = f'https://moviebase.app/{kind}/{tmdb_id}'
    expected_type = 'Movie' if kind == 'movie' else 'TVSeries'
    for block in parser.blocks:
        try:
            data = json.loads(block)
        except (TypeError, ValueError):
            continue
        if not isinstance(data, dict) or data.get('@type') != expected_type or data.get('url') != expected_url:
            continue
        name = data.get('name')
        if not isinstance(name, str) or not name.strip() or len(name) > 300:
            continue
        date = data.get('datePublished')
        year = date[:4] if isinstance(date, str) and re.match(r'^(?:18|19|20)\d\d-\d\d-\d\d$', date) else ''
        poster = data.get('image') if isinstance(data.get('image'), str) else ''
        try:
            parsed = urllib.parse.urlsplit(poster)
            if (parsed.scheme != 'https' or parsed.netloc != 'image.tmdb.org' or
                    not parsed.path.startswith('/t/p/')):
                poster = ''
        except ValueError:
            poster = ''
        return {'title': name.strip(), 'year': year, 'poster': poster}
    return None


class _MoviebaseNoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


moviebase_opener = urllib.request.build_opener(_MoviebaseNoRedirect())
moviebase_slots = threading.BoundedSemaphore(4)
moviebase_metadata_lock = threading.Lock()
moviebase_metadata_cache = OrderedDict()
MOVIEBASE_METADATA_TTL = 300
MOVIEBASE_METADATA_LIMIT = 64


def fetch_moviebase_metadata(kind, tmdb_id):
    key = kind, tmdb_id
    with moviebase_metadata_lock:
        pair = moviebase_metadata_cache.get(key)
        if pair is not None:
            stamp, data = pair
            if time.monotonic() - stamp < MOVIEBASE_METADATA_TTL:
                moviebase_metadata_cache.move_to_end(key)
                return data.copy()
            del moviebase_metadata_cache[key]
    if not moviebase_slots.acquire(blocking=False):
        return None
    try:
        request = urllib.request.Request(f'https://moviebase.app/{kind}/{tmdb_id}', headers={'User-Agent': UA})
        with moviebase_opener.open(request, timeout=4) as response:
            deadline = time.monotonic() + 5
            chunks, size = [], 0
            read = getattr(response, 'read1', None) or response.read
            while True:
                if time.monotonic() >= deadline:
                    return None
                chunk = read(min(65536, 262145 - size))
                if time.monotonic() >= deadline:
                    return None
                if not chunk:
                    break
                size += len(chunk)
                if size > 262144:
                    return None
                chunks.append(chunk)
        data = parse_moviebase_metadata(b''.join(chunks), kind, tmdb_id)
        if data is not None:
            with moviebase_metadata_lock:
                moviebase_metadata_cache[key] = (time.monotonic(), data.copy())
                moviebase_metadata_cache.move_to_end(key)
                if len(moviebase_metadata_cache) > MOVIEBASE_METADATA_LIMIT:
                    moviebase_metadata_cache.popitem(last=False)
        return data
    except (OSError, ValueError) as exc:
        if isinstance(exc, urllib.error.HTTPError):
            exc.close()
        return None
    finally:
        moviebase_slots.release()


def resolve_share_uri(uri, *, capture_tube_queue=False, tube_cached_only=False):
    uri = (uri or "").strip()
    if not uri:
        return None
    if uri.startswith("tizen://share/tube/"):
        direct = re.fullmatch(r"tizen://share/tube/(music|video)/([A-Za-z0-9_-]{11})(?:[?]start=([0-9]{1,6}))?", uri)
        if not direct:
            return None
        kind, media_id, start = direct.groups()
        if start and int(start) >= 604800:
            return None
        # The paired TV resolves the selected ID through its existing TubeHaus bridge.
        return {"action": "tube_play", "kind": kind, "position": 0,
                "items": [{"id": media_id, "title": "TubeHaus"}], "shareStart": int(start or 0)}
    if uri.startswith(tubehaus.PLAY_ROOT + "/"):
        return tubehaus.catalog.play(uri, capture_queue=capture_tube_queue, cached_only=tube_cached_only)
    if uri.startswith("tizen://nova/"):
        if tv_state_snapshot().get("novaEnabled") is not True:
            return None
        key = urllib.parse.unquote(uri[len("tizen://nova/"):])
        if any(channel["key"] == key for channel in load_nova_channels()):
            return {"action": "tune", "key": key, "source": "nova"}
        return None
    if uri.startswith("tizen://channel/"):
        key = urllib.parse.unquote(uri[len("tizen://channel/"):])
        return {"action": "tune", "key": key, "source": "lan"}
    if uri.startswith("tizen://play?"):
        qs = {k: v[0] for k, v in urllib.parse.parse_qs(uri.split("?", 1)[1]).items()}
        if not qs.get("title"):
            return None
        cmd = {
            "action": "search", "title": qs["title"], "altTitle": qs.get("alt", ""),
            "year": qs.get("year", ""), "isSeries": qs.get("series") == "1",
            "allowAutoplay": True,
        }
        for key in ("season", "episode", "id", "progress"):
            value = qs.get(key) or "0"
            cmd[key] = int(value) if re.fullmatch(r"[0-9]{1,10}", value) else 0
        cmd["epTitle"] = qs.get("epTitle", "")
        if cmd["isSeries"] and cmd["episode"] and not re.fullmatch(r"[0-9]{1,10}", qs.get("season", "")):
            # A missing season is not season zero. Let the viewer choose the episode.
            cmd.update(season=None, episode=0, id=0, progress=0, epTitle="", chooseEpisode=True)
        cmd["traktIds"] = clean_ids(qs)
        for key in ("poster", "fanart"):
            value = qs.get(key) or ""
            cmd[key] = value if value.startswith(("https://", "http://")) else ""
        return cmd
    # Moviebase public media links use TMDB IDs. Never fall back to searching
    # the URL itself if the identifier cannot be resolved.
    moviebase = re.search(r"https?://(?:www\.)?moviebase\.app/(movie|show)/([1-9][0-9]{0,9})(?=[/?#\s.,!)]|$)", uri, re.I)
    if moviebase:
        kind = moviebase.group(1).lower()
        tmdb_id = int(moviebase.group(2))
        card = f'https://moviebase.app/{kind}/{tmdb_id}/card.jpg'
        status, rows = trakt_api_json(f"/search/tmdb/{tmdb_id}?type={kind}", auth=False, timeout=5)
        if status != 200 or rows == []:
            fallback = fetch_moviebase_metadata(kind, tmdb_id)
            if not fallback:
                return None
            ids = {'tmdb': tmdb_id}
            title = fallback['title']
            year = fallback['year']
            poster = fallback['poster'] or card
            fanart = card
            translation = {}
        else:
            if not isinstance(rows, list):
                return None
            obj = next((row[kind] for row in rows if isinstance(row, dict) and row.get("type") == kind
                        and isinstance(row.get(kind), dict) and str(clean_ids(row[kind].get("ids")).get("tmdb")) == str(tmdb_id)), None)
            if not obj or not isinstance(obj.get("title"), str) or not obj["title"].strip():
                return None
            ids = clean_ids(obj.get("ids"))
            translation = lookup_cs_translation(kind, ids) or {}
            title = obj["title"].strip()
            year = str(obj.get('year') or '')
            cached = lookup_trakt_images(kind, ids, fetch_missing=False)
            if not isinstance(cached, dict):
                cached = {}
            has_images = isinstance(obj.get('images'), dict)
            poster = (extract_img_url(obj, 'poster') if has_images else '') or cached.get('poster') or card
            fanart = (extract_img_url(obj, 'fanart') if has_images else '') or cached.get('fanart') or card
        season = episode = None
        if kind == "show":
            path_part = re.match(r"/s(\d{1,2})(?:e(\d{1,3}))?(?=[/?#\s.,!)]|$)", uri[moviebase.end():], re.I)
            if path_part:
                season = int(path_part.group(1))
                if path_part.group(2) and int(path_part.group(2)) > 0:
                    episode = int(path_part.group(2))
            else:
                # Share captions may contain season/episode text, but URLs are not captions.
                caption = re.sub(r"https?://[^\s<>]+", " ", uri, flags=re.I)
                episodes = list(re.finditer(r"(?<![A-Za-z0-9])S(\d{1,2})[ ._-]*E(\d{1,3})(?![A-Za-z0-9])", caption, re.I))
                seasons = list(re.finditer(r"(?<![A-Za-z0-9])S(\d{1,2})(?![A-Za-z0-9])", caption, re.I))
                if len(episodes) == 1 and int(episodes[0].group(2)) > 0:
                    season, episode = int(episodes[0].group(1)), int(episodes[0].group(2))
                elif not episodes and len(seasons) == 1:
                    season = int(seasons[0].group(1))
        return {"action": "search", "title": translation.get("title") or title,
                "altTitle": title, "year": year, "poster": poster, "fanart": fanart, "isSeries": kind == "show",
                "season": season, "episode": episode, "chooseEpisode": kind == "show" and episode is None,
                "allowAutoplay": True, "traktIds": ids}
    m_csfd = re.search(r"csfd\.(?:cz|sk)/film/(\d+[^/?#\s]*)", uri, re.I)
    if m_csfd:
        try:
            page_url = f"https://www.csfd.cz/film/{m_csfd.group(1)}/prehled/"
            html = fetch_bytes(page_url, timeout=10).decode("utf-8", errors="replace")
            h1 = re.search(r"<h1[^>]*>([\s\S]*?)</h1>", html)
            title = html_lib.unescape(re.sub(r"<[^>]+>", "", h1.group(1))).strip() if h1 else ""
            title = re.sub(r"\s*\(seriál\)\s*$", "", title, flags=re.I).strip()
            is_series = bool(re.search(r'\(seriál\)|"type"\s*:\s*"TVSeries"', html, re.I))
            yr_m = re.search(r'class="origin"[^>]*>[\s\S]*?\b(19\d{2}|20[0-3]\d)\b', html)
            year = yr_m.group(1) if yr_m else ""
            orig_m = re.search(r'class="flag" title="(?:USA|Velká Británie|Kanada|Austrália)"[^>]*>\s*([^<\n]+)', html)
            alt_title = html_lib.unescape(orig_m.group(1).strip()) if orig_m else ""
            if title:
                return {"action": "search", "title": title, "altTitle": alt_title, "year": year, "isSeries": is_series, "season": 0, "episode": 0}
        except Exception:
            slug = re.sub(r"^\d+-", "", m_csfd.group(1)).replace("-", " ").strip()
            if slug:
                return {"action": "search", "title": slug, "altTitle": "", "year": "", "isSeries": False, "season": 0, "episode": 0}
    m_trakt = re.search(r"trakt\.tv/(movies|shows)/([^/?#\s]+)(?:/seasons/(\d+)(?:/episodes/(\d+))?)?", uri, re.I)
    if m_trakt:
        kind = "movie" if m_trakt.group(1).lower() == "movies" else "show"
        slug = m_trakt.group(2)
        season = int(m_trakt.group(3)) if m_trakt.group(3) is not None else None
        episode = int(m_trakt.group(4)) if m_trakt.group(4) and int(m_trakt.group(4)) > 0 else None
        st, data = trakt_api_json(f"/{'movies' if kind == 'movie' else 'shows'}/{urllib.parse.quote(slug)}", auth=False)
        if st == 200 and isinstance(data, dict):
            ids = clean_ids(data.get("ids"))
            tr = lookup_cs_translation(kind, ids) or {}
            orig = data.get("title") or slug.replace("-", " ")
            return {"action": "search", "title": tr.get("title") or orig, "altTitle": orig, "year": str(data.get("year") or ""), "isSeries": kind == "show", "season": season, "episode": episode, "chooseEpisode": kind == "show" and episode is None, "traktIds": ids}
    m_tmdb = re.search(r"themoviedb\.org/(movie|tv)/(\d+)(?:[^/?#\s]*)?(?:/season/(\d+)(?:/episode/(\d+))?)?", uri, re.I)
    if m_tmdb:
        kind = "movie" if m_tmdb.group(1).lower() == "movie" else "show"
        tmdb_id = m_tmdb.group(2)
        season = int(m_tmdb.group(3)) if m_tmdb.group(3) is not None else None
        episode = int(m_tmdb.group(4)) if m_tmdb.group(4) and int(m_tmdb.group(4)) > 0 else None
        st, data = trakt_api_json(f"/search/tmdb/{tmdb_id}?type={kind}", auth=False)
        if st == 200 and isinstance(data, list) and data:
            obj = data[0].get(kind) or data[0].get("movie") or data[0].get("show") or {}
            ids = clean_ids(obj.get("ids"))
            tr = lookup_cs_translation(kind, ids) or {}
            orig = obj.get("title") or ""
            if orig:
                return {"action": "search", "title": tr.get("title") or orig, "altTitle": orig, "year": str(obj.get("year") or ""), "isSeries": kind == "show", "season": season, "episode": episode, "chooseEpisode": kind == "show" and episode is None, "traktIds": ids}
    m_imdb = re.search(r"(tt\d{6,9})", uri, re.I)
    if m_imdb:
        st, data = trakt_api_json(f"/search/imdb/{m_imdb.group(1)}", auth=False)
        if st == 200 and isinstance(data, list) and data:
            row = data[0]
            kind = "show" if row.get("type") == "show" else "movie"
            obj = row.get(kind) or {}
            ids = clean_ids(obj.get("ids"))
            tr = lookup_cs_translation(kind, ids) or {}
            orig = obj.get("title") or ""
            if orig:
                return {"action": "search", "title": tr.get("title") or orig, "altTitle": orig, "year": str(obj.get("year") or ""), "isSeries": kind == "show", "season": 0, "episode": 0, "traktIds": ids}
    if re.match(r"^https?://\S+\.(mp4|m3u8)(\?\S*)?$", uri, re.I):
        return {"action": "play_url", "url": uri, "title": uri.rsplit("/", 1)[-1].split("?")[0]}
    m_yt = re.search(r"(?:video_id=|youtu\.be/|youtube\.com/watch\?v=)([A-Za-z0-9_-]{6,})", uri)
    if m_yt:
        try:
            yt_html = fetch_bytes(f"https://www.youtube.com/watch?v={m_yt.group(1)}", timeout=8).decode("utf-8", errors="replace")
            tm = re.search(r"<title>(.*?)</title>", yt_html, re.I | re.S)
            if tm:
                t = html_lib.unescape(tm.group(1)).replace(" - YouTube", "").strip()
                if t:
                    return {"action": "search", "title": t, "altTitle": "", "year": "", "isSeries": False, "season": 0, "episode": 0}
        except Exception:
            pass
    m_url = re.search(r"(https?://\S+)", uri, re.I)
    if m_url:
        try:
            raw = fetch_bytes(m_url.group(1), timeout=8).decode("utf-8", errors="replace")
            tm = re.search(r"<title[^>]*>([\s\S]*?)</title>", raw, re.I)
            if tm:
                t = html_lib.unescape(re.sub(r"\s+", " ", tm.group(1))).strip()
                t = re.split(r"\s*[|—–-]\s*(?:ČSFD|IMDb|TMDB|Trakt|The Movie Database)", t, 1)[0].strip()
                if t:
                    return {"action": "search", "title": t, "altTitle": "", "year": "", "isSeries": False, "season": 0, "episode": 0}
        except Exception:
            pass
    return {"action": "search", "title": uri[:100], "altTitle": "", "year": "", "isSeries": False, "season": 0, "episode": 0}


def kodi_rating(value):
    try:
        rating = float(str(value).strip().replace(",", ".").rstrip("%")) / 10
        return max(0.0, min(10.0, rating))
    except ValueError:
        return 0.0


def kodi_page(key, items, params, render=None):
    limits = params.get("limits") or {}
    total = len(items)
    start = min(total, max(0, int(limits.get("start") or 0)))
    end = min(total, max(start, int(limits.get("end") or total)))
    page = items[start:end]
    return {key: [render(row) for row in page] if render else page,
            "limits": {"start": start, "end": end, "total": total}}


def kodi_public(item):
    return {k: v for k, v in item.items() if not k.startswith("_")}


def kodi_id(*parts):
    return (zlib.crc32(":".join(map(str, parts)).encode("utf-8")) & 0x7FFFFFFF) or 1


def kodi_media_file(raw, is_series, poster="", fanart="", **episode_fields):
    qs = {
        "title": raw.get("n") or "",
        "alt": raw.get("origTitle") or raw.get("alt") or "",
        "year": raw.get("y") or "",
        "series": int(is_series),
        "poster": poster,
        "fanart": fanart,
        **episode_fields,
    }
    for key, value in clean_ids(raw.get("traktIds")).items():
        qs[key] = value
    return "tizen://play?" + urllib.parse.urlencode({k: v for k, v in qs.items() if v not in (None, "")})


def kodi_media(raw, is_series):
    ids = clean_ids(raw.get("traktIds"))
    is_trakt = bool(raw.get("traktType"))
    if is_trakt:
        tid = int(ids.get("trakt") or 0) or kodi_id(raw["u"])
        poster = raw.get("poster") or csfd_poster_for_title(raw.get("n"), raw.get("origTitle"), raw.get("y"))
    else:
        tid = kodi_id(raw.get("u") or raw.get("n") or "") + 100000000
        poster = csfd_poster_url(raw)
    fanart = raw.get("fanart") or poster
    kp, kf = kodi_image_uri(poster), kodi_image_uri(fanart)
    title = raw.get("n") or ""
    item = {
        "tvshowid" if is_series else "movieid": tid,
        "label": title, "title": title, "originaltitle": raw.get("origTitle") or raw.get("alt") or title,
        "year": int(raw["y"]) if str(raw.get("y") or "").isdigit() else 0,
        "plot": raw.get("overview") or raw.get("c") or "",
        "genre": [g.strip() for g in str(raw.get("g") or "").split(",") if g.strip()],
        "rating": kodi_rating(raw.get("r")),
        "thumbnail": kp, "fanart": kf,
        "art": {k: v for k, v in {"poster": kp, "thumb": kp, "fanart": kf}.items() if v},
        "file": kodi_media_file(raw, is_series, poster or "", fanart or "", id=tid,
                                progress=raw.get("progress") if not is_series else None),
        "uniqueid": {k: str(v) for k, v in ids.items() if k != "slug"},
        "playcount": 0,
        "dateadded": str(raw.get("listedAt") or "").replace("T", " ")[:19],
        "_raw": raw, "_poster": poster or "", "_fanart": fanart or "",
    }
    if is_series:
        cached = get_kodi_catalogs().get(str(tid)) or {}
        known = cached.get("seasons") or []
        item.update(
            season=len(known), episode=sum(len(s["episodes"]) for s in known) or raw.get("airedEpisodes") or 0,
            watchedepisodes=0,
        )
    else:
        item["resume"] = {"position": 0, "total": 0}
    return item


def csfd_list(index):
    csfd = get_csfd_cache()
    if index == 4:
        return [(raw, bool(raw.get("series"))) for raw in (csfd.get("favs") or [])]
    charts = csfd.get("charts") or []
    return [(raw, bool(index % 2)) for raw in charts[index]] if 0 <= index < len(charts) else []


def tracked_episode_numbers(raw):
    if not raw.get("seasonKnown", True):
        return None
    def number(value):
        if type(value) is int:
            return value
        if isinstance(value, str) and re.fullmatch(r"[0-9]{1,6}", value):
            return int(value)
        return None
    season, episode = number(raw.get("season")), number(raw.get("episode"))
    return (season, episode) if season is not None and season >= 0 and episode is not None and episode > 0 else None


def build_kodi_library_items():
    movies, shows = {}, {}

    def add(raw, is_series):
        item = kodi_media(raw, is_series)
        if is_series:
            entry = shows.setdefault(item["tvshowid"], item)
            tracked = tracked_episode_numbers(raw)
            if tracked:
                entry.setdefault("_continue", {})[tracked] = raw
        else:
            entry = movies.setdefault(item["movieid"], item)
            if raw.get("progress"):
                entry["file"] = kodi_media_file(raw, False, entry["_poster"], entry["_fanart"],
                                                id=item["movieid"], progress=raw["progress"])

    for tab in (6, 7, 5, 8):
        if tab not in trakt_list_mem and (tab == 8 or get_trakt_session()):
            build_trakt_list(tab, False)
        for raw in (trakt_list_mem.get(tab) or {}).get("items") or []:
            add(raw, bool(raw.get("series")))
    for index in (4, 0, 1, 2, 3):
        for raw, is_series in csfd_list(index):
            add(raw, is_series)
    return list(movies.values()), list(shows.values())


kodi_catalog_lock = threading.Lock()
kodi_catalogs = None
kodi_catalog_inflight = {}
CATALOG_TTL = 86400


def load_kodi_catalogs_locked():
    global kodi_catalogs
    if kodi_catalogs is None:
        kodi_catalogs = read_json_file("kodi_catalogs.json", {})
    return kodi_catalogs


def get_kodi_catalogs():
    with kodi_catalog_lock:
        return load_kodi_catalogs_locked().copy()


def trakt_show_ids(raw):
    ids = clean_ids(raw.get("traktIds"))
    if ids.get("trakt") or ids.get("slug"):
        return ids
    year = str(raw.get("y") or "")
    titles = [s for s in (raw.get("origTitle") or raw.get("alt"), raw.get("n")) if s]
    expected = {norm_key(s) for s in titles}
    for title in dict.fromkeys(titles):
        query = urllib.parse.urlencode({"query": title, "limit": 10})
        status, rows = trakt_api_json(f"/search/show?{query}", timeout=6)
        if status != 200 or not isinstance(rows, list):
            continue
        matches, alternatives = {}, []
        for row in rows:
            candidate = row.get("show") or {}
            candidate_ids = clean_ids(candidate.get("ids"))
            if candidate_ids.get("trakt") and (not year or str(candidate.get("year")) == year):
                if norm_key(candidate.get("title")) in expected:
                    matches[candidate_ids["trakt"]] = candidate_ids
                elif year:
                    alternatives.append(candidate_ids)
        if len(matches) == 1:
            return next(iter(matches.values()))
        if not matches and len(alternatives) == 1:
            candidate_ids = alternatives[0]
            translation = lookup_cs_translation("show", candidate_ids) or {}
            if norm_key(translation.get("title")) in expected:
                return candidate_ids
    return {}


def fetch_kodi_catalog(show):
    key = str(show["tvshowid"])
    with kodi_catalog_lock:
        cached = load_kodi_catalogs_locked().get(key) or {}
        now = time.time()
        if cached and now - cached["at"] < cached.get("ttl", CATALOG_TTL):
            return cached
        pending = kodi_catalog_inflight.get(key)
        leader = pending is None
        if leader:
            pending = kodi_catalog_inflight[key] = Future()

    if not leader:
        return pending.result()
    try:
        entry = refresh_kodi_catalog(show, key, cached, now)
    except Exception as exc:
        pending.set_exception(exc)
        raise
    else:
        pending.set_result(entry)
        return entry
    finally:
        with kodi_catalog_lock:
            kodi_catalog_inflight.pop(key, None)


def refresh_kodi_catalog(show, key, cached, now):
    raw = show["_raw"]
    ids = cached.get("ids") or trakt_show_ids(raw)
    tid = ids.get("trakt") or ids.get("slug")
    seasons = []
    refreshed = False
    if tid:
        status, data = trakt_api_json(f"/shows/{urllib.parse.quote(str(tid), safe='')}/seasons?extended=full,episodes", timeout=8)
        if status == 200 and isinstance(data, list):
            refreshed = True
            for row in data:
                if not isinstance(row, dict):
                    refreshed = False
                    continue
                number = row.get("number")
                if type(number) is not int or number < 0:
                    refreshed = False
                    continue
                episode_data = row.get("episodes")
                if not isinstance(episode_data, list):
                    refreshed = False
                    continue
                title = row.get("title")
                if title is not None and not isinstance(title, str):
                    title = ""
                    refreshed = False
                eps = []
                for ep in episode_data:
                    if not isinstance(ep, dict):
                        refreshed = False
                        continue
                    if type(ep.get("number")) is not int or ep["number"] < 1:
                        refreshed = False
                        continue
                    clean = {"number": ep["number"]}
                    for field in ("title", "overview", "first_aired", "rating", "runtime"):
                        value = ep.get(field)
                        if value is None:
                            continue
                        valid = (isinstance(value, str) if field in ("title", "overview", "first_aired")
                                 else type(value) is int or (type(value) is float and math.isfinite(value)))
                        if valid:
                            clean[field] = value
                        else:
                            refreshed = False
                    eps.append(clean)
                if eps:
                    seasons.append({"number": number, "title": title or "", "episodes": eps})
            if not refreshed and cached.get("seasons"):
                seasons = cached["seasons"]
        else:
            seasons = cached.get("seasons") or []
    identity = {k: raw[k] for k in ("u", "n", "origTitle", "alt", "y", "traktIds", "traktType", "i") if k in raw}
    identity.update(poster=show["_poster"], fanart=show["_fanart"], series=True)
    entry = {"at": now, "ttl": CATALOG_TTL if refreshed and seasons else 600,
             "ids": ids, "seasons": seasons, "identity": identity}
    with kodi_catalog_lock:
        if len(kodi_catalogs) >= 500 and key not in kodi_catalogs:
            del kodi_catalogs[min(kodi_catalogs, key=lambda k: kodi_catalogs[k]["at"])]
        kodi_catalogs[key] = entry
        write_json_file("kodi_catalogs.json", kodi_catalogs)
    return entry


def kodi_episode_airdate(row):
    return (row.get("first_aired") or "")[:10]


def kodi_episode(show, number, row, ids=None):
    sid = show["tvshowid"]
    ep = row["number"]
    eid = kodi_id("episode", sid, number, ep)
    title = row.get("title") or f"S{number:02d}E{ep:02d}"
    raw = dict(show["_raw"], traktIds=ids or show["_raw"].get("traktIds"))
    watch = show.get("_continue", {}).get((number, ep), {})
    if tracked_episode_numbers(raw) == (number, ep):
        watch = watch or raw
    return {
        "episodeid": eid, "label": title, "title": title,
        "tvshowid": sid, "showtitle": show["title"], "season": number, "episode": ep,
        "plot": row.get("overview") or "", "firstaired": kodi_episode_airdate(row),
        "rating": row.get("rating") or 0, "runtime": (row.get("runtime") or 0) * 60,
        "thumbnail": show["thumbnail"], "art": show["art"], "fanart": show["fanart"],
        "file": kodi_media_file(raw, True, show["_poster"], show["_fanart"],
                                id=eid, season=number, episode=ep, epTitle=title, progress=watch.get("progress")),
        "resume": {"position": 0, "total": 0}, "playcount": 0,
    }


def kodi_tracked_episodes(show):
    tracked = show.get("_continue", {})
    raw = show["_raw"]
    numbers = tracked_episode_numbers(raw)
    if not tracked and numbers:
        return {numbers: raw}
    return tracked


def kodi_season_counts(show, catalog):
    numbers = {}
    for season, episode in kodi_tracked_episodes(show):
        numbers.setdefault(season, set()).add(episode)
    for season in catalog.get("seasons", []):
        if season["episodes"]:
            numbers.setdefault(season["number"], set()).update(row["number"] for row in season["episodes"])
    return {season: len(episodes) for season, episodes in numbers.items()}


def kodi_episode_rows(show, catalog, season=-1):
    found = {}
    for (number, ep), info in kodi_tracked_episodes(show).items():
        if season in (-1, number):
            found[(number, ep)] = ({"number": ep, "title": info.get("epTitle")}, None)
    for s in catalog.get("seasons", []):
        if season not in (-1, s["number"]):
            continue
        for row in s["episodes"]:
            found[(s["number"], row["number"])] = (row, catalog["ids"])
    return [(show, key[0], *found[key]) for key in sorted(found)]


def find_kodi_episode(eid, shows):
    catalogs = get_kodi_catalogs()
    by_id = {str(s["tvshowid"]): s for s in shows}
    for sid, catalog in catalogs.items():
        for season in catalog["seasons"]:
            for row in season["episodes"]:
                if kodi_id("episode", sid, season["number"], row["number"]) != eid:
                    continue
                source = by_id.get(sid)
                if source is None and catalog.get("identity"):
                    source = kodi_media(catalog["identity"], True)
                if source:
                    return kodi_episode(source, season["number"], row, catalog["ids"])
    for sid, source in by_id.items():
        for (sn, en), tracked in source.get("_continue", {}).items():
            if kodi_id("episode", sid, sn, en) == eid:
                return kodi_episode(source, sn, {"number": en, "title": tracked.get("epTitle")})
    return None


def kodi_file_entry(item, kind, filetype="file", file=None):
    row = kodi_public(item)
    year = item.get("year")
    label = item["label"] + (f" ({year})" if year else "")
    row.update(type=kind, filetype=filetype, file=file or item["file"], label=label)
    return row


def kodi_playlist_video_file(file, label):
    row = {"file": file, "label": label or file, "type": "unknown"}
    if not file.startswith("tizen://play?"):
        return row
    cmd = resolve_share_uri(file)
    if not cmd:
        return row
    if cmd["isSeries"]:
        params = urllib.parse.parse_qs(file.partition("?")[2], keep_blank_values=True)
        season = (params.get("season") or [""])[0]
        episode = (params.get("episode") or [""])[0]
        if not (re.fullmatch(r"[0-9]{1,10}", season) and re.fullmatch(r"[0-9]{1,10}", episode)
                and int(episode) > 0):
            return row
        title = cmd["epTitle"] or f"S{int(season):02d}E{int(episode):02d}"
        row.update(type="episode", title=title, showtitle=cmd["title"], season=int(season), episode=int(episode))
    else:
        title = cmd["title"]
        row.update(type="movie", title=title, originaltitle=cmd["altTitle"] or title)
    row["label"] = label or title
    if cmd["id"]:
        row["id"] = cmd["id"]
    if re.fullmatch(r"[0-9]{1,4}", cmd["year"]):
        row["year"] = int(cmd["year"])
    poster = kodi_image_uri(cmd["poster"])
    fanart = kodi_image_uri(cmd["fanart"]) or poster
    art = {key: value for key, value in {"poster": poster, "thumb": poster or fanart, "fanart": fanart}.items() if value}
    if art:
        row.update(art=art, thumbnail=art.get("thumb", ""), fanart=fanart)
    return row


def kodi_show_directory(show):
    catalog = fetch_kodi_catalog(show)
    sid = show["tvshowid"]
    numbers = sorted(kodi_season_counts(show, catalog))
    entries = [kodi_file_entry(show, "season", "directory", f"tizen://dir/show/{sid}/{number}") |
               {"label": f"Řada {number}" if number else "Speciály", "season": number} for number in numbers]
    entries.append(kodi_file_entry(show, "unknown") | {"label": "Vyhledat celý seriál"})
    return entries


# Keep new broadcast IDs outside the old channel-number/index range. Kodi IDs are signed 32-bit.
BROADCAST_ID_MIN = 1 << 30
broadcast_index_lock = threading.Lock()
broadcast_index_snapshot = None


def broadcast_id(channel, programme):
    return BROADCAST_ID_MIN | (kodi_id("iptv-broadcast", channel["key"], *programme[:3]) & (BROADCAST_ID_MIN - 1))


def find_lan_broadcast(bid):
    global broadcast_index_snapshot
    if type(bid) is not int or not BROADCAST_ID_MIN <= bid < BROADCAST_ID_MIN * 2:
        return None
    guide = load_lan_epg()
    if not guide:
        return None
    # Name and playlist order can change without affecting the broadcast IDs.
    channels, assignments = {}, {}
    for channel in load_pvr_channels():
        ref = (channel["key"], channel.get("epg"), channel.get("id"), channel.get("base"))
        channels[ref] = channel
        assignments[ref] = assignments.get(ref, 0) + 1
    with broadcast_index_lock:
        cached = broadcast_index_snapshot
        if cached is None or cached[0] is not guide or cached[1] != assignments:
            index = {}
            for ref, channel in channels.items():
                for programme in lan_channel_programmes(channel, guide):
                    identifier = broadcast_id(channel, programme)
                    # A collision must not select another station.
                    index[identifier] = None if assignments[ref] > 1 or identifier in index else (ref, programme)
            cached = broadcast_index_snapshot = (guide, assignments, index)
        match = cached[2].get(bid)
    if match:
        ref, programme = match
        return channels[ref], programme
    return None


def make_broadcast(channel, p, now):
    dur = max(1, p[1] - p[0])
    elapsed = max(0, min(dur, now - p[0])) if p[0] <= now else 0
    pct = round(elapsed * 100.0 / dur, 2) if p[0] <= now < p[1] else (100.0 if p[1] <= now else 0.0)
    return {
        "broadcastid": broadcast_id(channel, p),
        "label": p[2],
        "title": p[2],
        "episodename": p[3] if len(p) > 3 else "",
        "plot": "",
        "plotoutline": "",
        "starttime": time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(p[0])),
        "endtime": time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(p[1])),
        "runtime": max(1, int(round(dur / 60.0))),
        "progress": int(elapsed),
        "progresspercentage": pct,
        "isactive": bool(p[0] <= now < p[1]),
        "isplayable": bool(p[0] <= now < p[1]),
        "wasactive": bool(p[1] <= now),
    }


def kodi_time_obj(sec):
    sec = max(0, int(sec or 0))
    return {"hours": sec // 3600, "minutes": (sec % 3600) // 60, "seconds": sec % 60, "milliseconds": 0}


def tube_audio_selection(item, *, cached_only=False):
    if not tubehaus.catalog.enabled:
        return []
    if "songid" in item:
        cached, source_album = tubehaus.catalog.song_cache_status(item["songid"])
        if cached:
            return [cached]
        if source_album is not None:
            item = dict(item, albumid=source_album)
    albums = tubehaus.pick_albums(item, tubehaus.catalog.albums(cached_only=cached_only))
    if "songid" in item:
        for album in albums:
            for song in tubehaus.music_rows([album], kodi_image_uri, cached_only=cached_only):
                if song["songid"] == item["songid"]:
                    return [song]
        return []
    return tubehaus.music_rows(albums, kodi_image_uri, cached_only=cached_only)


def tube_music_genre_matches(filters):
    return (all(key not in filters or filters[key] == tubehaus.MUSIC_GENRE_ID for key in ("genreid", "songgenreid"))
            and all(key not in filters or tubehaus.same_music_name(filters[key], tubehaus.MUSIC_GENRE)
                    for key in ("genre", "songgenre")))


def tube_artist_object(artistid, name, cover):
    return {"artistid": artistid, "label": name, "artist": name, "thumbnail": cover,
            "art": {"thumb": cover} if cover else {}, "genre": [tubehaus.MUSIC_GENRE]}


def tube_audio_library(method, params, *, cached_only=False):
    supported = {
        "AudioLibrary.GetAlbums", "AudioLibrary.GetArtists", "AudioLibrary.GetSongs",
        "AudioLibrary.GetAlbumDetails", "AudioLibrary.GetSongDetails", "AudioLibrary.GetArtistDetails",
        "AudioLibrary.GetGenres", "AudioLibrary.GetRecentlyAddedAlbums", "AudioLibrary.GetRecentlyAddedSongs",
    }
    if method not in supported:
        return None
    if method == "AudioLibrary.GetGenres":
        return kodi_page("genres", [{"genreid": tubehaus.MUSIC_GENRE_ID, "label": tubehaus.MUSIC_GENRE,
                                     "title": tubehaus.MUSIC_GENRE}], params)
    if method == "AudioLibrary.GetSongDetails":
        if not params.get("songid"):
            return None
        songs = tube_audio_selection(params, cached_only=cached_only)
        tubehaus.catalog.fill_song_titles(songs, budget=0 if cached_only else 1)
        tubehaus.catalog.remember_songs(songs)
        return {"songdetails": songs[0]} if songs else None
    filters = params.get("filter")
    filters = filters if isinstance(filters, dict) else {}
    collection = {
        "AudioLibrary.GetAlbums": "albums", "AudioLibrary.GetRecentlyAddedAlbums": "albums",
        "AudioLibrary.GetSongs": "songs", "AudioLibrary.GetRecentlyAddedSongs": "songs",
        "AudioLibrary.GetArtists": "artists",
    }.get(method)
    if collection and not tube_music_genre_matches(filters):
        return kodi_page(collection, [], params)
    artistid, artist_name = filters.get("artistid"), filters.get("artist")
    artist_scoped = artistid is not None or artist_name is not None

    def artist_matches(aid, name):
        return ((artistid is None or aid == artistid) and
                (artist_name is None or tubehaus.same_music_name(artist_name, name)))

    if collection == "artists" and "songid" in filters:
        songid = filters["songid"]
        songs = tube_audio_selection({"songid": songid}, cached_only=cached_only) if type(songid) is int and songid > 0 else []
        rows = [tube_artist_object(song["artistid"][0], song["artist"][0], song["thumbnail"])
                for song in songs if artist_matches(song["artistid"][0], song["artist"][0])]
        return kodi_page("artists", rows, params)

    albums = tubehaus.pick_albums(params, tubehaus.catalog.albums(cached_only=cached_only))
    if method == "AudioLibrary.GetAlbumDetails":
        return {"albumdetails": tubehaus.album_object(albums[0], kodi_image_uri)} if albums and params.get("albumid") else None
    if method in ("AudioLibrary.GetAlbums", "AudioLibrary.GetRecentlyAddedAlbums"):
        if artist_scoped:
            matching = {album["albumid"] for album, track, _ in tubehaus.music_tracks(albums, cached_only=cached_only)
                        if artist_matches(tubehaus.track_artist_id(track), track["artist"] or "TubeHaus")}
            albums = [album for album in albums if album["albumid"] in matching]
        rows = [tubehaus.album_object(a, kodi_image_uri) for a in albums]
        return kodi_page("albums", tubehaus.ordered(rows, params, tie_key=lambda row: row["albumid"]), params)
    if method in ("AudioLibrary.GetSongs", "AudioLibrary.GetRecentlyAddedSongs"):
        sort = params.get("sort") or {}
        if method == "AudioLibrary.GetSongs" and sort.get("method") in (None, "none") and len(albums) > 1:
            # Paged scans keep album order even when playlist edits or listening history reorder the sources.
            source_order = {"playlist": 0, "likes": 1, "recent": 2, "album": 3, "mix": 4}
            albums = sorted(albums, key=lambda album: (source_order[album.get("source", "playlist")], album["albumid"]))
        tracks = [track for track in tubehaus.music_tracks(albums, cached_only=cached_only)
                  if not artist_scoped or artist_matches(tubehaus.track_artist_id(track[1]), track[1]["artist"] or "TubeHaus")]
        page = kodi_page("songs", tubehaus.ordered(tracks, params, tubehaus.track_value,
                                                   tie_key=tubehaus.track_sort_identity), params,
                         render=lambda track: tubehaus.song_object(*track, kodi_image_uri))
        songs = page["songs"]
        # Keep full Yatse sync bounded; only short pages may fetch up to two missing names.
        tubehaus.catalog.fill_song_titles(songs, budget=2 if not cached_only and len(songs) <= 12 else 0)
        tubehaus.catalog.remember_songs(songs)
        return page
    artists = {}
    for _, track, _ in tubehaus.music_tracks(albums, cached_only=cached_only):
        aid = tubehaus.track_artist_id(track)
        artist = track["artist"] or "TubeHaus"
        if aid not in artists and artist_matches(aid, artist):
            artists[aid] = {"artistid": aid, "label": artist, "artist": artist, "sourceThumb": track["thumb"]}

    def render_artist(row):
        return tube_artist_object(row["artistid"], row["artist"], kodi_image_uri(row["sourceThumb"]))

    if method == "AudioLibrary.GetArtistDetails":
        detail = artists.get(params.get("artistid"))
        if not detail and cached_only:
            raise tubehaus.Unavailable("Artist may not be in cached catalog")
        return {"artistdetails": render_artist(detail)} if detail else None
    rows = tubehaus.ordered(list(artists.values()), params, tie_key=lambda row: row["artistid"])
    return kodi_page("artists", rows, params, render=render_artist)


def open_playlist_snapshot(req):
    if not isinstance(req, dict) or req.get("method") != "Player.Open":
        return None
    params = req.get("params")
    item = params.get("item") if isinstance(params, dict) else None
    if not isinstance(item, dict) or type(item.get("playlistid")) is not int or item["playlistid"] not in (0, 1):
        return None
    with playlist_lock:
        return (kodi_audio_playlist if item["playlistid"] == 0 else kodi_playlist)[:]


def uses_tubehaus(req, open_playlist):
    if not isinstance(req, dict) or not tubehaus.catalog.enabled:
        return False
    method = req.get("method")
    params = req.get("params") or {}
    if not isinstance(method, str) or not isinstance(params, dict):
        return False
    if method.startswith("AudioLibrary."):
        return tubehaus.YATSE_MUSIC
    if method == "TubeHaus.GetQueueBlock":
        return True
    if method == "Files.GetDirectory":
        return str(params.get("directory") or "").startswith(tubehaus.ROOT + "/")
    if method in ("Playlist.Add", "Playlist.Insert"):
        return params.get("playlistid") == 0
    if method == "Player.Open":
        item = params.get("item") or {}
        if not isinstance(item, dict):
            return False
        if item.get("playlistid") == 1 and open_playlist:
            position = item.get("position", 0)
            if type(position) is int and 0 <= position < len(open_playlist):
                return open_playlist[position]["file"].startswith(tubehaus.PLAY_ROOT + "/")
        return (
            item.get("playlistid") == 0 or "songid" in item or "albumid" in item or
            str(item.get("file") or "").startswith((tubehaus.PLAY_ROOT + "/", tubehaus.ROOT + "/")) or
            str(item.get("path") or "").startswith(tubehaus.ROOT + "/"))
    return False


def tube_cache_safe(req, open_playlist):
    method = req.get("method")
    if method in ("AudioLibrary.GetAlbums", "AudioLibrary.GetRecentlyAddedAlbums", "AudioLibrary.GetAlbumDetails",
                  "AudioLibrary.GetSongs", "AudioLibrary.GetRecentlyAddedSongs",
                  "AudioLibrary.GetArtists", "AudioLibrary.GetArtistDetails", "AudioLibrary.GetGenres",
                  "Files.GetDirectory", "TubeHaus.GetQueueBlock"):
        return True
    params = req.get("params") or {}
    if method in ("Playlist.Add", "Playlist.Insert"):
        items = params.get("item") or {}
        items = items if isinstance(items, list) else [items]
        return all(not isinstance(item, dict) or "songid" in item or "albumid" in item or
                   not ("movieid" in item or "episodeid" in item) for item in items)
    if method != "Player.Open":
        return False
    item = params.get("item") or {}
    if not isinstance(item, dict):
        return False
    if isinstance(item.get("file"), str):
        return item["file"].startswith((tubehaus.ROOT + "/", tubehaus.PLAY_ROOT + "/"))
    if isinstance(item.get("path"), str) and item["path"].startswith(tubehaus.ROOT + "/"):
        return True
    if "broadcastid" in item or "channelid" in item:
        return False
    if "albumid" in item or "songid" in item:
        return True
    if any(key in item for key in ("movieid", "episodeid", "tvshowid")):
        return False
    position = item.get("position", 0)
    if open_playlist is None or type(position) is not int or not 0 <= position < len(open_playlist):
        return False
    kind = {0: "music", 1: "video"}.get(item.get("playlistid"))
    return bool(kind and open_playlist[position].get("file", "").startswith(tubehaus.PLAY_ROOT + "/" + kind + "/"))


def tube_rpc_error(req, message):
    return {"jsonrpc": "2.0", "id": req.get("id"), "error": {"code": -32100, "message": message}}


PLAYBACK_READS = (
    "JSONRPC.Ping", "Application.GetProperties", "Player.GetActivePlayers",
    "Player.GetProperties", "Player.GetItem", "Playlist.GetProperties", "Playlist.GetItems",
    "XBMC.GetInfoBooleans", "XBMC.GetInfoLabels",
)


def handle_jsonrpc_batch(requests):
    # A heartbeat or expiry between reads must not change the player midway through a poll.
    # Leave mixed batches on the usual dispatch path so controls see live state.
    if requests and all(isinstance(req, dict) and req.get("method") in PLAYBACK_READS for req in requests):
        state = tv_state_snapshot()
        playlist_views = {}
        programme_lookup = None
        if state.get("page") == "iptv" and state.get("playing"):
            programme_time = time.time()
            programme = None

            def programme_lookup(channel):
                nonlocal programme
                if programme is None:
                    # This state snapshot has one active channel. Reuse its guide result
                    # even if the guide file is replaced while the batch is running.
                    programme = lan_programme_now(channel, programme_time)
                return programme

        return [_handle_jsonrpc_one(req, None, playback_state=state, programme_lookup=programme_lookup,
                                    playlist_views=playlist_views)
                for req in requests]
    return [handle_jsonrpc_one(req) for req in requests]


def handle_jsonrpc_one(req):
    result = _dispatch_jsonrpc_one(req)
    method = req.get("method") if isinstance(req, dict) else None
    if isinstance(method, str):
        kind = {"AudioLibrary.GetAlbums": "albums", "AudioLibrary.GetArtists": "artists",
                "AudioLibrary.GetSongs": "songs"}.get(method)
        if kind:
            tubehaus.catalog.remember_music_rpc(kind, result)
        params = req.get("params") or {}
        if tubehaus.catalog.enabled and isinstance(params, dict):
            if method == "AudioLibrary.GetSongs":
                tubehaus.catalog.trace_music_page("library", params, result)
            elif method == "AudioLibrary.GetRecentlyAddedSongs":
                tubehaus.catalog.trace_music_page("recent", params, result)
            elif method == "Playlist.GetItems" and type(params.get("playlistid")) is int and params["playlistid"] == 0:
                tubehaus.catalog.trace_music_page("queue", params, result)
            elif method == "Files.GetDirectory" and isinstance(params.get("directory"), str) and (
                    params["directory"] == tubehaus.ROOT + "/music" or
                    params["directory"].startswith(tubehaus.ROOT + "/music/")):
                tubehaus.catalog.trace_music_page("files", params, result)
    return result


def _dispatch_jsonrpc_one(req):
    intent = None
    if isinstance(req, dict) and req.get("method") == "Player.Open":
        params = req.get("params")
        item = params.get("item") if isinstance(params, dict) else None
        ticket = params.get("tizenOpenTicket") if isinstance(params, dict) else None
        if isinstance(item, dict) and isinstance(item.get("file"), str):
            valid_item = bool(item["file"])
        elif isinstance(item, dict):
            valid_item = (isinstance(item.get("path"), str) and item["path"].startswith(tubehaus.ROOT + "/") or
                          any(key in item for key in ("broadcastid", "channelid", "songid", "albumid", "movieid",
                                                      "episodeid", "tvshowid", "playlistid")))
        else:
            valid_item = False
        if valid_item and ticket is not None:
            if isinstance(item.get("file"), str):
                valid_item = item["file"].startswith((tubehaus.ROOT + "/", tubehaus.PLAY_ROOT + "/"))
            elif isinstance(item.get("path"), str) and item["path"].startswith(tubehaus.ROOT + "/"):
                valid_item = True
            else:
                valid_item = any(key in item for key in ("albumid", "songid", "playlistid"))
        if (valid_item and
                (ticket is None or isinstance(ticket, str) and re.fullmatch(r"\d{1,16}-\d{1,10}", ticket))):
            intent = reserve_playback_intent()
    # Use the same queue version for the provider limit and track resolution.
    open_playlist = open_playlist_snapshot(req)
    limited = uses_tubehaus(req, open_playlist)
    if limited and not tube_rpc_slots.acquire(blocking=False):
        params = req.get("params")
        if req.get("method") == "AudioLibrary.GetSongDetails" and isinstance(params, dict):
            song_id = params.get("songid")
            if type(song_id) is int and song_id > 0:
                song = tubehaus.catalog.lookup_song(song_id)
                if song:
                    return {"jsonrpc": "2.0", "id": req.get("id"), "result": {"songdetails": song}}
        if tube_cache_safe(req, open_playlist) and tube_cached_rpc_slots.acquire(blocking=False):
            try:
                return _handle_jsonrpc_one(req, open_playlist, tube_cached_only=True, open_intent=intent)
            except tubehaus.Unavailable:
                pass
            finally:
                tube_cached_rpc_slots.release()
        return tube_rpc_error(req, "TubeHaus catalog busy")
    try:
        return _handle_jsonrpc_one(req, open_playlist, open_intent=intent)
    except tubehaus.Unavailable:
        return tube_rpc_error(req, "TubeHaus catalog unavailable")
    finally:
        if limited:
            tube_rpc_slots.release()


def resolve_external_share(uri):
    if not str(uri or "").strip().startswith(tubehaus.PLAY_ROOT + "/"):
        return resolve_share_uri(uri)
    if not tube_rpc_slots.acquire(blocking=False):
        if not tube_cached_rpc_slots.acquire(blocking=False):
            raise tubehaus.Unavailable("TubeHaus catalog busy")
        try:
            return resolve_share_uri(uri, tube_cached_only=True)
        finally:
            tube_cached_rpc_slots.release()
    try:
        return resolve_share_uri(uri)
    finally:
        tube_rpc_slots.release()


def _handle_jsonrpc_one(req, open_playlist, *, tube_cached_only=False, open_intent=None,
                        playback_state=None, programme_lookup=None, playlist_views=None):
    if not isinstance(req, dict):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}
    rid = req.get("id")
    method = req.get("method") or ""
    params = req.get("params") or {}

    def ok(result):
        return {"jsonrpc": "2.0", "id": rid, "result": result}

    def err(code, msg, data=None):
        error = {"code": code, "message": msg}
        if data is not None:
            error["data"] = data
        return {"jsonrpc": "2.0", "id": rid, "error": error}

    if not isinstance(method, str) or not isinstance(params, dict):
        return err(-32602, "Invalid params")

    if method == "JSONRPC.Ping":
        return ok("pong")
    if method == "TubeHaus.GetQueueBlock":
        queue_id, position = params.get("queueId"), params.get("position")
        saved = saved_tube_queue(queue_id)
        if (saved is None and type(position) is int and position >= 0 and isinstance(queue_id, str)
                and re.fullmatch(r"[0-9]{1,30}-[0-9]{1,20}", queue_id)):
            # Keep the existing Kodi error code while distinguishing loss of the saved session.
            return err(-32602, "Invalid or expired queue position", {"reason": "queue_expired"})
        cmd = resolve_tube_queue_block(queue_id, saved, position, cached_only=tube_cached_only)
        return ok(cmd) if cmd else err(-32602, "Invalid or expired queue position")
    if method == "JSONRPC.Version":
        return ok({"version": {"major": 13, "minor": 5, "patch": 0}})
    if method == "JSONRPC.Permission":
        return ok({k: True for k in ("controlgui", "controlnotify", "controlplayback", "controlpower", "controlpvr", "navigate", "readdata", "removedata", "updatedata", "writefile")})
    if method == "JSONRPC.Introspect":
        methods = {}
        for mname in (
            "JSONRPC.Ping", "JSONRPC.Version", "JSONRPC.Permission", "JSONRPC.Introspect",
            "Settings.GetSettingValue", "Settings.SetSettingValue",
            "Application.GetProperties", "Application.SetVolume", "Application.SetMute",
            "XBMC.GetInfoBooleans", "XBMC.GetInfoLabels", "System.GetProperties",
            "GUI.GetProperties", "GUI.ShowNotification", "GUI.ActivateWindow",
            "Input.Up", "Input.Down", "Input.Left", "Input.Right", "Input.Select",
            "Input.Back", "Input.Home", "Input.Info", "Input.ContextMenu", "Input.ShowOSD",
            "Input.ExecuteAction", "Input.ButtonEvent", "Input.SendText",
            "Player.GetActivePlayers", "Player.GetPlayers", "Player.GetProperties",
            "Player.GetItem", "Player.Open", "Player.PlayPause", "Player.Stop", "Player.Seek", "Player.GoTo", "Player.SetRepeat", "Player.SetShuffle",
            "Player.SetAudioStream", "Player.SetSubtitle",
            "Playlist.GetPlaylists", "Playlist.GetProperties", "Playlist.GetItems", "Playlist.Clear", "Playlist.Add", "Playlist.Insert",
            "Playlist.Remove", "Playlist.Swap",
            "AudioLibrary.GetAlbums", "AudioLibrary.GetSongs", "AudioLibrary.GetArtists",
            "AudioLibrary.GetAlbumDetails", "AudioLibrary.GetSongDetails", "AudioLibrary.GetArtistDetails",
            "AudioLibrary.GetGenres", "AudioLibrary.GetRecentlyAddedAlbums", "AudioLibrary.GetRecentlyAddedSongs",
            "VideoLibrary.GetMovies", "VideoLibrary.GetMovieDetails", "VideoLibrary.GetTVShows",
            "VideoLibrary.GetTVShowDetails", "VideoLibrary.GetSeasons", "VideoLibrary.GetEpisodes", "VideoLibrary.GetEpisodeDetails",
            "VideoLibrary.GetRecentlyAddedMovies", "VideoLibrary.GetRecentlyAddedEpisodes",
            "PVR.GetProperties", "PVR.GetChannelGroups", "PVR.GetChannels", "PVR.GetBroadcasts",
            "PVR.GetBroadcastDetails", "PVR.GetBroadcastIsPlayable",
            "Files.GetSources", "Files.GetDirectory", "Files.PrepareDownload",
        ):
            methods[mname] = {"type": "method", "description": mname}
        return ok({"id": "TizenER", "version": "13.5.0", "methods": methods, "types": {}})

    if method == "Settings.GetSettingValue":
        s = str(params.get("setting") or "")
        if "esenabled" in s or "esallinterfaces" in s:
            return ok({"value": True})
        if "esport" in s:
            return ok({"value": ES_ADVERTISED_PORT})
        if "webserver" in s:
            return ok({"value": True})
        return ok({"value": ""})
    if method == "Settings.SetSettingValue":
        return ok(True)

    state = tv_state_snapshot() if playback_state is None else playback_state
    audio = tv_player_id(state) == 0
    ready = bool(state.get("playing"))
    queue_session = state.get("tubeQueueSession")
    loading_session = state.get("playLoadingSession")
    iptv_connecting = state.get("iptvConnecting") is True
    has_player = ready or bool(queue_session) or bool(loading_session) or iptv_connecting
    if method == "Application.GetProperties":
        props = params.get("properties") or []
        res = {"volume": state["volume"], "muted": state["muted"], "name": "TizenER", "version": {"major": 21, "minor": 1, "revision": "20261231", "tag": "stable"}}
        return ok({k: res[k] for k in props if k in res} if props else res)

    if method in ("Application.SetVolume", "Application.SetMute"):
        key, param = ("volume", "volume") if method.endswith("Volume") else ("muted", "mute")
        try:
            return ok(queue_audio(key, params.get(param)))
        except ValueError as exc:
            return err(-32602, str(exc))

    if method == "System.GetProperties":
        return ok({"canhibernate": False, "canreboot": False, "canshutdown": False, "cansuspend": False})

    if method == "XBMC.GetInfoBooleans":
        bools = params.get("booleans") or []
        is_pa = bool(state.get("paused"))
        vals = {
            "System.ScreenSaverActive": False,
            "Player.HasMedia": has_player, "Player.HasVideo": has_player and not audio,
            "Player.HasAudio": has_player and audio,
            "Player.Playing": ready and not is_pa, "Player.Paused": ready and is_pa,
            "Pvr.IsPlayingTv": ready and state.get("page") == "iptv",
        }
        requested = {str(b).lower() for b in bools}
        if "library.hascontent(music)" in requested:
            enabled = tubehaus.catalog.enabled and tubehaus.YATSE_MUSIC
            vals["Library.HasContent(Music)"] = enabled
            tubehaus.catalog.remember_music_probe(enabled)
        if requested & {"library.hascontent(movies)", "library.hascontent(tvshows)"}:
            csfd = get_csfd_cache()
            charts = csfd.get("charts") or []
            known = [it for tab in trakt_list_mem.copy().values() for it in tab.get("items", [])]
            known.extend(csfd.get("favs") or [])
            vals["Library.HasContent(TVShows)"] = any(it.get("series") for it in known) or any(charts[1::2])
            vals["Library.HasContent(Movies)"] = any(not it.get("series") for it in known) or any(charts[::2])
        indexed = {k.lower(): v for k, v in vals.items()}
        return ok({b: indexed.get(str(b).lower(), False) for b in bools})

    if method == "XBMC.GetInfoLabels":
        labels = params.get("labels") or []
        requested = {str(label).lower() for label in labels}
        t = kodi_player_title(state)
        item = kodi_current_item(state) or {}
        if not state.get("playing") and item:
            t = item["title"]
        artist = item.get("artist") or []
        if isinstance(artist, list):
            artist = " / ".join(str(value) for value in artist if value)
        if not isinstance(artist, str):
            artist = ""
        music_cover = video_cover = ""
        if item and ("musicplayer.cover" if audio else "videoplayer.cover") in requested:
            art = kodi_playback_art(item, t, state.get("page"))
            if audio:
                music_cover = art.get("thumb", "")
            else:
                video_cover = art.get("poster") or art.get("thumb", "")
        channel = active_iptv_channel(state) if requested & {"videoplayer.cover", "player.title", "videoplayer.title"} else None
        if channel and ready and requested & {"player.title", "videoplayer.title"}:
            programme, _ = (programme_lookup or lan_programme_now)(channel)
            if programme:
                t = programme[2]
        if "videoplayer.cover" in requested:
            if channel:
                video_cover = kodi_channel_art(channel)
            elif has_iptv_item(state):
                video_cover = kodi_iptv_fallback_art(state)
        vals = {
            "system.friendlyname": "Tizen.ER TV", "player.title": t, "videoplayer.title": t,
            "videoplayer.tvshowtitle": state.get("show") or "",
            "musicplayer.title": item.get("title") or "" if audio else "",
            "musicplayer.artist": artist if audio else "",
            "musicplayer.album": item.get("album") or "" if audio else "",
            "musicplayer.cover": music_cover,
            "videoplayer.cover": video_cover,
        }
        return ok({lb: vals.get(str(lb).lower(), "") for lb in labels})

    if method == "GUI.GetProperties":
        return ok({
            "currentwindow": {"id": 10025 if state.get("page") == "play" else 10000, "label": state.get("page") or "Home"},
            "currentcontrol": {"label": ""},
            "fullscreen": bool(state.get("playing")),
            "stereoscopicmode": {"label": "Off", "mode": "off"},
        })

    if method == "GUI.ShowNotification":
        push_tv_cmd({"action": "notice", "text": str(params.get("message") or params.get("title") or "")[:120]})
        return ok("OK")

    if method == "GUI.ActivateWindow":
        win = str(params.get("window") or "").strip().lower()
        arguments = params.get("parameters")
        directory = arguments[0] if isinstance(arguments, list) and arguments else ""
        print(f"[jsonrpc] GUI.ActivateWindow win={win!r}")
        command = kodi_window_navigation(win, directory)
        if command:
            push_tv_cmd(command)
        return ok("OK")

    key_map = {
        "Input.Up": 38, "Input.Down": 40, "Input.Left": 37, "Input.Right": 39,
        "Input.Select": 13, "Input.Back": 10009, "Input.Home": 403,
        "Input.Info": 457, "Input.ContextMenu": 404, "Input.ShowOSD": 13,
    }
    if method in key_map:
        print(f"[jsonrpc] {method} -> key {key_map[method]}")
        push_tv_cmd({"action": "key", "code": key_map[method]})
        return ok("OK")

    if method == "Input.ExecuteAction":
        act = str(params.get("action") or "").strip()
        handled = dispatch_kodi_action_or_button(act)
        print(f"[jsonrpc] Input.ExecuteAction action={act!r} -> {handled}")
        return ok("OK")

    if method == "Input.ButtonEvent":
        btn = str(params.get("button") or "").strip()
        handled = dispatch_kodi_action_or_button(btn)
        print(f"[jsonrpc] Input.ButtonEvent button={btn!r} keymap={params.get('keymap')!r} -> {handled}")
        return ok("OK")

    if method == "Input.SendText":
        txt = str(params.get("text") or "").strip()[:100]
        if txt:
            if state.get("page") == "tube":
                push_tv_cmd({"action": "tube_search", "query": txt, "inputText": True})
            else:
                push_tv_cmd({"action": "search", "title": txt, "inputText": True, "altTitle": "", "year": "", "isSeries": False, "season": 0, "episode": 0})
        return ok("OK")

    active_id = 0 if audio else 1
    active_type = "audio" if audio else "video"
    transport_scope = {}
    is_transport = method in ("Player.PlayPause", "Player.Stop", "Player.Seek", "Player.GoTo")
    is_track_control = method in ("Player.SetAudioStream", "Player.SetSubtitle")
    is_player_control = is_transport or is_track_control
    if (is_player_control or method in ("Player.GetItem", "Player.GetProperties")) and "playerid" in params:
        player_id = params["playerid"]
        if type(player_id) is not int or player_id not in (0, 1):
            return err(-32602, "Invalid player ID")
        if player_id != active_id and (is_player_control or has_player):
            return err(-32100, "This player is not active")
        if is_transport:
            transport_scope["playerId"] = player_id

    if method == "Player.GetActivePlayers":
        return ok([{"playerid": active_id, "playertype": "internal", "type": active_type}] if has_player else [])

    if method == "Player.GetPlayers":
        return ok([{"name": "TizenAVPlay", "playerid": 1, "playsaudio": True, "playsvideo": True, "type": "internal"}])

    tube_modes_available = state.get("page") == "tube" and has_player
    can_repeat = tube_modes_available and state.get("tubeCanRepeat") is True
    repeat = state.get("tubeRepeat")
    if not can_repeat or repeat not in ("off", "all", "one"):
        repeat = "off"

    can_shuffle = tube_modes_available and state.get("tubeCanShuffle") is True
    mode_scope = ({"queueSession": queue_session} if queue_session else
                  {"playSession": state["playSession"]} if state.get("playSession") else {})

    if method == "Player.SetShuffle":
        mode, player_id = params.get("shuffle"), params.get("playerid")
        if (type(mode) is not bool and mode != "toggle") or type(player_id) is not int or player_id != active_id:
            return err(-32602, "Invalid player or shuffle mode")
        if not can_shuffle:
            return err(-32100, "This player does not support shuffle")
        push_tv_cmd({"action": "tube_shuffle", "mode": mode, **mode_scope})
        return ok("OK")

    if method == "Player.SetRepeat":
        mode, player_id = params.get("repeat"), params.get("playerid")
        if mode not in ("off", "all", "one", "cycle") or type(player_id) is not int or player_id != active_id:
            return err(-32602, "Invalid player or repeat mode")
        if not can_repeat:
            return err(-32100, "This player does not support repeat")
        push_tv_cmd({"action": "tube_repeat", "mode": mode, **mode_scope})
        return ok("OK")

    if method == "Player.GetProperties":
        if queue_session and not ready:
            # Use metadata for the pending item only; the reported playback clock may be stale.
            duration = (kodi_current_item(state) or {}).get("duration")
            t, d = 0, duration if type(duration) in (int, float) and 0 < duration <= 604800 else 0
        elif iptv_connecting:
            t, d = 0, 0
        else:
            t, d = float(state.get("time") or 0), float(state.get("duration") or 0)
        props = params.get("properties")
        if ready and (not props or any(prop in props for prop in ("time", "totaltime", "percentage"))):
            channel = active_iptv_channel(state)
            if channel:
                programme, now = (programme_lookup or lan_programme_now)(channel)
                if programme:
                    t, d = now - programme[0], programme[1] - programme[0]
        pct = (t * 100.0 / d) if d > 0 else 0.0
        result = {
            "audiostreams": [], "canrepeat": bool(can_repeat),
            "canseek": d > 0 and state.get("page") in ("play", "tube") and bool(state.get("playing")), "canshuffle": bool(can_shuffle),
            "currentaudiostream": {}, "currentsubtitle": {}, "partymode": False,
            "percentage": round(pct, 2), "playlistid": active_id, "position": state.get("position", 0), "repeat": repeat, "shuffled": bool(can_shuffle and state.get("tubeShuffled") is True),
            "speed": 0 if state.get("paused") else (1 if state.get("playing") or loading_session else 0),
            "subtitleenabled": False, "subtitles": [],
            "time": kodi_time_obj(t), "totaltime": kodi_time_obj(d), "type": active_type,
        }
        tracks = state.get("tracks")
        if state.get("playing") and isinstance(tracks, dict):
            result.update({k: tracks[k] for k in ("audiostreams", "currentaudiostream", "subtitles",
                                                  "currentsubtitle", "subtitleenabled") if k in tracks})
        return ok({k: result[k] for k in props if k in result} if props else result)

    if is_track_control:
        is_audio = method == "Player.SetAudioStream"
        tracks = state.get("tracks") or {}
        streams = tracks.get("audiostreams" if is_audio else "subtitles") or []
        if not state.get("playing") or not streams:
            return err(-32100, "No selectable tracks")
        value = params.get("stream" if is_audio else "subtitle")
        command = {"action": "track", "kind": "audio" if is_audio else "subtitle"}
        if "playerid" in params:
            command["playerId"] = active_id
        if state.get("playSession"):
            command["playSession"] = state["playSession"]
        session = state.get("trackSession")
        if isinstance(session, str) and re.fullmatch(r"[0-9]{1,17}-[0-9]{1,10}", session):
            command["trackSession"] = session
        indices = [s["index"] for s in streams]
        if not is_audio and value in ("on", "off"):
            command["enabled"] = value == "on"
        else:
            if value in ("previous", "next"):
                if "trackSession" in command:
                    command["step"] = value
                current = tracks.get("currentaudiostream" if is_audio else "currentsubtitle") or {}
                idx = indices.index(current["index"]) if current.get("index") in indices else -1
                value = indices[(idx + (1 if value == "next" else -1)) % len(indices)] if idx >= 0 else indices[0]
            if type(value) is not int or value not in indices:
                return err(-32602, "Invalid track index")
            command["index"] = value
            if not is_audio and params.get("enable") is True:
                command["enabled"] = True
        push_tv_cmd(command)
        return ok("OK")

    if method == "Player.GetItem":
        return ok({"item": kodi_playing_item(state, programme_lookup)})

    if method == "Player.PlayPause":
        play = params.get("play", "toggle")
        if play != "toggle" and type(play) is not bool:
            return err(-32602, "Invalid play mode")
        speed = queue_play_pause(play, transport_scope)
        return err(-32100, "This player is not active") if speed is None else ok({"speed": speed})

    if method == "Player.Stop":
        with tv_cond:
            push_tv_cmd({"action": "key", "code": 413, **stop_scope(state), **transport_scope})
        return ok("OK")

    if method == "Player.Seek":
        val = params.get("value")
        step = val.get("step") if isinstance(val, dict) else val
        jumps = {"smallforward": 60, "smallbackward": -60, "bigforward": 300, "bigbackward": -300}
        if isinstance(step, str) and step in jumps:
            cmd = {"action": "seek_delta", "sec": jumps[step]}
        elif isinstance(val, dict) and type(val.get("seconds")) is int:
            cmd = {"action": "seek_delta", "sec": val["seconds"]}
        elif isinstance(val, dict) and isinstance(val.get("time"), dict):
            tm = val["time"]
            unit = (("hours", 3600), ("minutes", 60), ("seconds", 1), ("milliseconds", .001))
            if any(type(tm.get(key, 0)) is not int for key, _ in unit):
                return err(-32602, "Invalid seek time")
            target = sum(tm.get(key, 0) * factor for key, factor in unit)
            cmd = {"action": "seek_sec", "sec": target}
        else:
            pct = val.get("percentage") if isinstance(val, dict) else val
            if type(pct) not in (int, float) or not 0 <= pct <= 100:
                return err(-32602, "Invalid seek position")
            cmd = {"action": "seek_pct", "pct": pct}
        seek_result = queue_seek(cmd, transport_scope)
        if seek_result is None:
            return err(-32100, "This player is not seekable")
        target, duration = seek_result
        return ok({"percentage": round(target * 100.0 / duration, 2), "time": kodi_time_obj(target),
                   "totaltime": kodi_time_obj(duration)})

    if method == "Player.GoTo":
        to = params.get("to")
        queue_scope = {"queueSession": queue_session} if queue_session else {}
        if state.get("page") == "tube" and to in ("next", "previous"):
            push_tv_cmd({"action": "tube_step", "delta": 1 if to == "next" else -1, **queue_scope, **transport_scope})
        elif state.get("page") == "tube" and type(to) is int and to >= 0:
            queue_id = state.get("queueId")
            if queue_id:
                saved = saved_tube_queue(queue_id)
                if not saved or not 0 <= to < len(saved[0]):
                    return err(-32602, "Invalid or expired queue position")
                current = state.get("position", 0)
                if state.get("tubeQueueJump") is True:
                    push_tv_cmd({"action": "tube_step", "position": to, "queueId": queue_id, **queue_scope, **transport_scope})
                elif type(current) is not int or to // tubehaus.MAX_QUEUE != current // tubehaus.MAX_QUEUE:
                    acquired = tube_rpc_slots.acquire(blocking=False)
                    if not acquired and not tube_cached_rpc_slots.acquire(blocking=False):
                        return err(-32100, "TubeHaus catalog busy")
                    try:
                        cmd = resolve_tube_queue_block(queue_id, saved, to, cached_only=not acquired)
                    except tubehaus.Unavailable:
                        return err(-32100, "TubeHaus catalog unavailable" if acquired else "TubeHaus catalog busy")
                    finally:
                        (tube_rpc_slots if acquired else tube_cached_rpc_slots).release()
                    if cmd is None:
                        return err(-32602, "Queue item unavailable")
                    push_tv_cmd({**cmd, **queue_scope, **transport_scope})
                else:
                    push_tv_cmd({"action": "tube_step", "position": to, "queueId": queue_id, **queue_scope, **transport_scope})
            else:
                push_tv_cmd({"action": "tube_step", "position": to, **queue_scope, **transport_scope})
        elif to == "next":
            push_tv_cmd({"action": "key", "code": 39, **transport_scope})
        elif to == "previous":
            push_tv_cmd({"action": "key", "code": 37, **transport_scope})
        return ok("OK")

    if method == "Player.Open":
        item = params.get("item") or {}
        if not isinstance(item, dict):
            return err(-32602, "Invalid player item")
        ticket = params.get("tizenOpenTicket")
        if ticket is not None and (not isinstance(ticket, str) or not re.fullmatch(r"\d{1,16}-\d{1,10}", ticket)):
            return err(-32602, "Invalid local selection ticket")
        cmd, queue_files = None, None
        if isinstance(item.get("file"), str):
            file = item["file"]
            cmd = (tubehaus.play_folder(file, cached_only=tube_cached_only) if file.startswith(tubehaus.ROOT + "/") else
                   resolve_share_uri(file, capture_tube_queue=True, tube_cached_only=tube_cached_only))
        elif isinstance(item.get("path"), str) and item["path"].startswith(tubehaus.ROOT + "/"):
            cmd = tubehaus.play_folder(item["path"], cached_only=tube_cached_only)
        elif "broadcastid" in item:
            selected = find_lan_broadcast(item["broadcastid"])
            if not selected:
                return err(-32602, "Unknown or expired broadcast")
            channel, programme = selected
            if not programme[0] <= time.time() < programme[1]:
                return err(-32602, "Only live broadcasts are playable")
            cmd = channel_tune_command(channel)
        elif "channelid" in item:
            cid = int(item["channelid"])
            for c in load_pvr_channels():
                if pvr_channel_id(c) == cid:
                    cmd = channel_tune_command(c)
                    break
        elif "albumid" in item or "songid" in item:
            songs = tube_audio_selection(item, cached_only=tube_cached_only)
            if songs:
                cmd = resolve_share_uri(songs[0]["file"], capture_tube_queue=True, tube_cached_only=tube_cached_only)
        elif "movieid" in item:
            movies, _ = build_kodi_library_items()
            mid = int(item["movieid"])
            for m in movies:
                if m["movieid"] == mid:
                    cmd = resolve_share_uri(m["file"])
                    if cmd:
                        cmd.update(plot=m.get("plot", ""), genre=m.get("genre", []), rating=(m.get("rating") or 0) * 10)
                    break
        elif "episodeid" in item or "tvshowid" in item:
            _, shows = build_kodi_library_items()
            if "episodeid" in item:
                selected = find_kodi_episode(int(item["episodeid"]), shows)
            else:
                selected = next((s for s in shows if s["tvshowid"] == int(item["tvshowid"])), None)
            if selected:
                cmd = resolve_share_uri(selected["file"])
                if cmd:
                    cmd.update(plot=selected.get("plot", ""), genre=selected.get("genre", []),
                               rating=(selected.get("rating") or 0) * 10)
        elif "playlistid" in item:
            if open_playlist is None:
                return err(-32602, "Invalid playlist")
            pos = item.get("position", 0)
            if type(pos) is not int or not 0 <= pos < len(open_playlist):
                return err(-32602, "Invalid playlist position")
            playlist = open_playlist
            if item.get("playlistid") == 0:
                queue_files = tuple(row["file"] for row in playlist)
                cmd = tubehaus.play_queue(queue_files, pos, cached_only=tube_cached_only)
            elif playlist[pos].get("file", "").startswith(tubehaus.PLAY_ROOT + "/video/"):
                queue_files = tuple(row["file"] for row in playlist)
                cmd = tubehaus.play_queue(queue_files, pos, kind="video", cached_only=tube_cached_only)
            else:
                cmd = resolve_share_uri(playlist[pos].get("file") or "")
        if not cmd:
            return err(-32602, "Unknown library item")
        if ticket is not None:
            if cmd.get("action") != "tube_play":
                return err(-32602, "Invalid local selection ticket")
            cmd["openTicket"] = ticket
        source_files = cmd.pop("_queueFiles", None)
        prepared = cmd.pop("_queueRows", ())
        queue_files = queue_files or source_files
        if cmd["action"] == "search":
            resume = (params.get("options") or {}).get("resume")
            if resume is False:
                cmd["progress"] = 0
            elif type(resume) in (float, int) and 0 <= resume <= 100:
                cmd["progress"] = resume
        with tv_cond:
            if open_intent is not None and open_intent != playback_intent:
                return err(-32100, "Playback selection superseded")
            if queue_files:
                start_tube_queue(cmd, queue_files, prepared, open_playlist)
            else:
                push_tv_cmd(cmd)
        return ok("OK")

    if method == "Playlist.GetPlaylists":
        return ok([{"playlistid": 0, "type": "audio"}, {"playlistid": 1, "type": "video"}])
    playlistid = params.get("playlistid", 1)
    if method in ("Playlist.Clear", "Playlist.Add", "Playlist.Insert", "Playlist.Remove", "Playlist.Swap",
                  "Playlist.GetProperties", "Playlist.GetItems") and (type(playlistid) is not int or playlistid not in (0, 1)):
        return err(-32602, "Invalid playlist")
    playlist = kodi_audio_playlist if playlistid == 0 else kodi_playlist
    if method == "Playlist.Clear":
        with playlist_lock:
            playlist.clear()
        return ok("OK")
    if method in ("Playlist.Remove", "Playlist.Swap"):
        remove = method == "Playlist.Remove"
        positions = [params.get("position")] if remove else [params.get("position1"), params.get("position2")]
        with playlist_lock:
            if any(type(pos) is not int or not 0 <= pos < len(playlist) for pos in positions):
                return err(-32602, "Invalid playlist position")
            if remove:
                del playlist[positions[0]]
            else:
                first, second = positions
                playlist[first], playlist[second] = playlist[second], playlist[first]
        return ok("OK")
    if method in ("Playlist.Add", "Playlist.Insert"):
        items = params.get("item") or {}
        items = items if isinstance(items, list) else [items]
        library = None
        entries = []
        for item in items:
            if not isinstance(item, dict):
                return err(-32602, "Invalid playlist item")
            library_kind = None
            if "songid" in item or "albumid" in item:
                if playlist is not kodi_audio_playlist:
                    return err(-32602, "Unknown playlist item")
                songs = tube_audio_selection(item, cached_only=tube_cached_only)
                if not songs:
                    return err(-32602, "Unknown playlist item")
                entries.extend({"file": song["file"], "label": song["label"], "type": "song",
                                "id": song["songid"]} for song in songs)
                continue
            if "movieid" in item or "episodeid" in item:
                if library is None:
                    library = build_kodi_library_items()
                if "movieid" in item:
                    library_kind = "movie"
                    item = next((m for m in library[0] if m["movieid"] == item["movieid"]), {})
                else:
                    library_kind = "episode"
                    item = find_kodi_episode(item["episodeid"], library[1]) or {}
            if not isinstance(item.get("file"), str) or not item["file"]:
                return err(-32602, "Unknown playlist item")
            if playlist is kodi_audio_playlist and not item["file"].startswith(tubehaus.PLAY_ROOT + "/music/"):
                return err(-32602, "Unknown playlist item")
            if library_kind:
                # Keep the library snapshot for queue display without reloading it on each read.
                entry = kodi_public(item)
                entry.update(type=library_kind, id=item[library_kind + "id"], label=item.get("label") or item["file"])
                entries.append(entry)
                continue
            item_type = ("song" if playlist is kodi_audio_playlist else
                         "musicvideo" if item["file"].startswith(tubehaus.PLAY_ROOT + "/video/") else "unknown")
            if playlist is kodi_playlist and item_type == "unknown":
                entries.append(kodi_playlist_video_file(item["file"], item.get("label")))
            else:
                entries.append({"file": item["file"], "label": item.get("label") or item["file"], "type": item_type})
        with playlist_lock:
            if method == "Playlist.Insert":
                pos = params.get("position", 0)
                if type(pos) is not int or not 0 <= pos <= len(playlist):
                    return err(-32602, "Invalid playlist position")
                playlist[pos:pos] = entries
            else:
                playlist.extend(entries)
        return ok("OK")
    if method in ("Playlist.GetProperties", "Playlist.GetItems"):
        view = playlist_views.get(playlistid) if playlist_views is not None else None
        if view is None:
            with playlist_lock:
                entries = playlist[:]
            view = kodi_playlist_rows(state, playlistid, entries)
            # Reuse both the editable list and the captured TubeHaus queue metadata.
            if playlist_views is not None:
                playlist_views[playlistid] = view
        items, render = view
        if method == "Playlist.GetProperties":
            values = {"size": len(items), "type": "audio" if playlistid == 0 else "video"}
            props = params.get("properties")
            return ok({key: values[key] for key in props if key in values} if isinstance(props, list) else values)
        return ok(kodi_page("items", items, params, render=render or (lambda item: {"type": "unknown"} | item)))

    if method.startswith("AudioLibrary.") and not tubehaus.YATSE_MUSIC:
        key = {"GetAlbums": "albums", "GetRecentlyAddedAlbums": "albums", "GetSongs": "songs",
               "GetRecentlyAddedSongs": "songs", "GetArtists": "artists", "GetGenres": "genres"}.get(method.split(".")[1])
        if key:
            return ok(kodi_page(key, [], params))
    if method.startswith("AudioLibrary.") and tubehaus.catalog.enabled and tubehaus.YATSE_MUSIC:
        result = tube_audio_library(method, params, cached_only=tube_cached_only)
        if result is not None:
            return ok(result)
        if method in ("AudioLibrary.GetAlbumDetails", "AudioLibrary.GetSongDetails", "AudioLibrary.GetArtistDetails"):
            return err(-32602, "Unknown audio item")

    if method in ("VideoLibrary.GetMovies", "VideoLibrary.GetRecentlyAddedMovies"):
        movies, _ = build_kodi_library_items()
        return ok(kodi_page("movies", [kodi_public(m) for m in movies], params))

    if method == "VideoLibrary.GetMovieDetails":
        movies, _ = build_kodi_library_items()
        mid = int(params.get("movieid") or 0)
        for m in movies:
            if m["movieid"] == mid:
                return ok({"moviedetails": kodi_public(m)})
        return err(-32602, "Invalid movieid")

    if method in ("VideoLibrary.GetTVShows", "VideoLibrary.GetTVShowDetails", "VideoLibrary.GetSeasons",
                  "VideoLibrary.GetEpisodes", "VideoLibrary.GetRecentlyAddedEpisodes", "VideoLibrary.GetEpisodeDetails"):
        _, shows = build_kodi_library_items()
        sid = int(params.get("tvshowid") or 0)
        show = next((s for s in shows if s["tvshowid"] == sid), None)
        if method == "VideoLibrary.GetTVShows":
            return ok(kodi_page("tvshows", [kodi_public(s) for s in shows], params))
        if method == "VideoLibrary.GetTVShowDetails":
            return ok({"tvshowdetails": kodi_public(show)}) if show else err(-32602, "Invalid tvshowid")
        if method == "VideoLibrary.GetEpisodeDetails":
            episode = find_kodi_episode(int(params.get("episodeid") or 0), shows)
            return ok({"episodedetails": episode}) if episode else err(-32602, "Invalid episodeid")
        if sid and not show:
            return err(-32602, "Invalid tvshowid")
        if show:
            catalog = fetch_kodi_catalog(show)
            if method == "VideoLibrary.GetSeasons":
                counts = kodi_season_counts(show, catalog)
                titles = {s["number"]: s["title"] for s in catalog.get("seasons", [])}
                result = []
                for number, count in sorted(counts.items()):
                    title = titles.get(number) or (f"Řada {number}" if number else "Speciály")
                    result.append({
                        "seasonid": kodi_id("season", sid, number), "tvshowid": sid, "season": number,
                        "label": title, "title": title, "showtitle": show["title"], "episode": count,
                        "thumbnail": show["thumbnail"], "art": show["art"], "fanart": show["fanart"],
                        "watchedepisodes": 0, "playcount": 0,
                    })
                return ok(kodi_page("seasons", result, params))
            rows = kodi_episode_rows(show, catalog, int(params.get("season", -1)))
            return ok(kodi_page("episodes", rows, params, lambda row: kodi_episode(*row)))
        if method == "VideoLibrary.GetSeasons":
            return ok(kodi_page("seasons", [], params))
        # Global queries use already known catalogs to avoid one provider request per show.
        catalogs = get_kodi_catalogs()
        season = int(params.get("season", -1))
        rows = [row for show in shows
                for row in kodi_episode_rows(show, catalogs.get(str(show["tvshowid"])) or {}, season)]
        if method == "VideoLibrary.GetRecentlyAddedEpisodes":
            rows.sort(key=lambda row: kodi_episode_airdate(row[2]), reverse=True)
            rows = rows[:25]
        return ok(kodi_page("episodes", rows, params, lambda row: kodi_episode(*row)))

    if method == "PVR.GetProperties":
        return ok({"available": True, "recording": False, "scanning": False})

    if method == "PVR.GetChannelGroups":
        return ok({"channelgroups": [{"channelgroupid": 1, "label": "Všechny stanice"}], "limits": {"start": 0, "end": 1, "total": 1}})

    if method == "PVR.GetChannels":
        chs = load_pvr_channels(nova_enabled=state.get("novaEnabled") is True)
        epg, now = load_lan_epg(), time.time()

        def channel_row(c):
            cur_p, nxt_p = lan_programme_pair(c, epg, now)
            k_logo = kodi_channel_art(c)
            return {
                "channelid": pvr_channel_id(c), "uniqueid": pvr_channel_id(c),
                "label": c["name"], "channel": c["name"],
                "channelnumber": c["num"], "subchannelnumber": 0, "channeltype": "tv",
                "thumbnail": k_logo, "icon": k_logo,
                "hasarchive": False, "hidden": False, "locked": False, "isrecording": False,
                "broadcastnow": make_broadcast(c, cur_p, now) if cur_p else {},
                "broadcastnext": make_broadcast(c, nxt_p, now) if nxt_p else {},
            }

        return ok(kodi_page("channels", chs, params, channel_row))

    if method == "PVR.GetBroadcasts":
        cid = params.get("channelid", 0)
        if isinstance(cid, str) and re.fullmatch(r"[0-9]{1,10}", cid):
            cid = int(cid)
        if type(cid) is not int or cid < 0:
            return err(-32602, "Invalid channel ID")
        ch = next((c for c in load_pvr_channels() if pvr_channel_id(c) == cid), None)
        if not ch:
            return ok(kodi_page("broadcasts", [], params))
        now = time.time()
        rows = lan_channel_programmes(ch, load_lan_epg())
        first = first_unfinished_programme(rows, now)
        programmes = rows[first:] if first is not None else [p for p in rows if p[1] > now]
        page_params = params if params.get("limits") else {**params, "limits": {"end": 24}}
        return ok(kodi_page("broadcasts", programmes, page_params, lambda p: make_broadcast(ch, p, now)))

    if method in ("PVR.GetBroadcastDetails", "PVR.GetBroadcastIsPlayable"):
        selected = find_lan_broadcast(params.get("broadcastid"))
        if not selected:
            return err(-32602, "Unknown or expired broadcast")
        ch, programme = selected
        now = time.time()
        if method == "PVR.GetBroadcastIsPlayable":
            return ok(programme[0] <= now < programme[1])
        return ok({"broadcastdetails": make_broadcast(ch, programme, now)})

    if method == "Files.PrepareDownload":
        raw_p = str(params.get("path") or "")
        return ok({"details": {"path": "image/" + urllib.parse.quote(raw_p, safe="")}, "mode": "redirect", "protocol": "http"})

    if method == "Files.GetSources":
        srcs = [
            {"file": "tizen://dir/trakt5", "label": "TRAKT : Rozkoukáno"},
            {"file": "tizen://dir/trakt6", "label": "TRAKT : Oblíbené"},
            {"file": "tizen://dir/trakt7", "label": "TRAKT : Watchlist"},
            {"file": "tizen://dir/trakt8", "label": "TRAKT : Doporučené"},
            {"file": "tizen://dir/csfd4", "label": "ČSFD : ★ Moje oblíbené"},
            {"file": "tizen://dir/csfd0", "label": "ČSFD : Nejlepší filmy"},
            {"file": "tizen://dir/csfd1", "label": "ČSFD : Nejlepší seriály"},
            {"file": "tizen://dir/csfd2", "label": "ČSFD : Populární filmy"},
            {"file": "tizen://dir/csfd3", "label": "ČSFD : Populární seriály"},
            {"file": "tizen://dir/iptv", "label": "IPTV : TV Stanice"},
        ]
        if state.get("novaEnabled") is True:
            srcs.append({"file": "tizen://dir/iptv-nova", "label": "IPTV : NOVA TV"})
        media = params.get("media")
        music_source = {"file": tubehaus.ROOT + "/music", "label": "TUBEHAUS : Hudba"}
        if media == "music":
            srcs = [music_source] if tubehaus.catalog.enabled and tubehaus.YATSE_MUSIC else []
        elif tubehaus.catalog.enabled:
            srcs.append({"file": tubehaus.ROOT + "/video", "label": "TUBEHAUS : Videa"})
            if tubehaus.YATSE_MUSIC and media in (None, "video", "files"):
                srcs.append(music_source)
        return ok(kodi_page("sources", srcs, params))

    if method == "Files.GetDirectory":
        dpath = str(params.get("directory") or "")
        files = []
        if dpath.startswith(tubehaus.ROOT + "/"):
            compact = params.get("tizenCompact") is True
            if compact and not tubehaus.catalog.enabled:
                return ok(kodi_page("files", [], params) | {"tizenCatalog": "disabled"})
            files = tubehaus.directory(dpath, kodi_image_uri, compact=compact,
                                       cached_only=tube_cached_only)
            focus = params.get("tizenFocus")
            if compact and isinstance(focus, str) and 0 < len(focus) <= 2048:
                limits = params.get("limits") or {}
                size = int(limits.get("end") or 0) - int(limits.get("start") or 0)
                if 0 < size <= 100:
                    index = next((i for i, row in enumerate(files) if row["file"] == focus), None)
                    if index is not None:
                        start = (index // size) * size
                        params = {**params, "limits": {"start": start, "end": start + size}}
            page = kodi_page("files", files, params)
            if dpath.startswith(tubehaus.ROOT + "/music/"):
                tubehaus.catalog.fill_song_titles(page["files"])
            return ok(page)
        elif dpath == "tizen://dir/iptv-nova":
            if state.get("novaEnabled") is True:
                channels = load_nova_channels()
                pvr_nova = {c["tuneKey"]: c for c in load_pvr_nova_channels(len(load_lan_channels()), channels=channels)}
                for c in channels:
                    associated = pvr_nova.get(c["key"])
                    artwork = (kodi_channel_art(associated) if associated else
                               kodi_image_uri(c["logo"]) or kodi_iptv_fallback_art({"channelArtGroup": c.get("group") or ""}))
                    files.append({"file": "tizen://nova/" + urllib.parse.quote(c["key"], safe=""),
                                  "filetype": "file", "label": c["name"], "title": c["name"],
                                  "thumbnail": artwork, "art": {"thumb": artwork, "icon": artwork},
                                  "type": "channel"})
        elif dpath == "tizen://dir/iptv":
            for c in load_pvr_channels(nova_enabled=state.get("novaEnabled") is True):
                k_logo = kodi_channel_art(c)
                is_nova = c.get("tuneSource") == "nova"
                label = c["name"] + (" · NOVA TV" if is_nova else "")
                route = ("tizen://nova/" + urllib.parse.quote(c["tuneKey"], safe="") if is_nova else
                         "tizen://channel/" + urllib.parse.quote(c["key"]))
                files.append({
                    "file": route,
                    "filetype": "file", "label": f"{c['num']}. {label}", "title": label,
                    "thumbnail": k_logo, "art": {"thumb": k_logo, "icon": k_logo} if k_logo else {}, "type": "channel",
                })
        elif re.fullmatch(r"tizen://dir/trakt[5-8]", dpath):
            tab = int(dpath[-1])
            status, items = build_trakt_list(tab, False)
            if status == 503 and isinstance(items, dict) and items.get("reason") == "busy":
                return err(-32100, items["error"])
            if isinstance(items, list):
                for raw in items:
                    is_series = bool(raw.get("series"))
                    entry = kodi_media(raw, is_series)
                    numbers = tracked_episode_numbers(raw) if is_series else None
                    if numbers:
                        season, number = numbers
                        episode = kodi_episode(entry, season, {"number": number, "title": raw.get("epTitle")})
                        episode["label"] = f"{entry['title']} · S{season:02d}E{number:02d} · {episode['title']}"
                        files.append(kodi_file_entry(episode, "episode"))
                    elif is_series:
                        files.append(kodi_file_entry(entry, "tvshow", "directory", f"tizen://dir/show/{entry['tvshowid']}"))
                    else:
                        files.append(kodi_file_entry(entry, "movie"))
        elif re.fullmatch(r"tizen://dir/csfd[0-4]", dpath):
            for raw, is_series in csfd_list(int(dpath[-1])):
                entry = kodi_media(raw, is_series)
                if is_series:
                    files.append(kodi_file_entry(entry, "tvshow", "directory", f"tizen://dir/show/{entry['tvshowid']}"))
                else:
                    files.append(kodi_file_entry(entry, "movie"))
        elif match := re.fullmatch(r"tizen://dir/show/(\d+)(?:/(\d+))?/?", dpath):
            _, shows = build_kodi_library_items()
            show = next((s for s in shows if s["tvshowid"] == int(match[1])), None)
            if show:
                if match[2] is None:
                    files = kodi_show_directory(show)
                else:
                    rows = kodi_episode_rows(show, fetch_kodi_catalog(show), int(match[2]))
                    return ok(kodi_page("files", rows, params,
                                        lambda row: kodi_file_entry(kodi_episode(*row), "episode")))
        return ok(kodi_page("files", files, params))

    if method.startswith(("VideoLibrary.", "AudioLibrary.", "PVR.", "Files.", "Favourites.")):
        return ok({"limits": {"start": 0, "end": 0, "total": 0}})
    print(f"[jsonrpc] unhandled method: {method}")
    return err(-32601, f"Method not found: {method}")


REMOTE_HTML = r"""<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tizen.ER Ovladač</title>
<style>
body{margin:0;background:#0c1622;color:#f6fafc;font:17px Arial,sans-serif;padding:18px;max-width:460px;margin:0 auto}
h2{margin:0 0 12px;color:#50e6bf}form{display:flex;gap:8px;margin-bottom:16px}
input{flex:1;padding:11px;border-radius:8px;border:0;background:#162535;color:#fff;font-size:16px}
button{padding:12px 14px;border-radius:8px;border:0;background:#1b2f45;color:#fff;font-size:16px;font-weight:bold;cursor:pointer}
button:active{background:#50e6bf;color:#091c24}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:14px}
.ok{background:#ff9b43;color:#101721}.red{background:#8b2630}.blue{background:#214a80}.green{background:#1f6142}.yellow{background:#80641a}
.sectionSwitch{display:block;width:100%;margin-bottom:14px;background:#274052;text-align:left}
.sectionSwitch strong{display:inline-block;margin-right:8px;padding:4px 10px;border-radius:5px;background:#50e6bf;color:#091c24}
.transportKeys{grid-template-columns:repeat(2,minmax(0,1fr))}
.tubeMusic{background:#742744}.tubeVideo{background:#8b2630}
#st{font-size:16px;color:#9eb3c7;margin-bottom:14px;min-height:20px;word-wrap:break-word;overflow-wrap:anywhere}
#st[data-mode=iptv]{color:#a6e95f}#st[data-mode=play]{color:#ffb779}
#st[data-mode=music]{color:#f3a1bf}#st[data-mode=video]{color:#ff9a93}
#feedback{font-size:14px;color:#ffbf9b;margin-bottom:12px}#feedback:empty{display:none}
#audioStatus{font-size:14px;color:#9eb3c7;margin-bottom:8px}#audioStatus:empty{display:none}
</style></head><body>
<h2>Tizen.ER · Ovladač a sdílení</h2>
<div id="st" role="status">Čekám na stav TV…</div>
<button type="button" class="sectionSwitch" onclick="switchSection()" aria-label="0: Přepnout sekci TubeHaus"><strong>0</strong> IPTV.ER / PLAY.ER ↔ TUBE|HAUS</button>
<div class="grid transportKeys">
<button type="button" class="tubeMusic" onclick="openTubeCatalog('music')">TUBE|HAUS MUSIC</button>
<button type="button" class="tubeVideo" onclick="openTubeCatalog('video')">TUBE|HAUS VIDEO</button>
</div>
<form onsubmit="sendSearch();return false"><input id="q" aria-label="Název nebo odkaz" placeholder="Název nebo odkaz"><button class="ok">Odeslat</button></form>
<div id="feedback" role="status"></div>
<div id="audioStatus"></div>
<div class="grid">
<button type="button" onclick="audio('volumedown')" aria-label="Snížit hlasitost">VOL −</button>
<button type="button" onclick="audio('mute')" aria-label="Ztlumit nebo zapnout zvuk">MUTE</button>
<button type="button" onclick="audio('volumeup')" aria-label="Zvýšit hlasitost">VOL +</button>
</div>
<div class="grid">
<button onclick="k(457)">INFO</button><button onclick="k(38)">▲</button><button onclick="k(10009)">ZPĚT</button>
<button onclick="k(37)">◀</button><button class="ok" onclick="k(13)">OK</button><button onclick="k(39)">▶</button>
<button onclick="k(427)">CH +</button><button onclick="k(40)">▼</button><button onclick="k(428)">CH −</button>
<button onclick="k(412)">◀◀</button><button onclick="k(10252)">▶/❚❚</button><button onclick="k(417)">▶▶</button>
</div>
<div class="grid transportKeys">
<button onclick="k(413)">STOP</button><button onclick="k(415)">PLAY</button>
</div>
<div class="grid" style="grid-template-columns:repeat(4,1fr)">
<button class="red" onclick="k(403)">RED</button><button class="green" onclick="k(404)">GRN</button>
<button class="yellow" onclick="k(405)">YLW</button><button class="blue" onclick="k(406)">BLU</button>
</div>
<script>
const statusNode = document.getElementById('st');
const feedbackNode = document.getElementById('feedback');
const audioNode = document.getElementById('audioStatus');
let stateRevision = 0, commandRevision = 0, statePending = false;
let controlPending = [], controlSending = false;
const CONTROL_TIMEOUT_MS = 4000;
function readJson(response) {
    if (!response.ok) throw Error('HTTP ' + response.status);
    return response.json();
}
function displayState(s) {
    if (!s || s.connected !== true) {
        statusNode.removeAttribute('data-mode');
        statusNode.textContent = 'Čekám na TV · Otevřete TIZEN.ER na televizi';
        audioNode.textContent = '';
        return;
    }
    const mode = s.page === 'tube' ? (s.mediaType === 'video' ? 'video' : 'music') :
        s.page === 'play' ? 'play' : s.page === 'iptv' ? 'iptv' : '';
    const labels = {iptv: 'IPTV.ER', play: 'PLAY.ER', music: 'TUBE|HAUS MUSIC', video: 'TUBE|HAUS VIDEO'};
    const connecting = mode === 'iptv' && s.iptvConnecting === true;
    const activity = s.playing ? (s.paused ? 'Pozastaveno' : 'Přehrává se') :
        connecting ? 'Připojuji' : s.tubeQueueSession || s.playLoadingSession ? 'Připravuji' : '';
    const item = s.playing ? s.item : s.tubeLoadingItem;
    const title = activity ? (connecting ? s.channel : item && item.title || (s.playing ? s.title || s.channel : '')) : '';
    statusNode.setAttribute('data-mode', mode);
    statusNode.textContent = [labels[mode] || 'TIZEN.ER', activity, title].filter(Boolean).join(' · ');
    audioNode.textContent = typeof s.volume === 'number' && s.volume >= 0 && s.volume <= 100 ?
        'Hlasitost ' + s.volume + ' %' + (s.muted === true ? ' · Ztlumeno' : '') : '';
}
function refresh() {
    if (statePending) return;
    statePending = true;
    const revision = ++stateRevision;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => {
        if (revision !== stateRevision) return;
        ++stateRevision;
        statePending = false;
        if (controller) controller.abort();
        statusNode.removeAttribute('data-mode');
        statusNode.textContent = 'Stav TV se nepodařilo načíst';
        audioNode.textContent = '';
    }, 4000);
    function finish(state) {
        if (revision !== stateRevision) return;
        clearTimeout(timer);
        statePending = false;
        if (state) displayState(state);
        else {
            statusNode.removeAttribute('data-mode');
            statusNode.textContent = 'Stav TV se nepodařilo načíst';
            audioNode.textContent = '';
        }
    }
    fetch('/tv/state', controller ? {cache: 'no-store', signal: controller.signal} : {cache: 'no-store'})
        .then(readJson).then(finish, () => finish(null));
}
function post(path, body, showSuccess, timeoutMs, refreshAfter = true) {
    const revision = ++commandRevision;
    feedbackNode.textContent = '';
    const controller = timeoutMs && typeof AbortController === 'function' ? new AbortController() : null;
    const options = {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)};
    if (controller) options.signal = controller.signal;
    let timer;
    const request = fetch(path, options).then(readJson);
    const timeout = timeoutMs && new Promise((resolve, reject) => {
        timer = setTimeout(() => {
            if (controller) controller.abort();
            reject(Error('Command timed out'));
        }, timeoutMs);
    });
    return (timeout ? Promise.race([request, timeout]) : request).then(result => {
            if (!result || (path === '/jsonrpc' ? result.result !== 'OK' : result.ok !== true))
                throw Error('Command rejected');
            if (revision === commandRevision && showSuccess) feedbackNode.textContent = 'Příkaz odeslán';
            if (refreshAfter) refresh();
            return true;
        }).catch(() => {
            if (revision === commandRevision) feedbackNode.textContent = 'Příkaz se nepodařilo odeslat';
            return false;
        }).then(ok => { clearTimeout(timer); return ok; });
}
function queueControl(path, body, showSuccess = false) {
    if (controlPending.length >= 40) {
        feedbackNode.textContent = 'Příliš mnoho čekajících příkazů';
        return;
    }
    controlPending.push({path, body, showSuccess, queuedAt: Date.now()});
    sendControl();
}
function sendControl() {
    if (controlSending || !controlPending.length) return;
    const command = controlPending.shift();
    const age = Date.now() - command.queuedAt;
    if (age < 0 || age >= CONTROL_TIMEOUT_MS) {
        // A trailing OK may depend on directions that are no longer safe to apply.
        controlPending = [];
        feedbackNode.textContent = 'Čekající příkazy vypršely';
        refresh();
        return;
    }
    controlSending = true;
    post(command.path, command.body, command.showSuccess, CONTROL_TIMEOUT_MS, false).then(ok => {
        controlSending = false;
        if (!ok) controlPending = [];
        else if (controlPending.length) sendControl();
        else refresh();
    });
}
function k(code) { queueControl('/tv/cmd', {action: 'key', code}); }
function switchSection() { queueControl('/tv/cmd', {action: 'nav', target: 'toggle_tube'}, true); }
function openTubeCatalog(kind) { queueControl('/tv/cmd', {action: 'nav', target: 'tube', kind}, true); }
function audio(action) {
    queueControl('/jsonrpc', {jsonrpc: '2.0', id: 1, method: 'Input.ExecuteAction', params: {action}});
}
function sendSearch() {
    const value = document.getElementById('q').value.trim();
    if (!value) return;
    if (/(?:https?:\/\/|^tizen:\/\/)/i.test(value))
        post('/tv/cmd', {action: 'share', uri: value}, true);
    else queueControl('/jsonrpc', {jsonrpc: '2.0', id: 1, method: 'Input.SendText', params: {text: value}}, true);
}
setInterval(refresh, 3000);
refresh();
</script></body></html>"""


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class Handler(BaseHTTPRequestHandler):
    FILES = {
        "/epg.json": ("epg.json", "application/json; charset=utf-8"),
        "/epg-sk.json": ("epg-sk.json", "application/json; charset=utf-8"),
        "/ces.m3u": ("ces.m3u", "application/x-mpegurl; charset=utf-8"),
        "/slk.m3u": ("slk.m3u", "application/x-mpegurl; charset=utf-8"),
        "/missing": ("missing-cz.json", "application/json; charset=utf-8"),
        "/missing-sk": ("missing-sk.json", "application/json; charset=utf-8"),
    }

    def send_cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, trakt-api-version, trakt-api-key")
        self.send_header("Cache-Control", "no-store")

    def send_json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_cors()
        self.end_headers()
        self.wfile.write(body)

    def read_body(self, max_len=2000000):
        cl = int(self.headers.get("Content-Length") or 0)
        if cl <= 0 or cl > max_len:
            return b""
        return self.rfile.read(cl)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_cors()
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path == "/health":
            return self.send_json(200, status | {"tubehausMusic": tubehaus.catalog.music_health(),
                                                 "tubehausMusicOptions": {
                                                     "uniqueMusicPlaylists": (tubehaus.catalog.enabled and
                                                                              tubehaus.catalog.unique_music_playlists)},
                                                 "tubehausMusicRequests": tubehaus.catalog.music_rpc_health(),
                                                 "tubehausMusicTrace": tubehaus.catalog.music_trace_health(),
                                                 "tvBridge": tv_bridge_health()})

        if path == "/refresh":
            return self.send_json(202, {"started": start_manual_refresh()})

        if path in self.FILES:
            fname, ctype = self.FILES[path]
            fpath = os.path.join(DATA_DIR, fname)
            if not os.path.exists(fpath):
                self.send_response(503)
                self.send_cors()
                self.end_headers()
                self.wfile.write(b"Not ready yet")
                return
            with open(fpath, "rb") as f:
                body = f.read()
            version_header = ("X-Playlist-Version" if fname.endswith(".m3u") else
                              "X-Guide-Version" if path in ("/epg.json", "/epg-sk.json") else None)
            version = hashlib.sha256(body).hexdigest() if version_header else None
            # A query parameter lets the TV validate its own cache without a CORS preflight.
            unchanged = version is not None and qs.get("version") == [version]
            self.send_response(204 if unchanged else 200)
            if version is not None:
                self.send_header(version_header, version)
                self.send_header("Access-Control-Expose-Headers", version_header)
            if not unchanged:
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
            self.send_cors()
            self.end_headers()
            if not unchanged:
                self.wfile.write(body)
            return

        if path.startswith("/image/") or path.startswith("/images/"):
            img_url = decode_kodi_image_path(path)
            channel_logo = CHANNEL_ART.fullmatch(img_url)
            category_icon = re.fullmatch(r"tizen://iptv-category/([a-z]+)[.]png", img_url)
            if channel_logo:
                data, ctype, max_age = fetch_channel_art(channel_logo)
            elif category_icon and category_icon[1] in IPTV_ART_GROUPS | {"undefined"}:
                data, ctype, max_age = load_iptv_category_art(category_icon[1]), "image/png", 86400
            else:
                try:
                    data, ctype, max_age = fetch_cached_image(img_url)
                except ImageBusy:
                    self.send_response(503)
                    self.send_header("Retry-After", "1")
                    self.send_cors()
                    self.end_headers()
                    return
            if not data:
                self.send_response(404)
                self.send_cors()
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", f"public, max-age={max_age}" if max_age else "no-store")
            self.end_headers()
            self.wfile.write(data)
            return

        if path == "/trakt-config.json":
            return self.send_json(200, {"client_id": TRAKT_CLIENT_ID, "client_secret": TRAKT_CLIENT_SECRET, "redirect_uri": "http://localhost", "proxy_base": ""})

        if path == "/trakt/session":
            return self.send_json(200, get_trakt_session() or {})

        if path == "/trakt/list":
            tab = int((qs.get("tab") or ["5"])[0] or 5)
            force = (qs.get("force") or ["0"])[0] == "1"
            st, data = build_trakt_list(tab, force=force)
            return self.send_json(st, data)

        if path.startswith("/trakt/api/") or path.startswith("/trakt/auth/"):
            return self.proxy_trakt("GET", parsed)

        if path == "/tv/poll":
            since = int((qs.get("since") or ["-1"])[0] or -1)
            epoch = (qs.get("epoch") or [""])[0]
            session = (qs.get("stateSession") or [""])[0]
            busy = False
            with tv_cond:
                pending = []
                reconnecting = not (0 <= since <= tv_cmd_seq and (not epoch or epoch == tv_epoch))
                baseline = tv_poll_baseline(session) if reconnecting else None
                if not reconnecting or baseline is not None:
                    if baseline is not None:
                        since = baseline
                    pending = pending_tv_commands(since)
                    # A client behind only expired commands can catch up immediately.
                    if not pending and not reconnecting and since == tv_cmd_seq:
                        if tv_poll_wait_slots.acquire(blocking=False):
                            try:
                                tv_cond.wait(timeout=TV_COMMAND_TTL)
                                pending = pending_tv_commands(since)
                            finally:
                                tv_poll_wait_slots.release()
                        else:
                            busy = True
                result = {"seq": tv_cmd_seq, "epoch": tv_epoch, "cmds": pending}
                if baseline is not None:
                    result["baseline"] = baseline
            # A slow response must not keep other clients from queuing commands.
            if busy:
                return self.send_json(503, {"error": "TV command polling busy"})
            return self.send_json(200, result)

        if path == "/tv/state":
            return self.send_json(200, tv_state_snapshot())

        if path == "/share":
            uri = (qs.get("url") or qs.get("q") or [""])[0]
            intent = reserve_playback_intent() if uri.strip() else None
            try:
                cmd = resolve_external_share(uri)
            except tubehaus.Unavailable:
                return self.send_json(503, {"ok": False, "error": "TubeHaus catalog unavailable"})
            if cmd and push_current_playback(cmd, intent) is None:
                return self.send_json(200, {"ok": False, "error": "Playback selection superseded"})
            return self.send_json(200, {"ok": bool(cmd), "cmd": cmd})

        if path == "/remote":
            body = REMOTE_HTML.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_cors()
            self.end_headers()
            self.wfile.write(body)
            return

        if path == "/jsonrpc":
            raw_req = (qs.get("request") or [""])[0]
            if raw_req:
                try:
                    return self.send_json(200, handle_jsonrpc_one(json.loads(raw_req)))
                except Exception:
                    return self.send_json(400, {"error": "invalid jsonrpc"})
            return self.send_json(200, {"jsonrpc": "2.0", "status": "TizenER Kodi Bridge"})

        self.send_response(404)
        self.send_cors()
        self.end_headers()

    def do_POST(self):
        global csfd_mem, csfd_title_idx
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path

        if path.startswith("/trakt/api/") or path.startswith("/trakt/auth/"):
            return self.proxy_trakt("POST", parsed)

        if path == "/trakt/session":
            raw = self.read_body()
            try:
                sess = json.loads(raw.decode("utf-8")) if raw else None
                qs = urllib.parse.parse_qs(parsed.query)
                sync_trakt_session(sess, (qs.get("sync") or [""])[0], (qs.get("seq") or [""])[0])
                return self.send_json(200, {"ok": True})
            except (ValueError, TypeError):
                return self.send_json(400, {"error": "invalid json"})
            except OSError:
                return self.send_json(500, {"error": "cannot save session"})

        if path == "/csfd/sync":
            raw = self.read_body()
            try:
                data = json.loads(raw.decode("utf-8"))
                if isinstance(data, dict):
                    cur = get_csfd_cache()
                    if isinstance(data.get("charts"), list) and len(data["charts"]) == 4:
                        cur["charts"] = data["charts"]
                    if isinstance(data.get("favs"), list):
                        cur["favs"] = data["favs"]
                    csfd_mem = cur
                    csfd_title_idx = None
                    write_json_file("csfd_cache.json", cur)
                return self.send_json(200, {"ok": True})
            except Exception:
                return self.send_json(400, {"error": "invalid csfd sync"})

        if path == "/tv/state":
            raw = self.read_body()
            try:
                st = json.loads(raw.decode("utf-8"))
                if isinstance(st, dict):
                    update_tv_state(st)
                return self.send_json(200, {"ok": True})
            except Exception:
                return self.send_json(400, {"error": "invalid state"})

        if path == "/tv/intent":
            global playback_intent, tv_local_intent
            try:
                token = json.loads(self.read_body().decode("utf-8")).get("intent")
                match = re.fullmatch(r"(\d{1,16})-(\d{1,10})", token) if isinstance(token, str) else None
                if not match or int(match[2]) < 1:
                    return self.send_json(400, {"ok": False})
                session, revision = match[1], int(match[2])
                with tv_cond:
                    current_session = tv_local_intent.partition("-")[0]
                    if (session not in tv_local_order or session == current_session) and revision > tv_local_order.get(session, 0):
                        tv_local_order.pop(session, None)
                        tv_local_order[session] = revision
                        if len(tv_local_order) > 16:
                            del tv_local_order[next(iter(tv_local_order))]
                        tv_local_intent = token
                        playback_intent += 1
                    accepted = tv_local_intent == token
                return self.send_json(200, {"ok": accepted, "epoch": tv_epoch})
            except (ValueError, TypeError, AttributeError):
                return self.send_json(400, {"ok": False})

        if path == "/tv/intent/validate":
            try:
                data = json.loads(self.read_body().decode("utf-8"))
                with tv_cond:
                    valid = (type(data.get("version")) is int and data["version"] == playback_intent and
                             data.get("epoch") == tv_epoch and isinstance(data.get("intent"), str) and
                             data["intent"] == tv_local_intent)
                return self.send_json(200, {"ok": valid})
            except (ValueError, TypeError, AttributeError):
                return self.send_json(400, {"ok": False})

        if path == "/tv/cmd":
            raw = self.read_body()
            try:
                cmd = json.loads(raw.decode("utf-8"))
                intent = None
                if cmd.get("action") == "share":
                    uri = cmd.get("uri") or ""
                    if isinstance(uri, str) and uri.strip():
                        intent = reserve_playback_intent()
                    cmd = resolve_external_share(uri)
                if cmd:
                    entry = push_current_playback(cmd, intent) if intent is not None else push_tv_cmd(cmd)
                    if entry is None:
                        return self.send_json(200, {"ok": False, "error": "Playback selection superseded"})
                    return self.send_json(200, {"ok": True, "cmd": entry})
                return self.send_json(400, {"ok": False})
            except tubehaus.Unavailable:
                return self.send_json(503, {"ok": False, "error": "TubeHaus catalog unavailable"})
            except Exception:
                return self.send_json(400, {"error": "invalid cmd"})

        if path == "/jsonrpc":
            raw = self.read_body()
            try:
                data = json.loads(raw.decode("utf-8"))
            except Exception:
                return self.send_json(200, {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}})
            if isinstance(data, list):
                return self.send_json(200, handle_jsonrpc_batch(data))
            return self.send_json(200, handle_jsonrpc_one(data))

        self.send_response(404)
        self.send_cors()
        self.end_headers()

    def proxy_trakt(self, method, parsed):
        is_auth = parsed.path.startswith("/trakt/auth/")
        kind = "auth" if is_auth else "api"
        prefix = "/trakt/auth" if is_auth else "/trakt/api"
        sub_path = parsed.path[len(prefix):] or "/"
        if parsed.query:
            sub_path += "?" + parsed.query
        body = self.read_body() if method == "POST" else None
        auth_hdr = self.headers.get("Authorization") or ""
        tok = auth_hdr[7:].strip() if auth_hdr.lower().startswith("bearer ") else ""
        cid = self.headers.get("trakt-api-key") or TRAKT_CLIENT_ID
        with trakt_session_lock:
            revision = trakt_session_revision
        st, raw = trakt_http(kind, sub_path, method=method, body=body, token=tok, client_id=cid)

        try:
            if is_auth and st == 200 and sub_path in ("/oauth/device/token", "/oauth/token"):
                tok_data = json.loads(raw.decode("utf-8"))
                req_data = json.loads(body.decode("utf-8")) if body else {}
                with trakt_session_lock:
                    cur = get_trakt_session() or {}
                    valid_refresh = sub_path != "/oauth/token" or (cur.get("refresh_token") and
                                    req_data.get("refresh_token") == cur.get("refresh_token"))
                    if revision == trakt_session_revision and valid_refresh:
                        cur.update({
                            "access_token": tok_data.get("access_token", ""),
                            "refresh_token": tok_data.get("refresh_token") or cur.get("refresh_token", ""),
                            "expires_in": tok_data.get("expires_in") or 86400,
                            "created_at": tok_data.get("created_at") or int(time.time()),
                            "client_id": req_data.get("client_id") or cid,
                            "client_secret": req_data.get("client_secret") or "",
                            "redirect_uri": req_data.get("redirect_uri") or "http://localhost",
                        })
                        save_trakt_session(cur, preserve_epoch=sub_path == "/oauth/token")
            elif is_auth and sub_path == "/oauth/revoke":
                req_data = json.loads(body.decode("utf-8")) if body else {}
                with trakt_session_lock:
                    cur = get_trakt_session() or {}
                    if req_data.get("token") and req_data.get("token") == cur.get("access_token"):
                        save_trakt_session(None)
            elif (not is_auth and method == "POST" and st in (200, 201, 204) and
                  sub_path.startswith(("/sync/favorites", "/sync/watchlist", "/scrobble/"))):
                invalidate_trakt_lists()
        except Exception:
            pass

        self.send_response(st)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_cors()
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, fmt, *args):
        print("[http]", fmt % args)


if __name__ == "__main__":
    os.makedirs(DATA_DIR, exist_ok=True)
    threading.Thread(target=bg_loop, daemon=True).start()
    threading.Thread(target=event_server_loop, daemon=True).start()
    print(f"Serving TIZEN.ER EPG + Trakt + Kodi Bridge on 0.0.0.0:{PORT} (UDP EventServer :{ES_PORT})")
    Server(("0.0.0.0", PORT), Handler).serve_forever()

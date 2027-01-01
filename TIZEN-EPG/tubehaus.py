"""Read-only TubeHaus catalog. Stream resolution stays on the paired TV bridge."""
import base64
import hashlib
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from collections import OrderedDict, deque
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from unicodedata import normalize

PLAYLIST_ID = re.compile(r"[\w-]{1,128}", re.ASCII)
MEDIA_ID = re.compile(r"[A-Za-z0-9_-]{11}")
SEEDED_MIX = re.compile(r"RDAMVM([A-Za-z0-9_-]{11})")
ROOT = "tizen://dir/tube"
PLAY_ROOT = "tizen://tube"
MAX_QUEUE = 500
SOURCES = "playlist|likes|recent|feed|trending|search|mix|album|artist|chart"
RETRY_DELAY = 15
CATALOG_SLOT_TIMEOUT = 5
CATALOG_FRESH_SECONDS = 60
CATALOG_BODY_TIMEOUT = 10
CATALOG_MAX_BYTES = 4_000_000
CATALOG_CACHE_LIMIT = 256
SEARCH_CACHE_LIMIT = 32
RESPONSE_RETRY_LIMIT = 64
NORMALIZED_COLLECTION_LIMIT = 64
NORMALIZED_TRACK_LIMIT = 12000
SONG_METADATA_LIMIT = 256
MUSIC_HINT_TTL = 600
SONG_DETAILS_PREFIX = "/api/v1/videos/"
SEARCH_PATHS = ("/api/p/yt/music/search", "/api/v1/search", "/api/p/yt/music/mix")
CATALOG_FIELDS = {
    "/api/p/yt/lib": {"playlists": dict},
    "/api/p/yt/pl": {"items": list},
    "/api/p/yt/mstate": {"likes": list, "recent": list, "opened": list, "searches": list},
}
MUSIC_GENRE = "TubeHaus"
MUSIC_GENRE_ID = 1
YATSE_MUSIC = os.environ.get("TUBEHAUS_YATSE_MUSIC") == "1"
MUSIC_STATE_COLLECTIONS = (("likes", "Oblíbené"), ("recent", "Poslechnout znovu"))
MUSIC_FEED_FOLDERS = (
    ("recommended", "Rychlý výběr"), ("recent", "Poslechnout znovu"), ("likes", "Oblíbené"),
    ("recent-albums", "Nedávná alba / interpreti"), ("suggested-playlists", "Doporučené playlisty"),
    ("charts", "Žebříčky YouTube Music"), ("recent-searches", "Nedávná hledání"),
)

# Public chart IDs from the TUBE.ER Yatse Connect menu, grouped by playback mode.
CHARTS = {
    "music": {
        "PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i": ("100 nejlepších skladeb · svět", "Ddm7VUgw5Vw"),
        "PL4fGSI1pDJn6_f5P3MnzXg9l3GDfnSlXa": ("100 nejlepších skladeb · Británie", "8g25GeJgxgs"),
    },
    "video": {
        "PL4fGSI1pDJn6t3TXLGiiJdD-sZbrG3tG0": ("Denní hudební videa · svět", "lcaqeadPvOc"),
        "PL4fGSI1pDJn77aK7sAW2AT0oOzo5inWY8": ("50 nejlepších popových videí · USA", "aAkMkVFwAoo"),
        "PL4fGSI1pDJn5LOptOQixqnzXNGjNXAgYY": ("50 nejlepších rockových videí · USA", "znDgBy2mHbc"),
        "PL4fGSI1pDJn4yCNzulPkUbxgr4pl0gmI-": ("Nejlepší živá vystoupení · USA", "SI7wbW6oIAg"),
    },
}


def media_id(*parts):
    return (zlib.crc32("\x00".join(parts).encode()) & 0x7FFFFFFF) or 1


def text(value, limit=200):
    return value.strip()[:limit] if isinstance(value, str) else ""


def timestamp(value):
    try:
        return max(0, int(value))
    except (TypeError, ValueError, OverflowError):
        return 0


def seconds(value):
    return min(604800, timestamp(value))


def unique_playlist_tracks(rows):
    result, positions = [], {}
    for row in rows:
        mid = row["id"]
        if mid not in positions:
            positions[mid] = len(result)
            result.append(row)
        else:
            index = positions[mid]
            first = result[index]
            title = row["title"] if first["title"] == mid else first["title"]
            artist = first["artist"] or row["artist"]
            duration = first["duration"] or row["duration"]
            if (title, artist, duration) != (first["title"], first["artist"], first["duration"]):
                result[index] = dict(first, title=title, artist=artist, duration=duration)
    return result


def split_path(path):
    base, _, query = path.partition("?")
    if not query:
        return base, ""
    if len(query) > 2000 or "&" in query:
        return "", ""
    params = urllib.parse.parse_qs(query, max_num_fields=1)
    return (base, text(params["q"][0], 100)) if set(params) == {"q"} else ("", "")


def valid_collection(kind, source, pid, query):
    if source == "chart":
        return not query and pid in CHARTS.get(kind, {})
    return ((source in ("playlist", "mix", "album", "artist")) == bool(pid) and (source == "search") == bool(query) and
            (source not in ("mix", "album", "artist") or kind == "music"))


def endpoint_for(path, params):
    return path + ("?" + urllib.parse.urlencode(params) if params else "")


def collection_request(source, pid):
    if source in ("likes", "recent"):
        return "/api/p/yt/mstate", {}
    if not pid or not PLAYLIST_ID.fullmatch(pid):
        return None
    if source == "playlist":
        return "/api/p/yt/pl", {"id": pid}
    if source in ("album", "artist"):
        return "/api/p/yt/music/" + source, {"id": pid, "hl": "cs", "region": "CZ"}
    if source == "mix" and (seed := SEEDED_MIX.fullmatch(pid)):
        return "/api/p/yt/music/mix", {"list": pid, "v": seed[1], "hl": "cs", "region": "CZ"}
    return None


def search_rows(data):
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        for key in ("songs", "items"):
            rows = data.get(key)
            if isinstance(rows, list) and rows:
                return rows
        if any(isinstance(data.get(key), list) for key in ("songs", "items")):
            return []
    return None


class Unavailable(Exception):
    def __init__(self, message, *, reason=None):
        super().__init__(message)
        self.reason = reason


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Catalog:
    def __init__(self, base="", auth_file="", *, unique_music_playlists=False):
        self.base = base.rstrip("/")
        self.auth_file = auth_file
        self.unique_music_playlists = unique_music_playlists
        self._credential = None
        self.cache = OrderedDict()
        self.search_cache = OrderedDict()
        self.song_metadata = OrderedDict()
        self.song_metadata_attempts = OrderedDict()
        self.normalized_collections = OrderedDict()
        self.music_hints = OrderedDict()
        self.songs = {}
        self.inflight = {}
        self.lock = threading.Lock()
        self.requests = threading.BoundedSemaphore(4)
        self.retry_after = 0
        self.retry_reason = None
        self.response_retry = OrderedDict()
        self.music_state = {"state": "unchecked"}
        self.music_rpc = {}
        self.music_trace = deque(maxlen=16)
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    @property
    def enabled(self):
        return bool(self.base and self.auth_file)

    def music_health(self):
        if not self.enabled:
            missing = [name for name, value in (("TUBEHAUS_URL", self.base), ("TUBEHAUS_AUTH_FILE", self.auth_file)) if not value]
            return {"state": "disabled", "missing": missing}
        with self.lock:
            return self.music_state.copy()

    def remember_music_rpc(self, kind, response):
        result = response.get("result")
        if isinstance(result, dict) and isinstance(result.get(kind), list):
            summary = {"returned": len(result[kind]), "total": result["limits"]["total"]}
        elif isinstance(response.get("error"), dict):
            summary = {"errorCode": response["error"]["code"]}
        else:
            return
        with self.lock:
            self.music_rpc[kind] = (time.monotonic(), summary)

    def remember_music_probe(self, enabled):
        with self.lock:
            self.music_rpc["availability"] = (time.monotonic(), {"enabled": enabled})

    def music_rpc_health(self):
        with self.lock:
            now = time.monotonic()
            return {kind: dict(summary, ageSeconds=int(now - when))
                    for kind, (when, summary) in self.music_rpc.items()}

    def trace_music_page(self, kind, params, response):
        filters = params.get("filter")
        scope = filters if isinstance(filters, dict) else {}
        sort = params.get("sort")
        sort_method = sort.get("method") if isinstance(sort, dict) else None
        sort_name = sort_method if sort_method in ("none", "title", "label", "album", "artist", "track", "duration") else (
            "default" if sort_method is None else "other")
        sample = {"view": kind, "filtered": bool(filters),
                  "sortMethod": sort_name,
                  "albumFilter": bool(params.get("albumid") or scope.get("albumid") or scope.get("album")),
                  "artistFilter": bool(scope.get("artistid") or scope.get("artist"))}
        result = response.get("result")
        if isinstance(result, dict):
            rows = result.get({"library": "songs", "recent": "songs", "queue": "items", "files": "files"}[kind])
            if isinstance(rows, list):
                ids = [row["songid"] for row in rows if type(row.get("songid")) is int]
                files = [row["file"] for row in rows if isinstance(row.get("file"), str)]
                recordings, playlist_recordings = [], []
                for file in files:
                    if not file.startswith(PLAY_ROOT + "/music/"):
                        continue
                    collection, separator, path = file.partition("/play/")
                    if not separator:
                        continue
                    recording = path.partition("/")[0].partition("?")[0]
                    recordings.append(recording)
                    if collection.startswith(PLAY_ROOT + "/music/playlist/"):
                        playlist_recordings.append((collection, recording))
                limits = result.get("limits") or {}
                sample.update({key: limits[key] for key in ("start", "end", "total") if key in limits})
                sample.update(returned=len(rows), duplicateIds=len(ids) - len(set(ids)),
                              duplicateFiles=len(files) - len(set(files)),
                              repeatedRecordings=len(recordings) - len(set(recordings)),
                              repeatedWithinPlaylists=len(playlist_recordings) - len(set(playlist_recordings)))
        elif isinstance(response.get("error"), dict):
            sample["errorCode"] = response["error"]["code"]
        with self.lock:
            self.music_trace.append((time.monotonic(), sample))

    def music_trace_health(self):
        with self.lock:
            now = time.monotonic()
            return [dict(sample, ageSeconds=int(now - when)) for when, sample in self.music_trace]

    @staticmethod
    def _read_response(response):
        # Socket timeouts alone do not limit a response that slowly delivers bytes.
        deadline = time.monotonic() + CATALOG_BODY_TIMEOUT
        read = getattr(response, "read1", None) or response.read
        chunks, size = [], 0
        while True:
            if time.monotonic() >= deadline:
                raise TimeoutError("TubeHaus catalog response timed out")
            chunk = read(min(65536, CATALOG_MAX_BYTES + 1 - size))
            if time.monotonic() >= deadline:
                raise TimeoutError("TubeHaus catalog response timed out")
            if not chunk:
                return b"".join(chunks)
            chunks.append(chunk)
            size += len(chunk)
            if size > CATALOG_MAX_BYTES:
                raise ValueError("TubeHaus catalog too large")

    def _cache_for(self, path):
        if path.startswith(SONG_DETAILS_PREFIX):
            return self.song_metadata
        return self.search_cache if path in SEARCH_PATHS else self.cache

    def fetch(self, path, *, cached_only=False, **params):
        now = time.monotonic()
        endpoint = endpoint_for(path, params)
        cache = self._cache_for(path)
        with self.lock:
            pair = cache.get(endpoint)
            retry_deadline, response_reason = self.response_retry.get(endpoint, (0, None))
            retry_response = retry_deadline > now
            if not retry_response:
                self.response_retry.pop(endpoint, None)
            if cached_only or now < self.retry_after or retry_response:
                retry_reason = self.retry_reason if now < self.retry_after else response_reason if retry_response else None
                result = self._stale(pair, now, retry_reason)
                cache.move_to_end(endpoint)
                return result
            if pair and now - pair[0] < CATALOG_FRESH_SECONDS:
                cache.move_to_end(endpoint)
                return pair[1]
            pending = self.inflight.get(endpoint)
            leader = pending is None
            if leader:
                pending = self.inflight[endpoint] = Future()
        if not leader:
            return pending.result()
        try:
            result = self._request(endpoint, pair)
        except Exception as exc:
            pending.set_exception(exc)
            raise
        else:
            pending.set_result(result)
            return result
        finally:
            with self.lock:
                self.inflight.pop(endpoint, None)

    def _account_credential(self):
        # A catalog and all its caches belong to one account for the process lifetime.
        with self.lock:
            if self._credential is None:
                with open(self.auth_file, encoding="utf-8") as stream:
                    account = json.load(stream)["account"]
                if not isinstance(account, list) or len(account) != 2 or not all(isinstance(part, str) for part in account):
                    raise ValueError("Invalid TubeHaus account file")
                self._credential = base64.b64encode(":".join(account).encode()).decode()
            return self._credential

    def _request(self, endpoint, pair):
        reason = "url"
        # These resources are optional in the audio library and may fail independently.
        optional = endpoint.startswith(("/api/p/yt/music/album?", "/api/p/yt/music/mix?list=RDAMVM"))
        try:
            parsed = urllib.parse.urlsplit(self.base)
            if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
                raise ValueError("Invalid TubeHaus base")
            reason = "account_file"
            credential = self._account_credential()
            reason = "url"
            request = urllib.request.Request(self.base + endpoint, headers={"Authorization": "Basic " + credential,
                                                                            "Accept": "application/json"})
            if not self.requests.acquire(timeout=CATALOG_SLOT_TIMEOUT):
                self._delay_retry("busy")
                return self._stale(pair, time.monotonic(), "busy")
            try:
                with self.lock:
                    if time.monotonic() < self.retry_after:
                        return self._stale(pair, time.monotonic(), self.retry_reason)
                try:
                    with self.opener.open(request, timeout=5) as response:
                        reason = "response"
                        raw = self._read_response(response)
                except OSError as exc:
                    if (optional and isinstance(exc, urllib.error.HTTPError) and
                            (exc.code in (404, 410) or exc.code >= 500)):
                        reason = "curated_collection"
                        raise
                    if isinstance(exc, urllib.error.HTTPError):
                        reason = "authentication" if exc.code in (401, 403) else "upstream_http"
                    else:
                        reason = "connection"
                    if not isinstance(exc, urllib.error.HTTPError) or exc.code in (401, 403, 429) or exc.code >= 500:
                        # Optional title lookups must not block healthy music or clip lists.
                        if not endpoint.startswith(SONG_DETAILS_PREFIX) or reason == "authentication" or getattr(exc, "code", 0) == 429:
                            self._delay_retry(reason)
                    raise
            finally:
                self.requests.release()
            result = json.loads(raw)
            if not isinstance(result, (dict, list)) or (isinstance(result, dict) and result.get("error")):
                raise ValueError("Invalid TubeHaus response")
            path = endpoint.partition("?")[0]
            if path in SEARCH_PATHS and search_rows(result) is None:
                raise ValueError("Invalid TubeHaus search response")
            fields = CATALOG_FIELDS.get(path)
            # Omitted or null fields are accepted as empty by the original clients.
            if fields and (not isinstance(result, dict) or any(
                    result.get(key) is not None and not isinstance(result[key], expected)
                    for key, expected in fields.items())):
                raise ValueError("Invalid TubeHaus catalog response")
        except (OSError, ValueError, KeyError, TypeError) as exc:
            if isinstance(exc, urllib.error.HTTPError):
                exc.close()
            if reason in ("response", "curated_collection"):
                if optional:
                    reason = "curated_collection"
                with self.lock:
                    self.response_retry[endpoint] = (time.monotonic() + RETRY_DELAY, reason)
                    self.response_retry.move_to_end(endpoint)
                    if len(self.response_retry) > RESPONSE_RETRY_LIMIT:
                        self.response_retry.popitem(last=False)
            elif isinstance(exc, (FileNotFoundError, PermissionError, ValueError, KeyError, TypeError)):
                self._delay_retry(reason)
            return self._stale(pair, time.monotonic(), reason)
        self._remember(endpoint, result)
        return result

    def _remember(self, endpoint, result):
        cache = self._cache_for(endpoint.partition("?")[0])
        search = cache is self.search_cache
        metadata = cache is self.song_metadata
        with self.lock:
            if endpoint not in cache:
                evicted = None
                if metadata:
                    if len(cache) >= SONG_METADATA_LIMIT:
                        cache.popitem(last=False)
                elif search and len(cache) >= SEARCH_CACHE_LIMIT:
                    evicted, _ = cache.popitem(last=False)
                elif len(self.cache) + len(self.search_cache) >= CATALOG_CACHE_LIMIT:
                    if self.search_cache:
                        evicted, _ = self.search_cache.popitem(last=False)
                    elif search:
                        return
                    else:
                        evicted, _ = self.cache.popitem(last=False)
                if evicted:
                    self._invalidate_track_views(evicted)
            self._invalidate_track_views(endpoint)
            cache[endpoint] = (time.monotonic(), result)
            cache.move_to_end(endpoint)

    def _invalidate_track_views(self, endpoint):
        for source in ("playlist", "likes", "recent", "album", "artist", "mix"):
            self.normalized_collections.pop((endpoint, source), None)

    def _delay_retry(self, reason):
        with self.lock:
            self.retry_after = time.monotonic() + RETRY_DELAY
            self.retry_reason = reason

    @staticmethod
    def _stale(pair, now, reason=None):
        if pair and now - pair[0] < 600:
            return pair[1]
        raise Unavailable("TubeHaus catalog unavailable", reason=reason)

    def reuse_music_hints(self, wanted, supplied=None):
        found = {}
        with self.lock:
            now = time.monotonic()
            if supplied:
                for mid, row in supplied.items():
                    self.music_hints[mid] = (now, row)
                    self.music_hints.move_to_end(mid)
            while self.music_hints and (len(self.music_hints) > NORMALIZED_TRACK_LIMIT or
                                        now - next(iter(self.music_hints.values()))[0] >= MUSIC_HINT_TTL):
                self.music_hints.popitem(last=False)
            for mid in wanted:
                hit = self.music_hints.get(mid)
                if hit:
                    found[mid] = hit[1]
        return found

    def _reserve_song_metadata_attempt(self, mid):
        with self.lock:
            now = time.monotonic()
            if now < self.retry_after or now < self.song_metadata_attempts.get(mid, 0):
                return False
            self.song_metadata_attempts[mid] = now + CATALOG_FRESH_SECONDS
            self.song_metadata_attempts.move_to_end(mid)
            if len(self.song_metadata_attempts) > SONG_METADATA_LIMIT:
                self.song_metadata_attempts.popitem(last=False)
            return True

    @staticmethod
    def _song_title(info, mid):
        if isinstance(info, dict) and info.get("videoId", mid) == mid:
            title = text(info.get("title"))
            return title if title != mid else ""
        return ""

    def fill_song_titles(self, songs, budget=0):
        missing = []
        for index, song in enumerate(songs):
            title = song.get("title", song["label"])
            if not MEDIA_ID.fullmatch(title):
                continue
            mid = song["file"].split("/play/")[-1].split("/")[0].split("?")[0]
            if title == mid:
                missing.append((index, mid))
        hints = self.reuse_music_hints({mid for _, mid in missing}) if missing else {}
        looked_up = {}
        for index, mid in missing:
            song = songs[index]
            if mid in hints:
                donor = hints[mid]
                entry = dict(song, label=donor["title"], duration=song["duration"] or donor["duration"])
                if "title" in song:
                    entry["title"] = donor["title"]
                if donor["artist"] and (not song["artist"] or ("artistid" in song and song["artist"] == ["TubeHaus"])):
                    entry["artist"] = [donor["artist"]]
                    if "artistid" in song:
                        entry["artistid"] = [track_artist_id(donor)]
                songs[index] = entry
                continue
            if mid not in looked_up:
                path = SONG_DETAILS_PREFIX + mid
                fields = {"fast": 1, "fields": "videoId,title"}
                try:
                    title = self._song_title(self.fetch(path, cached_only=True, **fields), mid)
                except Unavailable:
                    title = ""
                # Keep unsuccessful lookups from repeatedly using the whole page budget.
                if not title and budget and self._reserve_song_metadata_attempt(mid):
                    budget -= 1
                    try:
                        title = self._song_title(self.fetch(path, **fields), mid)
                    except Unavailable:
                        pass
                looked_up[mid] = title
            if looked_up[mid]:
                entry = dict(song, label=looked_up[mid])
                if "title" in song:
                    entry["title"] = looked_up[mid]
                songs[index] = entry
        return songs

    def remember_songs(self, songs):
        with self.lock:
            now = time.monotonic()
            for song in songs:
                sid = song["songid"]
                if len(self.songs) >= 12000 and sid not in self.songs:
                    self.songs.pop(next(iter(self.songs)))
                self.songs[sid] = (now, song)

    def lookup_song(self, sid):
        return self.song_cache_status(sid)[0]

    def song_cache_status(self, sid):
        with self.lock:
            hit = self.songs.get(sid)
            if not hit or time.monotonic() - hit[0] >= 600:
                return None, None
            seen, song = hit
            # A successfully refreshed source supersedes previously returned details.
            # Missing source data alone still allows the existing outage fallback.
            parts = song["file"][len(PLAY_ROOT) + 1:].split("/")
            request = collection_request(parts[1], parts[2])
            current = self._cache_for(request[0]).get(endpoint_for(*request)) if request else None
            if current and current[0] > seen:
                return None, song["albumid"]
            return song, None

    def playlists(self, kind, *, cached_only=False):
        data = self.fetch("/api/p/yt/lib", cached_only=cached_only)
        raw = data.get("playlists") if isinstance(data, dict) else {}
        rows = []
        for pid, row in (raw.items() if isinstance(raw, dict) else ()):
            if not PLAYLIST_ID.fullmatch(pid) or not isinstance(row, dict):
                continue
            declared = row.get("music")
            # IDs alone do not distinguish music from video playlists.
            music = declared in (True, 1, "1", "true")
            if music != (kind == "music"):
                continue
            rows.append({"id": pid, "albumid": media_id("tube-album", pid),
                         "title": text(row.get("title") or row.get("name")) or "Playlist TubeHaus",
                         "description": text(row.get("description"), 1000),
                         "count": seconds(row.get("count")), "updated": timestamp(row.get("updated")),
                         "first": text(row.get("first"))})
        return sorted(rows, key=lambda row: (-row["updated"], row["title"].casefold(), row["id"]))

    def entries(self, kind, source, pid=None, query="", *, cached_only=False, preserve_repeats=False):
        request = collection_request(source, pid) if kind == "music" or source == "playlist" else None
        if request:
            path, params = request
            data = self.fetch(path, cached_only=cached_only, **params)
            return self._track_view(kind, source, pid, endpoint_for(path, params), data, preserve_repeats)
        if kind == "music" and source == "mix" and pid and PLAYLIST_ID.fullmatch(pid):
            try:
                data = self.fetch("/api/p/yt/music/mix", list=pid, hl="cs", region="CZ", cached_only=cached_only)
            except Unavailable:
                data = None
            items = search_rows(data)
            if not items:
                data = self.fetch("/api/v1/playlists/" + pid, cached_only=cached_only)
                items = data.get("videos") if isinstance(data, dict) else None
        elif source == "chart" and pid in CHARTS.get(kind, {}):
            data = self.fetch("/api/v1/playlists/" + pid, cached_only=cached_only)
            items = data.get("videos") if isinstance(data, dict) else None
        elif kind == "video" and source in ("feed", "trending"):
            data = (self.fetch("/api/p/yt/feed", cached_only=cached_only) if source == "feed" else
                    self.fetch("/api/v1/trending", region="CZ", cached_only=cached_only))
            items = data.get("items") if isinstance(data, dict) else data
        elif source == "search" and query:
            data = self.fetch("/api/p/yt/music/search", q=query, hl="cs", region="CZ", cached_only=cached_only) if kind == "music" else (
                self.fetch("/api/v1/search", type="video", q=query, cached_only=cached_only))
            items = search_rows(data)
        else:
            return []
        return self._normalize_entries(items)

    def discover_music(self, *, cached_only=False):
        data = self.fetch("/api/p/yt/topic", key="music", hl="cs", region="CZ", cached_only=cached_only)
        shelves = data.get("shelves") if isinstance(data, dict) else None
        mixes = {}
        for shelf in shelves if isinstance(shelves, list) else []:
            items = shelf.get("items") if isinstance(shelf, dict) else None
            for entry in items if isinstance(items, list) else []:
                if not isinstance(entry, dict):
                    continue
                pid = text(entry.get("playlistId"), 130).removeprefix("VL")
                if PLAYLIST_ID.fullmatch(pid):
                    cover = text(entry.get("videoId"))
                    title = text(entry.get("title")) or "Hudební mix"
                    mixes.setdefault(pid, (title, cover if MEDIA_ID.fullmatch(cover) else ""))
        return [mix_folder(pid, title, cover) for pid, (title, cover) in mixes.items()]

    def recommended_playlists(self, *, cached_only=False):
        saved = self.playlists("music", cached_only=cached_only)
        pinned = next((row for row in saved if row["id"].startswith("HP") and
                       normalize("NFKC", row["title"]).casefold() == "now-favourite"), None)
        folders = ([collection_folder("music", "playlist", pinned["id"], pinned["title"], pinned["first"])]
                   if pinned else [])
        try:
            return folders + self.discover_music(cached_only=cached_only)
        except Unavailable:
            if folders:
                return folders
            raise

    def recommended_music(self, *, cached_only=False):
        return self._recommended_music(self.fetch("/api/p/yt/mstate", cached_only=cached_only))

    def _recommended_music(self, data):
        if not isinstance(data, dict):
            return []
        recent = data.get("recent")
        seed = next(iter(self._normalize_entries(recent[:1])), None) if isinstance(recent, list) else None
        if not seed:
            return []
        title = "Mix podle: " + seed["title"] if seed["title"] != seed["id"] else "Mix podle posledního poslechu"
        return [mix_folder("RDAMVM" + seed["id"], title, seed["id"])]

    def _music_state_rows(self, state, source):
        raw = state.get(source)
        for item in raw if isinstance(raw, list) else ():
            yield from self._normalize_entries([item])

    def recent_music_cards(self, *, cached_only=False):
        return self._recent_music_cards(self.fetch("/api/p/yt/mstate", cached_only=cached_only), include_artists=True)

    @staticmethod
    def _recent_music_cards(data, *, include_artists=False):
        opened = data.get("opened")
        folders = {}
        for entry in opened if isinstance(opened, list) else []:
            if not isinstance(entry, dict):
                continue
            kind = entry.get("kind")
            if kind != "album" and not (include_artists and kind == "artist"):
                continue
            pid = text(entry.get("id"), 129)
            if PLAYLIST_ID.fullmatch(pid):
                title = text(entry.get("title")) or ("Hudební album" if kind == "album" else "Interpret")
                folders.setdefault((kind, pid), {"file": path_for("music", kind, pid), "filetype": "directory",
                                                  "label": title, "type": "unknown"})
        return list(folders.values())

    def recent_music_searches(self, *, cached_only=False):
        data = self.fetch("/api/p/yt/mstate", cached_only=cached_only)
        searches = data.get("searches")
        rows = {}
        for entry in searches if isinstance(searches, list) else []:
            query = text(entry.get("id"), 100) if isinstance(entry, dict) else ""
            if query:
                rows.setdefault(query.casefold(), {"file": path_for("music", "search", query=query),
                                                  "filetype": "directory", "label": query, "type": "unknown"})
                if len(rows) == 10:
                    break
        return list(rows.values())

    def hides_repeats(self, kind, source):
        return self.unique_music_playlists and kind == "music" and source == "playlist"

    def _track_view(self, kind, source, pid, endpoint, data, preserve_repeats=False):
        rows = self._collection_tracks(source, pid, endpoint, data)
        return unique_playlist_tracks(rows) if self.hides_repeats(kind, source) and not preserve_repeats else rows

    def _collection_tracks(self, source, pid, endpoint, data):
        cache = self._cache_for(endpoint.partition("?")[0])
        key = (endpoint, source)
        with self.lock:
            current = cache.get(endpoint)
            hit = self.normalized_collections.get(key)
            if current and current[1] is data and hit is not None:
                self.normalized_collections.move_to_end(key)
                return hit
        if source == "mix":
            seed = SEEDED_MIX.fullmatch(pid)[1]
            rows = unique_playlist_tracks([row for row in self._normalize_entries(search_rows(data)) if row["id"] != seed])[:20]
        elif source in ("album", "artist"):
            rows = unique_playlist_tracks(self._normalize_entries(data.get("songs") or data.get("tracks"))) if isinstance(data, dict) else []
        else:
            rows = self._normalize_entries(data.get("items" if source == "playlist" else source) if isinstance(data, dict) else [])
            if source != "playlist":
                rows = unique_playlist_tracks(rows)
        if len(rows) > NORMALIZED_TRACK_LIMIT:
            return rows
        with self.lock:
            current = cache.get(endpoint)
            if current and current[1] is data:
                hit = self.normalized_collections.get(key)
                if hit is not None:
                    return hit
                total = sum(map(len, self.normalized_collections.values()))
                while self.normalized_collections and (len(self.normalized_collections) >= NORMALIZED_COLLECTION_LIMIT or
                                                       total + len(rows) > NORMALIZED_TRACK_LIMIT):
                    _, old = self.normalized_collections.popitem(last=False)
                    total -= len(old)
                self.normalized_collections[key] = rows
        return rows

    @staticmethod
    def _normalize_entries(items):
        out = []
        occurrences = {}
        for item in items if isinstance(items, list) else []:
            if isinstance(item, str):
                item = {"id": item}
            if not isinstance(item, dict) or item.get("kind") or any(item.get(k) for k in ("live", "liveNow", "isUpcoming")):
                continue
            mid = text(item.get("id") or item.get("videoId"))
            if not MEDIA_ID.fullmatch(mid):
                continue
            occurrence = occurrences.get(mid, 0)
            occurrences[mid] = occurrence + 1
            performer = item.get("artist") or item.get("author")
            if isinstance(performer, list):
                performer = ", ".join(text(p if isinstance(p, str) else p.get("name")) for p in performer
                                      if isinstance(p, (str, dict)))
            out.append({"id": mid, "occurrence": occurrence, "title": text(item.get("title")) or text(item.get("videoTitle")) or text(item.get("name")) or mid,
                        "artist": text(performer), "duration": seconds(item.get("len") or item.get("lengthSeconds") or item.get("duration")),
                        "thumb": f"https://i.ytimg.com/vi/{mid}/mqdefault.jpg"})
        return out

    def albums(self, *, cached_only=False):
        try:
            albums = self._music_albums(cached_only=cached_only)
        except Unavailable as exc:
            if not cached_only:
                with self.lock:
                    self.music_state = {"state": "unavailable", "reason": exc.reason or "unknown"}
            raise
        with self.lock:
            self.music_state = {"state": "ready" if albums else "empty", "albums": len(albums)}
        return albums

    def _music_albums(self, *, cached_only):
        albums = self.playlists("music", cached_only=cached_only)
        try:
            state = self.fetch("/api/p/yt/mstate", cached_only=cached_only)
        except Unavailable:
            if albums:
                return albums
            raise
        for source, title in MUSIC_STATE_COLLECTIONS:
            first = next(self._music_state_rows(state, source), None)
            if first:
                albums.append({"id": None, "source": source, "albumid": media_id("tube-state-album", source),
                               "title": f"{title} · TubeHaus", "description": "", "first": first["id"]})
        for folder in self._recent_music_cards(state):
            pid = folder["file"].rsplit("/", 1)[-1]
            albums.append({"id": pid, "source": "album", "albumid": media_id("tube-opened-album", pid),
                           "title": folder["label"], "description": "Nedávná alba · TubeHaus", "first": ""})
        for folder in self._recommended_music(state):
            pid = folder["file"].rsplit("/", 1)[-1]
            albums.append({"id": pid, "source": "mix", "albumid": media_id("tube-quick-picks"),
                           "title": "Rychlý výběr · TubeHaus", "description": "", "first": folder["coverId"]})
        return albums

    def album_tracks(self, album, *, cached_only=False):
        return self.entries("music", album.get("source", "playlist"), album["id"], cached_only=cached_only)

    def collections(self, albums, *, cached_only=False):
        if not albums:
            return []
        def read(album):
            try:
                return self.album_tracks(album, cached_only=cached_only)
            except Unavailable as exc:
                # Preserve explicit selection errors and failures shared by the whole account.
                if len(albums) > 1 and exc.reason == "curated_collection":
                    return []
                raise

        if cached_only:
            return [(album, read(album)) for album in albums]
        # Capture fresh responses under the lock. Do not send already cached albums to workers.
        fresh, cold = {}, []
        with self.lock:
            now = time.monotonic()
            for index, album in enumerate(albums):
                source, pid = album.get("source", "playlist"), album["id"]
                request = collection_request(source, pid)
                if request:
                    endpoint = endpoint_for(*request)
                    cache = self._cache_for(request[0])
                    pair = cache.get(endpoint)
                    if pair and now - pair[0] < CATALOG_FRESH_SECONDS:
                        cache.move_to_end(endpoint)
                        fresh[index] = (source, pid, endpoint, pair[1])
                        continue
                cold.append(index)
        results = [None] * len(albums)
        for index, args in fresh.items():
            results[index] = self._track_view("music", *args)
        if len(cold) == 1:
            results[cold[0]] = read(albums[cold[0]])
        elif cold:
            workers = min(4, len(cold))
            remaining = iter(cold)
            with ThreadPoolExecutor(max_workers=workers) as pool:
                pending = {pool.submit(read, albums[index]): index for index in (next(remaining) for _ in range(workers))}
                try:
                    while pending:
                        done, _ = wait(pending, return_when=FIRST_COMPLETED)
                        for future in done:
                            results[pending.pop(future)] = future.result()
                        for _ in done:
                            index = next(remaining, None)
                            if index is not None:
                                pending[pool.submit(read, albums[index])] = index
                finally:
                    for future in pending:
                        future.cancel()
        return list(zip(albums, results))

    def play(self, path, *, capture_queue=False, cached_only=False):
        base, query = split_path(path)
        match = re.fullmatch(rf"tizen://tube/(music|video)/({SOURCES})"
                             r"(?:/([\w-]{1,128}))?/play/([A-Za-z0-9_-]{11})(?:/(\d{1,6}))?", base, flags=re.ASCII)
        if not self.enabled or not match:
            return None
        kind, source, pid, mid, occurrence = match.groups()
        if not valid_collection(kind, source, pid, query):
            return None
        rows = self.entries(kind, source, pid, query, cached_only=cached_only, preserve_repeats=True)
        index = next((i for i, row in enumerate(rows) if row["id"] == mid and row["occurrence"] == int(occurrence or 0)), None)
        if index is None:
            return None
        if self.hides_repeats(kind, source):
            # Accept an existing bookmark to a hidden occurrence; start at its visible counterpart.
            rows = unique_playlist_tracks(rows)
            index = next(i for i, row in enumerate(rows) if row["id"] == mid)
        return source_queue(kind, source, pid, query, rows, index, capture_queue)


catalog = Catalog(os.environ.get("TUBEHAUS_URL", ""), os.environ.get("TUBEHAUS_AUTH_FILE", ""),
                  unique_music_playlists=os.environ.get("TUBEHAUS_UNIQUE_MUSIC_PLAYLISTS") == "1")


def path_for(kind, source, pid=None, mid=None, occurrence=0, query=""):
    path = f"/{kind}/{source}" + ("/" + pid if pid else "")
    suffix = "?" + urllib.parse.urlencode({"q": query}) if query else ""
    if not mid:
        return ROOT + path + suffix
    return PLAY_ROOT + path + "/play/" + mid + (f"/{occurrence}" if occurrence else "") + suffix


def mix_folder(pid, title, cover):
    return collection_folder("music", "mix", pid, title, cover)


def collection_folder(kind, source, pid, title, cover):
    row = {"file": path_for(kind, source, pid), "filetype": "directory", "label": title, "type": "unknown"}
    return dict(row, coverId=cover) if MEDIA_ID.fullmatch(cover) else row


def folder_art(folders, image, compact):
    if compact:
        return folders
    for row in folders:
        cover_id = row.pop("coverId", "")
        if cover_id:
            cover = image(uri(cover_id))
            if cover:
                row.update(thumbnail=cover, art={"thumb": cover})
    return folders


def source_queue(kind, source, pid, query, rows, index, capture_queue):
    start = (index // MAX_QUEUE) * MAX_QUEUE
    cmd = {"action": "tube_play", "kind": kind, "position": index - start,
           "items": [track_command(row, kind, source, pid) for row in rows[start:start + MAX_QUEUE]]}
    if capture_queue and len(rows) > MAX_QUEUE:
        cmd["queueStart"] = start
        files = tuple(path_for(kind, source, pid, row["id"], row["occurrence"], query) for row in rows)
        cmd["_queueFiles"] = files
        cmd["_queueRows"] = tuple(queue_display_row(row) for row in rows)
        if source == "playlist":
            cmd["queueOrigin"] = path_for(kind, source, pid)
            cmd["queueOrder"] = hashlib.sha256("\n".join(files).encode("utf-8")).hexdigest()
    return cmd


def uri(mid):
    return f"https://i.ytimg.com/vi/{mid}/mqdefault.jpg" if MEDIA_ID.fullmatch(mid) else ""


def album_object(album, image):
    cover = image(uri(album["first"]))
    return {"albumid": album["albumid"], "label": album["title"], "title": album["title"],
            "albumlabel": album["title"], "artist": ["TubeHaus"], "description": album["description"],
            "type": "album", "genre": [MUSIC_GENRE], "year": 0, "thumbnail": cover,
            "art": {"thumb": cover} if cover else {}, "playcount": 0}


def song_object(album, row, number, image):
    cover = image(row["thumb"])
    artist = row["artist"] or "TubeHaus"
    source, pid = album.get("source", "playlist"), album["id"]
    return {"songid": song_id(song_collection(source, pid), row),
            "albumid": album["albumid"], "label": row["title"], "title": row["title"],
            "artist": [artist], "artistid": [track_artist_id(row)], "album": album["title"],
            "duration": row["duration"], "track": number, "disc": 1, "genre": [MUSIC_GENRE],
            "thumbnail": cover, "art": {"thumb": cover} if cover else {}, "playcount": 0,
            "file": path_for("music", source, pid, row["id"], row["occurrence"])}


def track_artist_id(row):
    return media_id("tube-artist", row["artist"] or "TubeHaus")


def music_tracks(albums, *, cached_only=False):
    collections = catalog.collections(albums, cached_only=cached_only)
    known, missing = {}, set()
    for _, items in collections:
        for row in items:
            if row["title"] != row["id"]:
                known.setdefault(row["id"], row)
            else:
                missing.add(row["id"])
    if known or missing:
        known.update(catalog.reuse_music_hints(missing.difference(known), known))
    for album, items in collections:
        for number, row in enumerate(items, 1):
            if row["title"] == row["id"] and row["id"] in known:
                donor = known[row["id"]]
                row = dict(row, title=donor["title"], artist=row["artist"] or donor["artist"],
                           duration=row["duration"] or donor["duration"])
            yield album, row, number


def track_value(track, key):
    album, row, number = track
    if key == "album":
        return album["title"]
    if key == "track":
        return number
    if key == "label":
        return row["title"]
    if key == "artist":
        return row["artist"] or "TubeHaus"
    return row.get(key, 0)


def music_rows(albums, image, *, cached_only=False):
    songs = [song_object(album, row, number, image) for album, row, number in music_tracks(albums, cached_only=cached_only)]
    catalog.remember_songs(songs)
    return songs


def directory_parts(path):
    return re.fullmatch(rf"tizen://dir/tube/(music|video)(?:/({SOURCES})"
                        r"(?:/([\w-]{1,128}))?)?/?", path, flags=re.ASCII)


def play_folder(path, *, cached_only=False):
    base, query = split_path(path)
    if catalog.enabled and base.rstrip("/") == ROOT + "/music/recommended" and not query:
        folders = catalog.recommended_music(cached_only=cached_only)
        return play_folder(folders[0]["file"], cached_only=cached_only) if folders else None
    match = directory_parts(base)
    if not catalog.enabled or not match:
        return None
    kind, source, pid = match.groups()
    if not source or not valid_collection(kind, source, pid, query):
        return None
    items = catalog.entries(kind, source, pid, query, cached_only=cached_only)
    if not items:
        return None
    return source_queue(kind, source, pid, query, items, 0, True)


def directory(path, image, *, compact=False, cached_only=False):
    base, query = split_path(path)
    if catalog.enabled and base.rstrip("/") == ROOT + "/music/music-feed" and not query:
        return directory_folders("music", MUSIC_FEED_FOLDERS)
    if catalog.enabled and not query:
        for kind, entries in CHARTS.items():
            if base.rstrip("/") == path_for(kind, "charts"):
                return folder_art([collection_folder(kind, "chart", pid, *info) for pid, info in entries.items()],
                                  image, compact)
    if catalog.enabled and base.rstrip("/") == ROOT + "/music/suggested-playlists" and not query:
        return folder_art(catalog.recommended_playlists(cached_only=cached_only), image, compact)
    if catalog.enabled and base.rstrip("/") == ROOT + "/music/discover" and not query:
        return folder_art(catalog.discover_music(cached_only=cached_only), image, compact)
    if catalog.enabled and base.rstrip("/") == ROOT + "/music/recommended" and not query:
        return folder_art(catalog.recommended_music(cached_only=cached_only), image, compact)
    if catalog.enabled and base.rstrip("/") == ROOT + "/music/recent-albums" and not query:
        return catalog.recent_music_cards(cached_only=cached_only)
    if catalog.enabled and base.rstrip("/") == ROOT + "/music/recent-searches" and not query:
        return catalog.recent_music_searches(cached_only=cached_only)
    match = directory_parts(base)
    if not catalog.enabled or not match:
        return []
    kind, source, pid = match.groups()
    if not source:
        extras = ((MUSIC_FEED_FOLDERS if compact else (("music-feed", "MUSIC FEED / DOPORUČENÉ"),)) if kind == "music"
                  else (("feed", "Odběry"), ("trending", "Trendy"), ("charts", "Žebříčky hudebních videí")))
        folders = directory_folders(kind, extras)
        for album in catalog.playlists(kind, cached_only=cached_only):
            folder = {"label": album["title"]} if compact else album_object(album, image)
            if compact and MEDIA_ID.fullmatch(album["first"]):
                folder["coverId"] = album["first"]
            folders.append(dict(folder, file=path_for(kind, "playlist", album["id"]), filetype="directory"))
        return folders
    if not valid_collection(kind, source, pid, query):
        return []
    rows = []
    for i, row in enumerate(catalog.entries(kind, source, pid, query, cached_only=cached_only), 1):
        tag = {"file": path_for(kind, source, pid, row["id"], row["occurrence"], query), "filetype": "file",
               "label": row["title"], "artist": [row["artist"]] if row["artist"] else [],
               "duration": row["duration"]}
        if not compact:
            cover = image(row["thumb"])
            tag.update(type="song" if kind == "music" else "musicvideo", title=row["title"], track=i,
                       thumbnail=cover, art={"thumb": cover} if cover else {})
        rows.append(tag)
    return rows


def directory_folders(kind, entries):
    return [{"file": path_for(kind, source), "filetype": "directory", "label": title, "type": "unknown"}
            for source, title in entries]


def same_music_name(name, expected):
    return isinstance(name, str) and normalize("NFC", name.strip()).casefold() == normalize("NFC", expected).casefold()


def pick_albums(params, albums):
    filters = params.get("filter") or {}
    if not isinstance(filters, dict):
        filters = {}
    albumid = params.get("albumid", filters.get("albumid"))
    title = filters.get("album")
    return [a for a in albums if (albumid is None or a["albumid"] == albumid)
            and (title is None or same_music_name(title, a["title"]))]


def ordered(items, params, value=None, *, tie_key):
    sort = params.get("sort") or {}
    key = {"title": "title", "label": "label", "album": "album", "artist": "artist",
           "track": "track", "duration": "duration"}.get(sort.get("method"))
    if not key:
        return items
    def sort_key(item):
        field = value(item, key) if value else item.get(key, 0)
        if key == "artist" and isinstance(field, list):
            field = ", ".join(field)
        return field.casefold() if isinstance(field, str) else field
    # Order equal display values independently of playlist update times, before taking a page.
    ordered_items = sorted(items, key=tie_key)
    ordered_items.sort(key=sort_key, reverse=sort.get("order") == "descending")
    return ordered_items


def track_sort_identity(track):
    album, row, _ = track
    return album["albumid"], row["id"], row["occurrence"]


def play_queue(files, position, kind="music", *, cached_only=False):
    if not catalog.enabled:
        return None
    if kind not in ("music", "video") or not 0 <= position < len(files):
        return None
    selections = []
    start = (position // MAX_QUEUE) * MAX_QUEUE
    for file in files[start:start + MAX_QUEUE]:
        base, query = split_path(file)
        match = re.fullmatch(rf"tizen://tube/{kind}/({SOURCES})(?:/([\w-]{{1,128}}))?"
                             r"/play/([A-Za-z0-9_-]{11})(?:/(\d{1,6}))?", base, flags=re.ASCII)
        if not match:
            return None
        source, pid, mid, occurrence = match.groups()
        if not valid_collection(kind, source, pid, query):
            return None
        selections.append(((source, pid, query), mid, int(occurrence or 0)))

    keys = list(dict.fromkeys(key for key, _, _ in selections))
    def load(key):
        source, pid, query = key
        return {(row["id"], row["occurrence"]): row for row in
                catalog.entries(kind, source, pid, query, cached_only=cached_only, preserve_repeats=True)}

    if cached_only or len(keys) < 2:
        sources = {key: load(key) for key in keys}
    else:
        sources, remaining = {}, iter(keys)
        with ThreadPoolExecutor(max_workers=min(4, len(keys))) as pool:
            pending = {pool.submit(load, key): key for key in (next(remaining) for _ in range(min(4, len(keys))))}
            try:
                while pending:
                    done, _ = wait(pending, return_when=FIRST_COMPLETED)
                    resolved = [(pending.pop(future), future.result()) for future in done]
                    sources.update(resolved)
                    for _ in done:
                        key = next(remaining, None)
                        if key is not None:
                            pending[pool.submit(load, key)] = key
            finally:
                for future in pending:
                    future.cancel()

    items = []
    for key, mid, occurrence in selections:
        track = sources[key].get((mid, occurrence))
        if not track:
            return None
        items.append(track_command(track, kind, key[0], key[1]))
    return {"action": "tube_play", "kind": kind, "items": items, "position": position - start,
            "queueStart": start}


def song_collection(source, pid):
    if source == "playlist":
        return pid
    if source in ("likes", "recent"):
        return f"state:{source}"
    if source == "album" or (source == "mix" and pid and SEEDED_MIX.fullmatch(pid)):
        return f"{source}:{pid}"
    return None


def queue_display_row(row):
    return (row["id"], text(row.get("title"), 120), text(row.get("artist"), 100),
            row.get("libraryId") or 0, seconds(row.get("duration")))


def track_command(row, kind, source, pid):
    collection = song_collection(source, pid)
    return dict(row, libraryId=song_id(collection, row) if kind == "music" and collection else 0)


def song_id(pid, row):
    identity = ("tube-song", pid, row["id"])
    if row["occurrence"]:
        identity += (str(row["occurrence"]),)
    return media_id(*identity)

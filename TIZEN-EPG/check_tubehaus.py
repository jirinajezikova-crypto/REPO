#!/usr/bin/env python3
"""Check TubeHaus catalog access through TIZEN-EPG without requesting playback."""
import argparse
import json
import re
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter


CATALOG_PAGE_SIZE = 500
CATALOG_AUDIT_LIMIT = 100000
MEDIA_FILE = re.compile(r"/play/([A-Za-z0-9_-]{11})(?:/\d+)?$")
MUSIC_ROOT = "tizen://dir/tube/music"


def pages(rpc, method, kind, *, page_size=CATALOG_PAGE_SIZE, **params):
    start = 0
    while True:
        page, error = rpc(method, limits={"start": start, "end": start + page_size}, **params)
        if error is not None:
            raise ValueError("music list error")
        limits, rows = page["limits"], page[kind]
        total, end = limits["total"], limits["end"]
        if (not isinstance(rows, list) or type(total) is not int or type(end) is not int or
                total > CATALOG_AUDIT_LIMIT or not 0 <= start <= end <= total or
                limits["start"] != start or end - start != len(rows) or (start == end < total)):
            raise ValueError("invalid music limits")
        yield rows, total
        if end == total:
            return
        start = end


def catalog_scan(rpc, *, page_size=CATALOG_PAGE_SIZE):
    """Read each page once. Never loop if a server ignores the requested limits."""
    result = {}
    for kind, method, id_field in (("albums", "AudioLibrary.GetAlbums", "albumid"),
                                   ("songs", "AudioLibrary.GetSongs", "songid")):
        ids, titles = Counter(), Counter()
        order = []
        recordings, album_recordings = {}, Counter()
        actual_total, title_ids, total_changed = None, 0, False
        for rows, total in pages(rpc, method, kind, page_size=page_size):
            total_changed |= actual_total is not None and total != actual_total
            actual_total = total
            for row in rows:
                item_id = row[id_field]
                if type(item_id) is not int or item_id <= 0:
                    raise ValueError("invalid music id")
                ids[item_id] += 1
                order.append(item_id)
                if kind == "albums":
                    titles[row["title"].strip().casefold()] += 1
                    continue
                match = MEDIA_FILE.search(urllib.parse.urlsplit(row["file"]).path)
                if match:
                    recording = match[1]
                    albumid = row["albumid"]
                    recordings.setdefault(recording, set()).add(albumid)
                    album_recordings[albumid, recording] += 1
                    title_ids += row["title"] == recording
        report = {"rows": sum(ids.values()), "uniqueIds": len(ids),
                  "duplicateIds": sum(count - 1 for count in ids.values()), "pageTotalsChanged": total_changed}
        if kind == "albums":
            report["repeatedAlbumNames"] = sum(count - 1 for count in titles.values())
        else:
            report["titlesStillIds"] = title_ids
            report["recordingsInMultipleAlbums"] = sum(len(albums) > 1 for albums in recordings.values())
            repeats = [(albumid, count - 1) for (albumid, _), count in album_recordings.items() if count > 1]
            report["repeatedWithinAlbums"] = sum(count for _, count in repeats)
            report["albumsWithRepeats"] = len({albumid for albumid, _ in repeats})
        result[kind] = (ids, order, report)
    return result


def playlist_audit(rpc, name):
    albums = [row for rows, _ in pages(rpc, "AudioLibrary.GetAlbums", "albums", filter={"album": name})
              for row in rows if row["title"] == name]
    folders = [row for rows, _ in pages(rpc, "Files.GetDirectory", "files", media="music", directory=MUSIC_ROOT)
               for row in rows if row["label"] == name and row["file"].startswith(MUSIC_ROOT + "/playlist/")]
    report = {"albumMatches": len(albums), "folderMatches": len(folders)}
    if len(albums) != 1 or len(folders) != 1:
        return dict(report, state="ambiguous_or_missing_playlist"), 1

    def collect(method, kind, **params):
        files, ids, recordings, totals = Counter(), Counter(), Counter(), set()
        for rows, total in pages(rpc, method, kind, **params):
            totals.add(total)
            for row in rows:
                file = row["file"]
                files[file] += 1
                match = MEDIA_FILE.search(urllib.parse.urlsplit(file).path)
                if match:
                    recordings[match[1]] += 1
                if kind == "songs":
                    ids[row["songid"]] += 1
        count = sum(files.values())
        stats = {"rows": count, "duplicateFiles": count - len(files),
                 "repeatedRecordings": sum(recordings.values()) - len(recordings),
                 "pageTotalsChanged": len(totals) > 1}
        if kind == "songs":
            stats["duplicateIds"] = sum(ids.values()) - len(ids)
        return files, stats

    library, report["library"] = collect("AudioLibrary.GetSongs", "songs", filter={"albumid": albums[0]["albumid"]})
    files, report["files"] = collect("Files.GetDirectory", "files", media="music", directory=folders[0]["file"])
    report["sameFiles"] = library == files
    ok = report["sameFiles"] and not any(report[key]["pageTotalsChanged"] or report[key]["duplicateFiles"] or
                                         report[key].get("duplicateIds") for key in ("library", "files"))
    return dict(report, state="matching_playlist" if ok else "playlist_responses_differ_or_repeat_ids"), 0 if ok else 1


def check(base, *, audit=False, playlist=None, page_sizes=(CATALOG_PAGE_SIZE, CATALOG_PAGE_SIZE)):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def request(path, payload=None):
        req = urllib.request.Request(base + path, data=payload,
                                     headers={"Content-Type": "application/json"} if payload else {})
        with opener.open(req, timeout=35) as response:
            return json.load(response)

    def rpc(method, **params):
        reply = request("/jsonrpc", json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode())
        return reply.get("result"), reply.get("error", {}).get("code")

    def health():
        return request("/health").get("tubehausMusic", {})

    initial = health()
    if initial.get("state") == "disabled":
        return {"state": "disabled", "missing": initial.get("missing", [])}, 1
    if playlist is not None:
        return playlist_audit(rpc, playlist)

    report = {}
    for media in ("music", "video"):
        sources, code = rpc("Files.GetSources", media=media)
        paths = {row.get("file") for row in (sources or {}).get("sources", [])}
        if code is not None:
            return dict(report, state="unavailable", failed=f"files:{media}", errorCode=code), 1
        if media == "music":
            report["musicSource"] = "tizen://dir/tube/music" in paths
        else:
            report["musicInSharedFiles"] = "tizen://dir/tube/music" in paths
            report["videoInSharedFiles"] = "tizen://dir/tube/video" in paths
    albums, code = rpc("AudioLibrary.GetAlbums", limits={"end": 1})
    report["catalog"] = health()
    if code is not None:
        return dict(report, state="unavailable", albumErrorCode=code), 1
    report["albums"] = (albums or {}).get("limits", {}).get("total", 0)
    if not report["albums"]:
        return dict(report, state="empty"), 1
    for kind, method in (("songs", "AudioLibrary.GetSongs"), ("artists", "AudioLibrary.GetArtists")):
        page, code = rpc(method, limits={"end": 1})
        if code is not None:
            return dict(report, state="unavailable", failed=kind, errorCode=code), 1
        report[kind] = (page or {}).get("limits", {}).get("total", 0)
    ok = report["musicSource"] and report["songs"] > 0
    state = "ready" if ok else "incomplete"
    if audit and ok:
        before, after = (catalog_scan(rpc, page_size=size) for size in page_sizes)
        report["identityAuditPageSizes"] = list(page_sizes)
        report["identityAudit"] = {}
        for kind in ("albums", "songs"):
            first_ids, first_order, first = before[kind]
            last_ids, last_order, last = after[kind]
            report["identityAudit"][kind] = dict(last, sameIds=first_ids == last_ids, sameOrder=first_order == last_order,
                                                 duplicateIdsFirstPass=first["duplicateIds"])
            if first["duplicateIds"] or last["duplicateIds"]:
                state = "duplicate_ids"
            elif state != "duplicate_ids" and (first_ids != last_ids or
                                               first["pageTotalsChanged"] or last["pageTotalsChanged"]):
                state = "catalog_changed"
    return dict(report, state=state), 0 if state == "ready" else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default="http://127.0.0.1:58082", help="TIZEN-EPG base URL")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--audit", action="store_true", help="compare IDs across two full music catalog scans")
    modes.add_argument("--playlist", help="compare a saved music playlist in Albums and Files, by exact name")
    parser.add_argument("--page-sizes", nargs=2, type=int, metavar=("FIRST", "SECOND"),
                        help="request these page sizes during the two --audit scans (1–5000)")
    args = parser.parse_args()
    if args.page_sizes is not None and (not args.audit or any(not 1 <= size <= 5000 for size in args.page_sizes)):
        parser.error("--page-sizes requires --audit and two sizes from 1 to 5000")
    base = args.url.rstrip("/")
    try:
        url = urllib.parse.urlsplit(base)
        if url.scheme not in ("http", "https") or not url.hostname or url.username is not None or url.path or url.query or url.fragment:
            parser.error("use the EPG base URL without credentials, paths or query parameters")
        report, code = check(base, audit=args.audit, playlist=args.playlist,
                             page_sizes=args.page_sizes or (CATALOG_PAGE_SIZE, CATALOG_PAGE_SIZE))
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        report, code = {"state": "epg_unreachable_or_invalid_response"}, 2
    print(json.dumps(report, ensure_ascii=False))
    return code


if __name__ == "__main__":
    raise SystemExit(main())

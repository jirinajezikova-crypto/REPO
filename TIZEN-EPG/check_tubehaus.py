#!/usr/bin/env python3
"""Check TubeHaus catalog access through TIZEN-EPG without requesting playback."""
import argparse
import json
import urllib.error
import urllib.parse
import urllib.request


def check(base):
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
    return dict(report, state="ready" if ok else "incomplete"), 0 if ok else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default="http://127.0.0.1:58082", help="TIZEN-EPG base URL")
    base = parser.parse_args().url.rstrip("/")
    try:
        url = urllib.parse.urlsplit(base)
        if url.scheme not in ("http", "https") or not url.hostname or url.username is not None or url.path or url.query or url.fragment:
            parser.error("use the EPG base URL without credentials, paths or query parameters")
        report, code = check(base)
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        report, code = {"state": "epg_unreachable_or_invalid_response"}, 2
    print(json.dumps(report, ensure_ascii=False))
    return code


if __name__ == "__main__":
    raise SystemExit(main())

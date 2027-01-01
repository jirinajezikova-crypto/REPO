#!/usr/bin/env python3
"""Record EPG reachability and TV state freshness as JSON lines."""

import argparse
from datetime import datetime, timezone
from http.client import HTTPException
import json
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


def probe(request, parse):
    started = time.monotonic()
    result = {"at": datetime.now(timezone.utc).isoformat(timespec="milliseconds")}
    try:
        with urlopen(request, timeout=2) as response:
            body = response.read(262145)
        if len(body) > 262144:
            raise ValueError("Response too large")
        result.update(parse(json.loads(body)))
    except HTTPError as error:
        with error:
            result.update(status="http_error", httpStatus=error.code)
    except OSError:
        result["status"] = "unreachable"
    except (ValueError, RecursionError, HTTPException):
        result["status"] = "invalid_response"
    result["elapsedMs"] = round((time.monotonic() - started) * 1000)
    return result


def parse_health(health):
    if not isinstance(health, dict):
        raise ValueError("Invalid health response")
    bridge = health.get("tvBridge")
    if not isinstance(bridge, dict):
        return {"status": "ok"}
    state = {}
    if type(bridge.get("connected")) is bool:
        state["connected"] = bridge["connected"]
    for field in ("stateAgeSeconds", "serverUptimeSeconds"):
        value = bridge.get(field)
        if type(value) is int and value >= 0:
            state[field] = value
    gap = bridge.get("lastStateGap")
    fields = ("durationSeconds", "endedAgeSeconds")
    if isinstance(gap, dict) and all(type(gap.get(key)) is int and gap[key] >= 0 for key in fields):
        state["lastStateGap"] = {key: gap[key] for key in fields}
    reports = bridge.get("recentReports")
    if isinstance(reports, list):
        for report in reversed(reports):
            if not isinstance(report, dict) or report.get("accepted") is not True:
                continue
            latest = {}
            if report.get("page") in ("iptv", "play", "tube", "other"):
                latest["page"] = report["page"]
            for field in ("playing", "durationKnown", "sessionChanged"):
                if type(report.get(field)) is bool:
                    latest[field] = report[field]
            if latest:
                state["lastAcceptedReport"] = latest
            break
    return {"status": "ok", "tvBridge": state}


def parse_players(reply):
    if not isinstance(reply, dict) or reply.get("jsonrpc") != "2.0" or reply.get("id") != 1:
        raise ValueError("Invalid RPC response")
    if isinstance(reply.get("error"), dict) and type(reply["error"].get("code")) is int:
        return {"status": "rpc_error", "errorCode": reply["error"]["code"]}
    players = reply.get("result")
    if not isinstance(players, list) or any(not isinstance(player, dict) for player in players):
        raise ValueError("Invalid player list")
    return {"status": "ok", "activePlayerCount": len(players)}


def parse_playback_batch(batch):
    if not isinstance(batch, list) or len(batch) != 2:
        raise ValueError("Invalid playback batch")
    by_id = {}
    for reply in batch:
        if (not isinstance(reply, dict) or reply.get("jsonrpc") != "2.0"
                or type(reply.get("id")) is not int or reply["id"] not in (1, 2) or reply["id"] in by_id):
            raise ValueError("Invalid playback reply")
        by_id[reply["id"]] = reply
    result = parse_players(by_id[1])
    if not result.get("activePlayerCount"):
        return result
    timing = by_id[2].get("result")
    if not isinstance(timing, dict):
        error = by_id[2].get("error")
        if isinstance(error, dict) and type(error.get("code")) is int:
            result["timelineErrorCode"] = error["code"]
        return result
    timeline = {}
    if type(timing.get("canseek")) is bool:
        timeline["canSeek"] = timing["canseek"]
    for source, target in (("time", "positionSeconds"), ("totaltime", "durationSeconds")):
        value = timing.get(source)
        fields = ("hours", "minutes", "seconds")
        if isinstance(value, dict) and all(type(value.get(key)) is int and value[key] >= 0 for key in fields):
            timeline[target] = value["hours"] * 3600 + value["minutes"] * 60 + value["seconds"]
    if timeline:
        result["timeline"] = timeline
    return result


def sample(base_url):
    health = probe(base_url + "/health", parse_health)
    request = Request(base_url + "/jsonrpc", headers={"Content-Type": "application/json"},
                      data=json.dumps([
                          {"jsonrpc": "2.0", "id": 1, "method": "Player.GetActivePlayers"},
                          {"jsonrpc": "2.0", "id": 2, "method": "Player.GetProperties",
                           "params": {"properties": ["time", "totaltime", "canseek"]}},
                      ]).encode())
    health["jsonRpc"] = probe(request, parse_playback_batch)
    return health


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_url", help="EPG server address, e.g. http://192.168.200.100:58082")
    parser.add_argument("--interval", type=float, default=2, help="seconds between samples (default: 2)")
    parser.add_argument("--samples", type=int, default=300, help="number of samples (default: 300)")
    args = parser.parse_args()
    try:
        url = urlsplit(args.base_url)
        valid = (url.scheme in ("http", "https") and url.hostname and url.username is None
                 and not url.path.strip("/") and not url.query and not url.fragment)
    except ValueError:
        valid = False
    if not valid:
        parser.error("use the server address without credentials, path or query")
    if not 0.2 <= args.interval <= 60 or not 1 <= args.samples <= 3600:
        parser.error("choose an interval of 0.2–60 seconds and 1–3600 samples")
    try:
        for index in range(args.samples):
            if index:
                time.sleep(args.interval)
            print(json.dumps(sample(args.base_url.rstrip("/"))), flush=True)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()

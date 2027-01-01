#!/usr/bin/env python3
"""Record EPG reachability and TV state freshness as JSON lines."""

import argparse
from datetime import datetime, timezone
from http.client import HTTPException
import json
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import urlopen


def sample(url):
    started = time.monotonic()
    result = {"at": datetime.now(timezone.utc).isoformat(timespec="milliseconds")}
    try:
        with urlopen(url, timeout=2) as response:
            body = response.read(262145)
        if len(body) > 262144:
            raise ValueError("Health response too large")
        health = json.loads(body)
        if not isinstance(health, dict):
            raise ValueError("Invalid health response")
        bridge = health.get("tvBridge")
        result["status"] = "ok"
        if isinstance(bridge, dict):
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
            result["tvBridge"] = state
    except HTTPError as error:
        with error:
            result.update(status="http_error", httpStatus=error.code)
    except OSError:
        result["status"] = "unreachable"
    except (ValueError, RecursionError, HTTPException):
        result["status"] = "invalid_response"
    result["elapsedMs"] = round((time.monotonic() - started) * 1000)
    return result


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
            print(json.dumps(sample(args.base_url.rstrip("/") + "/health")), flush=True)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()

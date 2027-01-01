import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import sys
import threading
import unittest


WATCHER = Path(__file__).resolve().parents[2] / "TIZEN-EPG/watch_yatse.py"


class WatchYatseTest(unittest.TestCase):
    def test_command_records_failure_and_recovery_without_copying_unrelated_health_fields(self):
        replies = iter([
            (200, {"tvBridge": {"connected": True, "serverUptimeSeconds": 120, "recentReports": [
                {"accepted": True, "page": "tube", "playing": True, "durationKnown": True,
                 "sessionChanged": False, "title": "private fixture"},
                {"accepted": False, "page": "play", "playing": False},
            ]}}),
            (503, {"error": "private fixture"}),
            (200, {"tvBridge": {"connected": True, "serverUptimeSeconds": 1,
                                "lastStateGap": {"durationSeconds": 24, "endedAgeSeconds": 0,
                                                 "extra": "private fixture"},
                                "title": "private fixture"}}),
            (200, {"tvBridge": {"connected": True}}),
        ])
        paths = []
        rpc_requests = []
        timeline = {"jsonrpc": "2.0", "id": 2, "result": {
            "canseek": True, "time": {"hours": 0, "minutes": 1, "seconds": 17, "extra": "private fixture"},
            "totaltime": {"hours": 0, "minutes": 2, "seconds": 15}}}
        rpc_replies = iter([
            (200, [timeline, {"jsonrpc": "2.0", "id": 1, "result": [{"type": "video", "title": "private fixture"}]}]),
            (503, {}),
            (200, [{"jsonrpc": "2.0", "id": 1, "result": []}, timeline]),
            (200, [{"jsonrpc": "2.0", "id": 1, "error": {"code": -32100, "message": "private fixture"}}, timeline]),
        ])

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                paths.append(self.path)
                status, value = next(replies)
                self.reply(status, value)

            def do_POST(self):
                rpc_requests.append((self.path, json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
                self.reply(*next(rpc_replies))

            def reply(self, status, value):
                body = json.dumps(value).encode()
                self.send_response(status)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            runner = threading.Thread(target=server.serve_forever, daemon=True)
            runner.start()
            try:
                run = subprocess.run(
                    [sys.executable, str(WATCHER), f"http://127.0.0.1:{server.server_port}",
                     "--samples", "4", "--interval", "0.2"], capture_output=True, text=True, timeout=6, check=True,
                )
            finally:
                server.shutdown()
                runner.join(2)
        first, failure, recovered, rpc_error = [json.loads(line) for line in run.stdout.splitlines()]
        self.assertEqual(paths, ["/health"] * 4)
        self.assertEqual(first["tvBridge"]["serverUptimeSeconds"], 120)
        self.assertEqual(first["tvBridge"]["lastAcceptedReport"],
                         {"page": "tube", "playing": True, "durationKnown": True, "sessionChanged": False})
        self.assertEqual((failure["status"], failure["httpStatus"]), ("http_error", 503))
        self.assertEqual(first["jsonRpc"]["activePlayerCount"], 1)
        self.assertEqual(first["jsonRpc"]["timeline"], {"canSeek": True, "positionSeconds": 77, "durationSeconds": 135})
        self.assertEqual(failure["jsonRpc"]["httpStatus"], 503)
        self.assertEqual(recovered["jsonRpc"]["activePlayerCount"], 0)
        self.assertNotIn("timeline", recovered["jsonRpc"])
        self.assertEqual(rpc_error["status"], "ok")
        self.assertEqual((rpc_error["jsonRpc"]["status"], rpc_error["jsonRpc"]["errorCode"]), ("rpc_error", -32100))
        self.assertEqual(rpc_requests, [("/jsonrpc", [
            {"jsonrpc": "2.0", "id": 1, "method": "Player.GetActivePlayers"},
            {"jsonrpc": "2.0", "id": 2, "method": "Player.GetProperties",
             "params": {"properties": ["time", "totaltime", "canseek"]}},
        ])] * 4)
        self.assertEqual(recovered["tvBridge"]["lastStateGap"], {"durationSeconds": 24, "endedAgeSeconds": 0})
        self.assertNotIn("private fixture", run.stdout)

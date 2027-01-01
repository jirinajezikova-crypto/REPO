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
            (200, {"tvBridge": {"connected": True, "serverUptimeSeconds": 120}}),
            (503, {"error": "private fixture"}),
            (200, {"tvBridge": {"connected": True, "serverUptimeSeconds": 1,
                                "lastStateGap": {"durationSeconds": 24, "endedAgeSeconds": 0,
                                                 "extra": "private fixture"},
                                "title": "private fixture"}}),
        ])
        paths = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                paths.append(self.path)
                status, value = next(replies)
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
                     "--samples", "3", "--interval", "0.2"], capture_output=True, text=True, timeout=6, check=True,
                )
            finally:
                server.shutdown()
                runner.join(2)
        first, failure, recovered = [json.loads(line) for line in run.stdout.splitlines()]
        self.assertEqual(paths, ["/health"] * 3)
        self.assertEqual(first["tvBridge"]["serverUptimeSeconds"], 120)
        self.assertEqual((failure["status"], failure["httpStatus"]), ("http_error", 503))
        self.assertEqual(recovered["tvBridge"]["lastStateGap"], {"durationSeconds": 24, "endedAgeSeconds": 0})
        self.assertNotIn("private fixture", run.stdout)

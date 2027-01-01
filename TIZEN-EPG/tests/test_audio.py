import json
import threading
import unittest
import urllib.request
from unittest.mock import patch

import epg_server as bridge


class AudioTest(unittest.TestCase):
    def setUp(self):
        for name, value in {
            "tv_state": {"volume": 38, "muted": False},
            "pending_audio": {},
            "confirmed_audio": {},
            "tv_cmds": [],
            "tv_cmd_seq": 0,
            "tv_state_seen": None,
        }.items():
            stub = patch.object(bridge, name, value)
            stub.start()
            self.addCleanup(stub.stop)

    def rpc(self, method, **params):
        return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})

    def test_volume_and_mute_from_rpc_and_event_actions(self):
        self.assertEqual(self.rpc("Application.SetVolume", volume=65)["result"], 65)
        self.assertTrue(bridge.dispatch_kodi_action_or_button("Action(VolumeDown)"))
        self.assertEqual(self.rpc("Application.SetMute", mute="toggle")["result"], True)
        self.assertEqual(self.rpc("Application.GetProperties", properties=["volume", "muted"])["result"],
                         {"volume": 64, "muted": True})
        self.assertEqual([(c["action"], c.get("volume", c.get("muted"))) for c in bridge.tv_cmds],
                         [("volume", 65), ("volume", 64), ("mute", True)])

    def test_web_remote_audio_actions_reach_the_tv_in_order(self):
        with bridge.Server(("127.0.0.1", 0), bridge.Handler) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            base = f"http://127.0.0.1:{server.server_port}"
            try:
                for action in ("volumeup", "mute", "volumedown"):
                    body = {"jsonrpc": "2.0", "id": 1, "method": "Input.ExecuteAction", "params": {"action": action}}
                    req = urllib.request.Request(base + "/jsonrpc", data=json.dumps(body).encode(),
                                                 headers={"Content-Type": "application/json"})
                    with urllib.request.urlopen(req, timeout=2) as response:
                        self.assertEqual(json.load(response)["result"], "OK")
                with urllib.request.urlopen(base + "/tv/poll?since=0", timeout=2) as response:
                    commands = json.load(response)["cmds"]
                self.assertEqual([(cmd["action"], cmd.get("volume", cmd.get("muted"))) for cmd in commands],
                                 [("volume", 39), ("mute", True), ("volume", 38)])
            finally:
                server.shutdown()
                worker.join(2)

    def test_delayed_state_cannot_undo_a_newer_button_press(self):
        self.rpc("Application.SetVolume", volume="increment")
        self.rpc("Application.SetVolume", volume="increment")
        bridge.update_tv_state({"volume": 40, "audioSeq": 2})
        bridge.update_tv_state({"volume": 39, "audioSeq": 1})
        self.assertEqual(bridge.tv_state["volume"], 40)
        bridge.update_tv_state({"volume": 25, "audioSeq": 2})
        self.assertEqual(bridge.tv_state["volume"], 25)

    def test_partial_audio_reports_acknowledge_only_the_reported_control(self):
        self.rpc("Application.SetVolume", volume=42)
        self.rpc("Application.SetMute", mute=True)
        bridge.update_tv_state({"volume": 41, "audioSeq": 1})
        self.assertEqual(bridge.tv_state["volume"], 41)
        self.assertTrue(bridge.tv_state["muted"])
        self.assertNotIn("volume", bridge.pending_audio)
        self.assertIn("muted", bridge.pending_audio)
        bridge.update_tv_state({"muted": False, "audioSeq": 2})
        self.assertFalse(bridge.tv_state["muted"])
        self.assertNotIn("muted", bridge.pending_audio)

    def test_invalid_parameters_and_upper_limit(self):
        self.assertEqual(self.rpc("Application.SetVolume", volume=True)["error"]["code"], -32602)
        self.assertEqual(self.rpc("Application.SetMute", mute="false")["error"]["code"], -32602)
        self.assertFalse(bridge.tv_cmds)
        self.rpc("Application.SetVolume", volume=100)
        self.assertEqual(self.rpc("Application.SetVolume", volume="increment")["result"], 100)

    def test_confirmed_volume_and_mute_ignore_late_reports_even_after_the_grace_period(self):
        with patch.object(bridge.time, "monotonic", return_value=100) as now:
            self.rpc("Application.SetVolume", volume=50)
            self.rpc("Application.SetMute", mute=True)
            bridge.update_tv_state({"volume": 50, "muted": True, "audioSeq": 2})
            now.return_value = 130
            bridge.update_tv_state({"volume": 38, "muted": False, "audioSeq": 1, "page": "tube"})
            bridge.update_tv_state({"volume": 38, "muted": False, "audioSeq": 2, "epoch": "previous-server"})
            self.assertEqual(self.rpc("Application.GetProperties", properties=["volume", "muted"])["result"],
                             {"volume": 50, "muted": True})
            self.assertEqual(bridge.tv_state["page"], "tube")
            bridge.update_tv_state({"volume": 54, "muted": False, "audioSeq": 2})
            self.assertEqual(self.rpc("Application.GetProperties", properties=["volume", "muted"])["result"],
                             {"volume": 54, "muted": False})

    def test_unconfirmed_audio_command_expires_back_to_last_reported_hardware_state(self):
        with patch.object(bridge.time, "monotonic", return_value=100) as now:
            self.rpc("Application.SetVolume", volume=42)
            bridge.update_tv_state({"volume": 42, "audioSeq": 1})
            self.rpc("Application.SetVolume", volume=50)
            bridge.update_tv_state({"volume": 42, "audioSeq": 1})
            self.assertEqual(bridge.tv_state["volume"], 50)
            now.return_value = 116
            bridge.update_tv_state({"volume": 42, "audioSeq": 1})
            self.assertEqual(bridge.tv_state["volume"], 42)
            self.assertEqual(self.rpc("Application.SetVolume", volume="increment")["result"], 43)

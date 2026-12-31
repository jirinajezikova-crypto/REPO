import unittest
from unittest.mock import patch

import epg_server as bridge


class AudioTest(unittest.TestCase):
    def setUp(self):
        for name, value in {
            "tv_state": {"volume": 38, "muted": False},
            "pending_audio": {},
            "tv_cmds": [],
            "tv_cmd_seq": 0,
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

    def test_delayed_state_cannot_undo_a_newer_button_press(self):
        self.rpc("Application.SetVolume", volume="increment")
        self.rpc("Application.SetVolume", volume="increment")
        bridge.update_tv_state({"volume": 40, "audioSeq": 2})
        bridge.update_tv_state({"volume": 39, "audioSeq": 1})
        self.assertEqual(bridge.tv_state["volume"], 40)
        bridge.update_tv_state({"volume": 25, "audioSeq": 2})
        self.assertEqual(bridge.tv_state["volume"], 25)

    def test_invalid_parameters_and_upper_limit(self):
        self.assertEqual(self.rpc("Application.SetVolume", volume=True)["error"]["code"], -32602)
        self.assertEqual(self.rpc("Application.SetMute", mute="false")["error"]["code"], -32602)
        self.assertFalse(bridge.tv_cmds)
        self.rpc("Application.SetVolume", volume=100)
        self.assertEqual(self.rpc("Application.SetVolume", volume="increment")["result"], 100)

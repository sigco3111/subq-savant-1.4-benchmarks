#!/usr/bin/env python3
"""Unit tests for bridge.py. No hardware and no third-party packages needed:

    python3 -m unittest -v test_bridge
"""
import json
import unittest

from bridge import Bridge, LineReader, ObsCommands, ObsSession, build_auth

# Golden value for password="secret", salt="salt123", challenge="challenge456".
# Computed independently with hashlib before this test was written.
GOLDEN_AUTH = "xgzgHJ5CaCNvrzkqxH6D2xMsV17ODXfIyB12Cj4aV1o="


class FakeWs:
    """Scriptable websocket: recv() returns the queued frames, send() records them."""

    def __init__(self, frames):
        self.frames = list(frames)
        self.sent = []

    def recv(self):
        if not self.frames:
            raise TimeoutError("no more frames")
        return json.dumps(self.frames.pop(0))

    def send(self, frame):
        self.sent.append(json.loads(frame))


def hello(authentication=None):
    d = {"obsWebSocketVersion": "5.5.0", "rpcVersion": 1}
    if authentication:
        d["authentication"] = authentication
    return {"op": 0, "d": d}


IDENTIFIED = {"op": 2, "d": {"negotiatedRpcVersion": 1}}


class AuthTest(unittest.TestCase):
    def test_golden_auth(self):
        self.assertEqual(build_auth("secret", "salt123", "challenge456"), GOLDEN_AUTH)


class ObsSessionTest(unittest.TestCase):
    def test_handshake_without_auth(self):
        ws = FakeWs([hello(), IDENTIFIED])
        session = ObsSession(ws)
        self.assertTrue(session.identified)
        self.assertEqual(ws.sent[0]["op"], 1)
        self.assertEqual(ws.sent[0]["d"]["rpcVersion"], 1)
        self.assertNotIn("authentication", ws.sent[0]["d"])

    def test_handshake_with_auth(self):
        ws = FakeWs([hello({"challenge": "challenge456", "salt": "salt123"}), IDENTIFIED])
        ObsSession(ws, password="secret")
        self.assertEqual(ws.sent[0]["d"]["authentication"], GOLDEN_AUTH)

    def test_auth_required_but_no_password(self):
        ws = FakeWs([hello({"challenge": "c", "salt": "s"})])
        with self.assertRaises(RuntimeError):
            ObsSession(ws)

    def test_request_and_event_dispatch(self):
        events = []
        ws = FakeWs([
            hello(), IDENTIFIED,
            {"op": 5, "d": {"eventType": "RecordStateChanged", "eventData": {"outputActive": True}}},
            {"op": 7, "d": {"requestType": "ToggleRecord", "requestId": "1",
                            "requestStatus": {"result": True, "code": 100},
                            "responseData": {"outputActive": True}}},
        ])
        session = ObsSession(ws, on_event=lambda name, data: events.append((name, data)))
        data = session.request("ToggleRecord")
        self.assertEqual(data["outputActive"], True)
        self.assertEqual(events[0][0], "RecordStateChanged")
        self.assertEqual(ws.sent[1]["d"]["requestType"], "ToggleRecord")

    def test_failed_request_raises(self):
        ws = FakeWs([hello(), IDENTIFIED,
                     {"op": 7, "d": {"requestType": "StopRecord", "requestId": "1",
                                     "requestStatus": {"result": False, "code": 500}}}])
        session = ObsSession(ws)
        with self.assertRaises(RuntimeError):
            session.request("StopRecord")


class FakeObs:
    def __init__(self, scenes=("Main", "Cam 2", "Wide"), current="Cam 2"):
        self.scenes = list(scenes)
        self.current_scene = current
        self.recording = False
        self.toggled = 0
        self.stopped = 0

    def toggle_record(self):
        self.toggled += 1
        self.recording = not self.recording
        return self.recording

    def stop_record(self):
        self.stopped += 1
        self.recording = False

    def step_scene(self, delta):
        idx = self.scenes.index(self.current_scene)
        self.current_scene = self.scenes[(idx + delta) % len(self.scenes)]
        return self.current_scene


class BridgeTest(unittest.TestCase):
    def setUp(self):
        self.obs = FakeObs()
        self.sent = []
        self.now = [100.0]
        self.bridge = Bridge(self.obs, self.sent.append, clock=lambda: self.now[0])

    def test_rec_button_toggles_once_per_press(self):
        self.bridge.on_device_line("BTN REC")
        self.assertEqual(self.obs.toggled, 1)
        self.bridge.on_device_line("BTN REC")  # duplicate inside 250 ms
        self.assertEqual(self.obs.toggled, 1)
        self.now[0] += 0.3
        self.bridge.on_device_line("BTN REC")
        self.assertEqual(self.obs.toggled, 2)

    def test_stop_and_scene_buttons(self):
        self.bridge.on_device_line("BTN STOP")
        self.assertEqual(self.obs.stopped, 1)
        self.bridge.on_device_line("BTN SCENE_NEXT")
        self.assertEqual(self.obs.current_scene, "Wide")
        self.now[0] += 1
        self.bridge.on_device_line("BTN SCENE_PREV")
        self.assertEqual(self.obs.current_scene, "Cam 2")

    def test_hello_links_and_pushes_state(self):
        self.obs.recording = True
        self.bridge.on_device_line("HELLO v1 USB-OBS-CONTROLLER")
        self.assertEqual(self.sent, ["STATE LINK 1", "STATE REC", "STATE SCENE Cam 2"])

    def test_obs_events_are_forwarded_to_the_device(self):
        self.bridge.on_obs_event("RecordStateChanged", {"outputActive": True})
        self.assertIn("STATE REC", self.sent)
        self.bridge.on_obs_event("CurrentProgramSceneChanged", {"sceneName": "Main"})
        self.assertIn("STATE SCENE Main", self.sent)

    def test_ping_gets_pong(self):
        self.bridge.on_device_line("PING")
        self.assertEqual(self.sent, ["PONG"])

    def test_idle_state_and_unknown_lines(self):
        self.bridge.on_obs_event("RecordStateChanged", {"outputActive": False})
        self.assertIn("STATE IDLE", self.sent)
        self.bridge.on_device_line("OLED FAIL")
        self.assertEqual(self.obs.toggled, 0)


class LineReaderTest(unittest.TestCase):
    def test_partial_lines_are_kept(self):
        reader = LineReader()
        self.assertEqual(reader.feed(b"BTN "), [])
        self.assertEqual(reader.feed(b"REC\r\nSTATE LINK 1\n"), ["BTN REC", "STATE LINK 1"])

    def test_blank_lines_are_dropped(self):
        reader = LineReader()
        self.assertEqual(reader.feed(b"\n\nPING\n\n"), ["PING"])


class ObsCommandsTest(unittest.TestCase):
    def test_step_scene_wraps(self):
        class StubSession:
            def __init__(self):
                self.calls = []

            def request(self, name, data=None):
                self.calls.append((name, data))
                if name == "GetSceneList":
                    return {"scenes": [{"sceneName": "Wide"}, {"sceneName": "Cam 2"}, {"sceneName": "Main"}],
                            "currentProgramSceneName": "Wide"}
                return {}

        cmds = ObsCommands(StubSession())
        self.assertEqual(cmds.refresh_scenes(), ["Main", "Cam 2", "Wide"])
        self.assertEqual(cmds.step_scene(+1), "Main")   # wraps from the last scene
        self.assertEqual(cmds.step_scene(-1), "Wide")   # and back


if __name__ == "__main__":
    unittest.main()

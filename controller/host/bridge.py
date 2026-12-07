#!/usr/bin/env python3
"""Host bridge for the USB OBS shoot controller.

Serial (USB CDC from the Pico)  <->  OBS Studio (obs-websocket v5).

Device -> host lines:  HELLO v1 ... | BTN REC | BTN STOP | BTN SCENE_NEXT | BTN SCENE_PREV | PONG
Host -> device lines:  STATE LINK 0|1 | STATE REC | STATE IDLE | STATE SCENE <name> | PING

Run:  python bridge.py --obs ws://127.0.0.1:4455 --password <obs-websocket password>
      python bridge.py --serial /dev/cu.usbmodem1101 --obs ... (serial is auto-detected)
"""
import argparse
import base64
import hashlib
import json
import logging
import threading
import time

LOG = logging.getLogger("bridge")
PROTOCOL_VERSION = 1
DEDUPE_WINDOW_S = 0.25
HEARTBEAT_S = 2.0


# --------------------------------------------------------------------------- OBS protocol
def build_auth(password, salt, challenge):
    """obs-websocket v5 authentication string (see the protocol.md of the project)."""
    secret = base64.b64encode(hashlib.sha256((password + salt).encode()).digest()).decode()
    return base64.b64encode(hashlib.sha256((secret + challenge).encode()).digest()).decode()


class ObsSession:
    """Minimal obs-websocket v5 client over a duck-typed websocket (send/recv of str frames)."""

    def __init__(self, ws, password=None, on_event=None):
        self.ws = ws
        self.password = password
        self.on_event = on_event
        self.request_id = 0
        self.identified = False
        self.hello = json.loads(ws.recv())
        if self.hello.get("op") != 0:
            raise RuntimeError("expected Hello (op 0), got %r" % (self.hello,))
        identify = {"rpcVersion": 1, "eventSubscriptions": 0x7FF}
        auth = self.hello["d"].get("authentication")
        if auth:
            if not password:
                raise RuntimeError("OBS requires a password")
            identify["authentication"] = build_auth(password, auth["salt"], auth["challenge"])
        ws.send(json.dumps({"op": 1, "d": identify}))
        identified = json.loads(ws.recv())
        if identified.get("op") != 2:
            raise RuntimeError("OBS did not accept Identify: %r" % (identified,))
        self.identified = True

    def request(self, request_type, request_data=None):
        self.request_id += 1
        rid = str(self.request_id)
        payload = {"op": 6, "d": {"requestType": request_type, "requestId": rid}}
        if request_data:
            payload["d"]["requestData"] = request_data
        self.ws.send(json.dumps(payload))
        while True:  # events may arrive before the response
            msg = json.loads(self.ws.recv())
            if msg.get("op") == 7 and msg["d"].get("requestId") == rid:
                res = msg["d"]
                if not res.get("requestStatus", {}).get("result"):
                    raise RuntimeError("%s failed: %s" % (request_type, res.get("requestStatus")))
                return res.get("responseData", {})
            if msg.get("op") == 5:
                self._dispatch(msg["d"])

    def pump(self):
        """Reads one pending message (used with a socket timeout)."""
        msg = json.loads(self.ws.recv())
        if msg.get("op") == 5:
            self._dispatch(msg["d"])
        elif msg.get("op") == 7:
            LOG.debug("late response %r", msg)

    def _dispatch(self, d):
        if self.on_event:
            self.on_event(d.get("eventType", ""), d.get("eventData", {}))


class ObsCommands:
    """OBS actions the controller needs, with a cached scene list."""

    def __init__(self, session):
        self.session = session
        self.scenes = []
        self.current_scene = None
        self.recording = False
        self.lock = threading.Lock()  # one reader/writer on the websocket at a time

    def refresh_scenes(self):
        with self.lock:
            data = self.session.request("GetSceneList")
        self.scenes = [s["sceneName"] for s in reversed(data.get("scenes", []))]
        self.current_scene = data.get("currentProgramSceneName")
        return self.scenes

    def refresh_status(self):
        with self.lock:
            self.recording = bool(self.session.request("GetRecordStatus").get("outputActive"))
            self.current_scene = self.session.request("GetCurrentProgramScene").get("currentProgramSceneName")

    def toggle_record(self):
        with self.lock:
            self.session.request("ToggleRecord")
        return self.recording

    def stop_record(self):
        if self.recording:
            with self.lock:
                self.session.request("StopRecord")

    def step_scene(self, delta):
        if not self.scenes:
            self.refresh_scenes()
        if not self.scenes:
            return None
        try:
            idx = self.scenes.index(self.current_scene)
        except ValueError:
            idx = 0
        target = self.scenes[(idx + delta) % len(self.scenes)]
        with self.lock:
            self.session.request("SetCurrentProgramScene", {"sceneName": target})
        self.current_scene = target
        return target


# --------------------------------------------------------------------------- serial lines
class LineReader:
    """Incremental newline splitter; keeps partial lines between reads."""

    def __init__(self):
        self.buffer = ""

    def feed(self, data):
        if isinstance(data, bytes):
            data = data.decode("utf-8", "replace")
        self.buffer += data
        parts = self.buffer.replace("\r", "\n").split("\n")
        self.buffer = parts.pop()
        return [p.strip() for p in parts if p.strip()]


# --------------------------------------------------------------------------- bridge
class Bridge:
    """Maps device button events to OBS commands and OBS state back to the device."""

    def __init__(self, obs, send_to_device, clock=time.monotonic):
        self.obs = obs
        self.send = send_to_device
        self.clock = clock
        self._last = ("", 0.0)
        self._lock = threading.Lock()

    def _accept(self, name):
        now = self.clock()
        with self._lock:
            if name == self._last[0] and now - self._last[1] < DEDUPE_WINDOW_S:
                LOG.info("ignored duplicate %s", name)
                return False
            self._last = (name, now)
            return True

    def on_device_line(self, line):
        if line == "PING":
            self.send("PONG")
        elif line.startswith("HELLO"):
            self.push_state()  # begins with STATE LINK 1
        elif line == "BTN REC":
            if self._accept(line):
                self.obs.toggle_record()
        elif line == "BTN STOP":
            if self._accept(line):
                self.obs.stop_record()
        elif line == "BTN SCENE_NEXT":
            if self._accept(line):
                self.obs.step_scene(+1)
        elif line == "BTN SCENE_PREV":
            if self._accept(line):
                self.obs.step_scene(-1)
        else:
            LOG.debug("device: %s", line)

    def on_obs_event(self, event, data):
        if event == "RecordStateChanged":
            self.obs.recording = bool(data.get("outputActive"))
            self.push_state()
        elif event == "CurrentProgramSceneChanged":
            self.obs.current_scene = data.get("sceneName")
            self.push_state()
        else:
            LOG.debug("obs event %s", event)

    def push_state(self):
        self.send("STATE LINK 1")
        self.send("STATE REC" if self.obs.recording else "STATE IDLE")
        if self.obs.current_scene:
            self.send("STATE SCENE %s" % self.obs.current_scene)


# --------------------------------------------------------------------------- runtime
def find_serial():
    import serial.tools.list_ports

    for port in serial.tools.list_ports.comports():
        if port.vid == 0x2E8A:  # Raspberry Pi vendor id
            return port.device
    return None


def run(args):
    import serial  # pyserial
    import websocket  # websocket-client

    stop = threading.Event()
    write_lock = threading.Lock()
    device = {"handle": None}
    commands = ObsCommands(None)
    bridge = Bridge(commands, None)

    def send_to_device(line):
        handle = device["handle"]
        if handle is None:
            LOG.debug("device offline, dropping %r", line)
            return
        with write_lock:
            try:
                handle.write((line + "\n").encode())
            except Exception as exc:  # noqa: BLE001 - the reader reopens dead ports
                LOG.warning("serial write failed: %s", exc)

    bridge.send = send_to_device

    def serial_loop():
        reader = LineReader()
        while not stop.is_set():
            port = args.serial or find_serial()
            if not port:
                time.sleep(2)
                continue
            try:
                with serial.Serial(port, 115200, timeout=0.2) as handle:
                    device["handle"] = handle
                    LOG.info("serial connected: %s", port)
                    while not stop.is_set():
                        for line in reader.feed(handle.read(256) or b""):
                            bridge.on_device_line(line)
            except Exception as exc:  # noqa: BLE001 - keep retrying
                LOG.warning("serial %s: %s", port, exc)
                time.sleep(1)
            finally:
                device["handle"] = None

    def obs_connect():
        ws = websocket.create_connection(args.obs, timeout=args.obs_timeout)
        ws.settimeout(0.2)
        commands.session = ObsSession(ws, args.password, bridge.on_obs_event)
        commands.refresh_scenes()
        commands.refresh_status()
        bridge.push_state()
        LOG.info("OBS connected: %s", args.obs)

    def obs_loop():
        last_ping = 0.0
        while not stop.is_set():
            try:
                if commands.session is None:
                    obs_connect()
                with commands.lock:
                    commands.session.pump()
            except websocket.WebSocketTimeoutException:
                pass
            except Exception as exc:  # noqa: BLE001 - reconnect on any real failure
                LOG.warning("OBS connection lost (%s), retrying", exc)
                commands.session = None
                time.sleep(2)
            if time.monotonic() - last_ping > HEARTBEAT_S:
                last_ping = time.monotonic()
                send_to_device("PING")

    threads = [threading.Thread(target=serial_loop, daemon=True), threading.Thread(target=obs_loop, daemon=True)]
    for t in threads:
        t.start()
    try:
        while any(t.is_alive() for t in threads):
            time.sleep(0.2)
    except KeyboardInterrupt:
        stop.set()
    LOG.info("bridge stopped")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--obs", default="ws://127.0.0.1:4455", help="obs-websocket URL (default ws://127.0.0.1:4455)")
    parser.add_argument("--password", default=None, help="obs-websocket password (or OBS_WS_PASSWORD)")
    parser.add_argument("--serial", default=None, help="serial port; auto-detected by Raspberry Pi USB VID when omitted")
    parser.add_argument("--obs-timeout", type=float, default=5.0)
    parser.add_argument("-v", "--verbose", action="store_true")
    args = parser.parse_args(argv)
    import os

    args.password = args.password or os.environ.get("OBS_WS_PASSWORD")
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    run(args)


if __name__ == "__main__":
    main()

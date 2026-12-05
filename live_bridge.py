#!/usr/bin/env python3
"""
DroneTrack Studio — Live OptiTrack & Telemetry Bridge (live_bridge.py)

Mostek w czasie rzeczywistym łączący strumień pozycji OptiTrack (UDP :12111)
oraz telemetrię kontrolera gestów Crazyflie (UDP :12112) z interfejsem 3D
DroneTrack Studio przez WebSocket (/ws) + wbudowany serwer HTTP plików statycznych.

Obsługuje także tryb offline `--demo` / `--replay-csv`, który odtwarza zapisany
lot CSV w tym samym protokole WebSocket do testów poza laboratorium.
"""

from __future__ import annotations

import argparse
import asyncio
import collections
import csv
import json
import mimetypes
import signal
import socket
import sys
import time
import webbrowser
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional

from aiohttp import WSMsgType, web

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_DEMO_CSV = BASE_DIR / "courses" / "flight_session_20261203_140705_sample.csv"


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        out = float(val)
        return out if out == out else default
    except (TypeError, ValueError):
        return default


def _safe_int(val: Any, default: int = 0) -> int:
    try:
        return int(float(val))
    except (TypeError, ValueError):
        return default


@dataclass
class BridgeState:
    ot_port: int = 12111
    telemetry_port: int = 12112
    target_body: str = ""
    up_axis: str = "z"  # "z" (ENU) lub "y" (OptiTrack Y-up)
    ws_hz: float = 30.0

    # Ostatnia znana poza
    source: str = "idle"  # "optitrack" | "replay" | "idle"
    body_name: str = ""
    available_bodies: list[str] = field(default_factory=list)
    visible: int = 0
    raw_x: float = 0.0
    raw_y: float = 0.0
    raw_z: float = 0.0
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0
    roll: float = 0.0
    pitch: float = 0.0
    yaw: float = 0.0

    last_ot_ts: float = 0.0
    ot_timestamps: collections.deque = field(default_factory=collections.deque)

    # Ostatnia znana telemetria kontrolera gestów
    flight_state: str = "IDLE"
    command: str = "none"
    gesture: str = "none"
    gesture_conf: float = 0.0
    window_status: str = ""
    battery_vbat: float = 0.0
    battery_pct: float = 0.0
    battery_state: str = ""
    last_tel_ts: float = 0.0

    # Stan replay / demo
    demo_csv_path: Path = DEFAULT_DEMO_CSV
    demo_active: bool = False
    demo_rate_mult: float = 1.0
    demo_trim_idle: bool = False
    demo_loop: bool = True

    dirty: bool = True
    clients: set[web.WebSocketResponse] = field(default_factory=set)

    def apply_up_axis_mapping(self) -> None:
        if self.up_axis == "y":
            self.x = self.raw_x
            self.y = self.raw_z
            self.z = self.raw_y
        else:
            self.x = self.raw_x
            self.y = self.raw_y
            self.z = self.raw_z

    def current_ot_hz(self, now: float) -> float:
        cutoff = now - 1.0
        while self.ot_timestamps and self.ot_timestamps[0] < cutoff:
            self.ot_timestamps.popleft()
        return round(float(len(self.ot_timestamps)), 1)

    def to_hello(self) -> dict[str, Any]:
        return {
            "type": "hello",
            "version": 1,
            "ot_port": self.ot_port,
            "telemetry_port": self.telemetry_port,
            "up_axis": self.up_axis,
            "body": self.target_body,
            "ws_hz": self.ws_hz,
            "demo_active": self.demo_active,
            "demo_csv": self.demo_csv_path.name,
            "available_bodies": list(self.available_bodies),
        }

    def to_telemetry(self, now: float) -> dict[str, Any]:
        ot_connected = (now - self.last_ot_ts) < 1.0 if self.last_ot_ts > 0 else False
        tel_connected = (now - self.last_tel_ts) < 2.0 if self.last_tel_ts > 0 else False
        ot_hz = self.current_ot_hz(now) if ot_connected else 0.0
        source = self.source if ot_connected else "idle"
        return {
            "type": "telemetry",
            "ts": round(now, 4),
            "source": source,
            "ot_connected": ot_connected,
            "ot_hz": ot_hz,
            "body_name": self.body_name,
            "available_bodies": list(self.available_bodies),
            "visible": self.visible,
            "x": round(self.x, 4),
            "y": round(self.y, 4),
            "z": round(self.z, 4),
            "roll": round(self.roll, 4),
            "pitch": round(self.pitch, 4),
            "yaw": round(self.yaw, 4),
            "telemetry_connected": tel_connected,
            "flight_state": self.flight_state,
            "command": self.command,
            "gesture": self.gesture,
            "gesture_conf": round(self.gesture_conf, 3),
            "window_status": self.window_status,
            "battery_vbat": round(self.battery_vbat, 3),
            "battery_pct": round(self.battery_pct, 1),
            "battery_state": self.battery_state,
            "demo_active": self.demo_active,
            "up_axis": self.up_axis,
        }


def create_reusable_udp_socket(port: int, bind_host: str = "0.0.0.0") -> socket.socket:
    """Tworzy gniazdo UDP z SO_REUSEADDR i SO_REUSEPORT, aby współistnieć z optitrack_flight_logger.py."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    if hasattr(socket, "SO_REUSEPORT"):
        try:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
        except OSError:
            pass
    sock.setblocking(False)
    sock.bind((bind_host, port))
    return sock


class OptiTrackUdpProtocol(asyncio.DatagramProtocol):
    def __init__(self, state: BridgeState) -> None:
        self.state = state

    def datagram_received(self, data: bytes, addr: Any) -> None:
        try:
            payload = json.loads(data.decode("utf-8"))
        except Exception:
            return
        if not isinstance(payload, dict):
            return

        bodies: list[str] = []
        for k, v in payload.items():
            if k == "rigid_bodies":
                continue
            if isinstance(v, list) and len(v) >= 7:
                bodies.append(str(k))

        if not bodies:
            return

        self.state.available_bodies = bodies

        chosen = None
        if self.state.target_body and self.state.target_body in payload:
            v = payload[self.state.target_body]
            if isinstance(v, list) and len(v) >= 7:
                chosen = self.state.target_body
        if chosen is None and self.state.body_name and self.state.body_name in bodies:
            chosen = self.state.body_name
        if chosen is None:
            chosen = bodies[0]

        vals = payload.get(chosen)
        if not isinstance(vals, list) or len(vals) < 7:
            return

        now = time.monotonic()
        self.state.source = "optitrack"
        self.state.body_name = chosen
        self.state.visible = _safe_int(vals[0], 0)
        self.state.raw_x = _safe_float(vals[1], 0.0)
        self.state.raw_y = _safe_float(vals[2], 0.0)
        self.state.raw_z = _safe_float(vals[3], 0.0)
        self.state.roll = _safe_float(vals[4], 0.0)
        self.state.pitch = _safe_float(vals[5], 0.0)
        self.state.yaw = _safe_float(vals[6], 0.0)
        self.state.apply_up_axis_mapping()

        self.state.last_ot_ts = now
        self.state.ot_timestamps.append(now)
        self.state.current_ot_hz(now)
        self.state.dirty = True


class TelemetryUdpProtocol(asyncio.DatagramProtocol):
    def __init__(self, state: BridgeState) -> None:
        self.state = state

    def datagram_received(self, data: bytes, addr: Any) -> None:
        try:
            payload = json.loads(data.decode("utf-8"))
        except Exception:
            return
        if not isinstance(payload, dict):
            return

        self.state.flight_state = str(payload.get("flight_state", self.state.flight_state) or "IDLE")
        self.state.command = str(payload.get("active_command", payload.get("command", "none")) or "none")
        self.state.gesture = str(payload.get("detected_gesture", payload.get("gesture", "none")) or "none")
        self.state.gesture_conf = _safe_float(payload.get("gesture_conf", 0.0), 0.0)
        self.state.window_status = str(payload.get("window_status", "") or "")
        self.state.battery_vbat = _safe_float(payload.get("battery_vbat", self.state.battery_vbat), 0.0)
        self.state.battery_pct = _safe_float(payload.get("battery_pct", self.state.battery_pct), 0.0)
        self.state.battery_state = str(payload.get("battery_state", self.state.battery_state) or "")
        self.state.last_tel_ts = time.monotonic()
        self.state.dirty = True


def load_replay_csv(csv_path: Path, trim_idle: bool = False) -> list[dict[str, Any]]:
    if not csv_path.exists():
        raise FileNotFoundError(f"Brak pliku CSV do odtworzenia: {csv_path}")

    rows: list[dict[str, Any]] = []
    with csv_path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for idx, row in enumerate(reader):
            x = _safe_float(row.get("pos_x"), float("nan"))
            y = _safe_float(row.get("pos_y"), float("nan"))
            z = _safe_float(row.get("pos_z"), float("nan"))
            if not (x == x and y == y and z == z):
                continue
            t_rel = _safe_float(row.get("time_rel"), idx * 0.02)
            cmd = str(row.get("command") or "none").strip() or "none"
            fst = str(row.get("flight_state") or "FLYING").strip() or "FLYING"
            gest = str(row.get("gesture") or "").strip()
            rows.append({
                "t": t_rel,
                "x": x,
                "y": y,
                "z": z,
                "roll": _safe_float(row.get("roll"), 0.0),
                "pitch": _safe_float(row.get("pitch"), 0.0),
                "yaw": _safe_float(row.get("yaw"), 0.0),
                "command": cmd,
                "flight_state": fst,
                "gesture": gest or ("openhand" if cmd == "forward" else "none"),
                "gesture_conf": _safe_float(row.get("gesture_conf"), 0.92 if gest or cmd != "none" else 0.0),
                "battery_vbat": _safe_float(row.get("battery_vbat"), 3.88),
                "battery_pct": _safe_float(row.get("battery_pct"), 76.0),
            })

    if trim_idle and len(rows) > 2:
        active_indices = [
            i for i, r in enumerate(rows)
            if r["command"] not in ("", "none", "idle") or r["z"] >= 0.12
        ]
        if active_indices and (active_indices[-1] - active_indices[0]) >= 1:
            rows = rows[active_indices[0]:active_indices[-1] + 1]

    return rows


async def demo_replay_loop(state: BridgeState) -> None:
    try:
        rows = load_replay_csv(state.demo_csv_path, trim_idle=state.demo_trim_idle)
    except Exception as exc:
        print(f"[live_bridge] Błąd ładowania CSV demo: {exc}", file=sys.stderr)
        state.demo_active = False
        return

    if len(rows) < 2:
        print(f"[live_bridge] Za mało próbek w {state.demo_csv_path}", file=sys.stderr)
        state.demo_active = False
        return

    state.demo_active = True
    state.ot_timestamps.clear()

    try:
        while state.demo_active:
            t0 = rows[0]["t"]
            wall0 = time.monotonic()
            rate = max(0.1, float(state.demo_rate_mult or 1.0))

            for r in rows:
                if not state.demo_active:
                    break
                target_wall = wall0 + max(0.0, r["t"] - t0) / rate
                delay = target_wall - time.monotonic()
                if delay > 0:
                    await asyncio.sleep(delay)

                now = time.monotonic()
                state.source = "replay"
                state.body_name = "Crazyflie (Demo)"
                state.available_bodies = ["Crazyflie (Demo)"]
                state.visible = 1
                state.raw_x = r["x"]
                state.raw_y = r["y"]
                state.raw_z = r["z"]
                state.roll = r["roll"]
                state.pitch = r["pitch"]
                state.yaw = r["yaw"]
                state.apply_up_axis_mapping()
                state.last_ot_ts = now
                state.ot_timestamps.append(now)
                state.current_ot_hz(now)

                state.flight_state = r["flight_state"]
                state.command = r["command"]
                state.gesture = r["gesture"]
                state.gesture_conf = r["gesture_conf"]
                state.battery_vbat = r["battery_vbat"]
                state.battery_pct = r["battery_pct"]
                state.last_tel_ts = now
                state.dirty = True

            if not state.demo_loop:
                break
            await asyncio.sleep(0.4)
    except asyncio.CancelledError:
        pass
    finally:
        state.demo_active = False
        state.dirty = True


class LiveBridgeServer:
    def __init__(self, state: BridgeState) -> None:
        self.state = state
        self.demo_task: Optional[asyncio.Task[None]] = None
        self.broadcast_task: Optional[asyncio.Task[None]] = None
        self.ot_transport: Optional[asyncio.DatagramTransport] = None
        self.tel_transport: Optional[asyncio.DatagramTransport] = None

    async def broadcast_json(self, payload: dict[str, Any]) -> None:
        if not self.state.clients:
            return
        msg = json.dumps(payload, separators=(",", ":"))
        dead: list[web.WebSocketResponse] = []
        for ws in list(self.state.clients):
            if ws.closed:
                dead.append(ws)
                continue
            try:
                await ws.send_str(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.state.clients.discard(ws)

    async def start_demo(self, rate_mult: Optional[float] = None, trim_idle: Optional[bool] = None) -> None:
        await self.stop_demo()
        if rate_mult is not None:
            self.state.demo_rate_mult = max(0.1, min(20.0, float(rate_mult)))
        if trim_idle is not None:
            self.state.demo_trim_idle = bool(trim_idle)
        self.state.demo_active = True
        self.demo_task = asyncio.create_task(demo_replay_loop(self.state))
        await self.broadcast_json(self.state.to_hello())

    async def stop_demo(self) -> None:
        was_active = self.state.demo_active or (self.demo_task is not None and not self.demo_task.done())
        self.state.demo_active = False
        if self.demo_task is not None and not self.demo_task.done():
            self.demo_task.cancel()
            try:
                await self.demo_task
            except asyncio.CancelledError:
                pass
        self.demo_task = None
        if was_active:
            self.state.last_ot_ts = 0.0
            self.state.source = "idle"
            self.state.dirty = True
            await self.broadcast_json(self.state.to_hello())

    async def broadcaster_loop(self) -> None:
        interval = 1.0 / max(5.0, min(60.0, self.state.ws_hz))
        last_sent = 0.0
        try:
            while True:
                await asyncio.sleep(interval)
                now = time.monotonic()
                if not self.state.clients:
                    continue
                if self.state.dirty or (now - last_sent) >= 0.5:
                    self.state.dirty = False
                    last_sent = now
                    await self.broadcast_json(self.state.to_telemetry(now))
        except asyncio.CancelledError:
            pass

    async def handle_index(self, request: web.Request) -> web.Response:
        index_path = BASE_DIR / "index.html"
        return web.FileResponse(index_path, headers={"Cache-Control": "no-cache"})

    async def handle_static(self, request: web.Request) -> web.Response:
        rel = request.match_info.get("filename", "")
        if not rel:
            return await self.handle_index(request)
        try:
            target = (BASE_DIR / rel).resolve()
            target.relative_to(BASE_DIR)
        except Exception:
            raise web.HTTPForbidden(text="Forbidden path")

        if target.is_dir():
            target = target / "index.html"
        if not target.exists() or not target.is_file():
            raise web.HTTPNotFound(text="Not found")

        ctype, _ = mimetypes.guess_type(str(target))
        headers = {"Cache-Control": "no-cache"}
        if ctype:
            headers["Content-Type"] = ctype
        return web.FileResponse(target, headers=headers)

    async def handle_ws(self, request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse(heartbeat=20.0)
        await ws.prepare(request)
        self.state.clients.add(ws)

        await ws.send_str(json.dumps(self.state.to_hello(), separators=(",", ":")))
        await ws.send_str(json.dumps(self.state.to_telemetry(time.monotonic()), separators=(",", ":")))

        try:
            async for msg in ws:
                if msg.type != WSMsgType.TEXT:
                    continue
                try:
                    cmd = json.loads(msg.data)
                except Exception:
                    continue
                if not isinstance(cmd, dict):
                    continue

                mtype = cmd.get("type")
                if mtype == "set_config":
                    if cmd.get("up_axis") in ("z", "y"):
                        self.state.up_axis = str(cmd["up_axis"])
                        self.state.apply_up_axis_mapping()
                        self.state.dirty = True
                    if "body" in cmd and isinstance(cmd["body"], str):
                        self.state.target_body = cmd["body"].strip()
                    await self.broadcast_json(self.state.to_hello())
                elif mtype == "demo_control":
                    action = cmd.get("action")
                    if action == "start":
                        rate = cmd.get("rate_mult", self.state.demo_rate_mult or 2.0)
                        trim = cmd.get("trim_idle", True)
                        await self.start_demo(rate_mult=rate, trim_idle=trim)
                    elif action == "stop":
                        await self.stop_demo()
        finally:
            self.state.clients.discard(ws)

        return ws


async def run_bridge(args: argparse.Namespace) -> None:
    ws_hz = max(5.0, min(60.0, float(args.ws_hz)))
    replay_path = Path(args.replay_csv).expanduser().resolve() if args.replay_csv else DEFAULT_DEMO_CSV
    rate_mult = args.rate_mult
    if rate_mult is None:
        rate_mult = 2.0 if args.demo else 1.0
    trim_idle = bool(args.trim_idle or args.demo)

    state = BridgeState(
        ot_port=args.ot_port,
        telemetry_port=args.telemetry_port,
        target_body=args.body.strip(),
        up_axis=args.up_axis,
        ws_hz=ws_hz,
        demo_csv_path=replay_path,
        demo_rate_mult=max(0.1, float(rate_mult)),
        demo_trim_idle=trim_idle,
        demo_loop=not args.no_loop,
    )
    server = LiveBridgeServer(state)

    loop = asyncio.get_running_loop()

    ot_sock = create_reusable_udp_socket(args.ot_port)
    ot_transport, _ = await loop.create_datagram_endpoint(
        lambda: OptiTrackUdpProtocol(state), sock=ot_sock
    )
    server.ot_transport = ot_transport

    tel_sock = create_reusable_udp_socket(args.telemetry_port)
    tel_transport, _ = await loop.create_datagram_endpoint(
        lambda: TelemetryUdpProtocol(state), sock=tel_sock
    )
    server.tel_transport = tel_transport

    app = web.Application()
    app.router.add_get("/", server.handle_index)
    app.router.add_get("/ws", server.handle_ws)
    app.router.add_get("/{filename:.*}", server.handle_static)

    runner = web.AppRunner(app, access_log=None)
    await runner.setup()
    site = web.TCPSite(runner, args.host, args.port)
    await site.start()

    server.broadcast_task = asyncio.create_task(server.broadcaster_loop())

    if args.demo or args.replay_csv:
        await server.start_demo(rate_mult=state.demo_rate_mult, trim_idle=trim_idle)

    url = f"http://{args.host}:{args.port}/"
    print("=" * 68)
    print("📡 DroneTrack Studio — Live OptiTrack Bridge")
    print(f"   UI (HTTP)        : {url}")
    print(f"   Strumień WS      : ws://{args.host}:{args.port}/ws ({ws_hz:.0f} Hz)")
    print(f"   OptiTrack UDP    : 0.0.0.0:{args.ot_port} (oś pionowa: {args.up_axis.upper()}-up, SO_REUSEPORT)")
    print(f"   Telemetria UDP   : 0.0.0.0:{args.telemetry_port} (SO_REUSEPORT)")
    if state.demo_active:
        print(f"   Tryb DEMO / CSV  : AKTYWNY ({replay_path.name} @ {state.demo_rate_mult:.1f}x)")
    else:
        print("   Tryb DEMO / CSV  : wyłączony (można uruchomić przyciskiem Demo w UI)")
    print("   Ctrl+C zatrzymuje mostek.")
    print("=" * 68)

    if args.open:
        try:
            webbrowser.open(url)
        except Exception:
            pass

    stop_event = asyncio.Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass

    try:
        await stop_event.wait()
    except asyncio.CancelledError:
        pass
    finally:
        print("\n[live_bridge] Zamykanie mostka...")
        await server.stop_demo()
        if server.broadcast_task is not None:
            server.broadcast_task.cancel()
            try:
                await server.broadcast_task
            except asyncio.CancelledError:
                pass
        for ws in list(state.clients):
            await ws.close()
        if server.ot_transport is not None:
            server.ot_transport.close()
        if server.tel_transport is not None:
            server.tel_transport.close()
        await runner.cleanup()


def parse_args(argv: Optional[list[str]] = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(
        description="Live OptiTrack + Telemetry WebSocket bridge dla DroneTrack Studio"
    )
    p.add_argument("--host", default="127.0.0.1", help="Adres nasłuchu HTTP/WS (domyślnie 127.0.0.1)")
    p.add_argument("--port", type=int, default=8765, help="Port HTTP/WS (domyślnie 8765)")
    p.add_argument("--ot-port", type=int, default=12111, help="Port UDP OptiTrack (domyślnie 12111)")
    p.add_argument("--telemetry-port", type=int, default=12112, help="Port UDP telemetrii gestów (domyślnie 12112)")
    p.add_argument("--body", default="", help="Nazwa rigid body w OptiTrack (puste = auto-wykrywanie)")
    p.add_argument("--up-axis", choices=["z", "y"], default="z", help="Oś pionowa z OptiTrack: z lub y (domyślnie z)")
    p.add_argument("--ws-hz", type=float, default=30.0, help="Częstotliwość wysyłki WebSocket [Hz] (5..60, domyślnie 30)")
    p.add_argument("--demo", action="store_true", help="Odtwarzaj przykładowy lot 03.12 na start (symulacja live bez laboratorium)")
    p.add_argument("--replay-csv", default="", help="Ścieżka do pliku CSV do odtworzenia jako strumień live")
    p.add_argument("--rate-mult", type=float, default=None, help="Mnożnik tempa odtwarzania CSV/demo")
    p.add_argument("--trim-idle", action="store_true", help="Pomiń początkowy/końcowy postój podczas replayu CSV")
    p.add_argument("--no-loop", action="store_true", help="Zatrzymaj replay CSV na końcu zamiast zapętlać")
    p.add_argument("--open", action="store_true", help="Otwórz DroneTrack Studio automatycznie w przeglądarce")
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    try:
        asyncio.run(run_bridge(args))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()

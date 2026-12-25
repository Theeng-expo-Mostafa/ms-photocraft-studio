"""Read-only health probe for PhotoCraft-Mobde3 control port 127.0.0.1:7878."""

from __future__ import annotations

import json
import os
import socket
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
HOST = os.environ.get("PHOTOCRAFT_CONTROL_HOST", "127.0.0.1")
PORT = int(os.environ.get("PHOTOCRAFT_CONTROL_PORT", "7878"))
TOKEN_FILE = Path(os.environ.get("PHOTOCRAFT_CONTROL_TOKEN_FILE") or (ROOT / "PhotoCraftData" / "control.token"))


def main() -> int:
    if not TOKEN_FILE.is_file():
        print(f"ERROR: token file missing: {TOKEN_FILE}")
        return 1
    token = TOKEN_FILE.read_text(encoding="utf-8").strip()
    try:
        sock = socket.create_connection((HOST, PORT), timeout=5)
    except OSError as exc:
        print(f"OFFLINE: {HOST}:{PORT} unreachable ({exc})")
        return 2
    with sock:
        fh = sock.makefile("rwb")
        fh.write((json.dumps({"id": 1, "method": "auth", "params": {"token": token}}) + "\n").encode("utf-8"))
        fh.flush()
        auth = json.loads(fh.readline().decode("utf-8"))
        if not auth.get("ok"):
            print(f"AUTH_FAILED: {auth.get('error')}")
            return 3
        fh.write((json.dumps({"id": 2, "method": "engine.commands", "params": {}}) + "\n").encode("utf-8"))
        fh.flush()
        cmds = json.loads(fh.readline().decode("utf-8"))
        count = len(cmds.get("result") or [])
        print(f"OK: {HOST}:{PORT} authenticated, engine_commands={count}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

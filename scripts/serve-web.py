"""Lightweight static HTTP server for photocraft-web with WASM MIME & COOP/COEP headers."""

from __future__ import annotations

import functools
import http.server
import mimetypes
import os
from pathlib import Path

mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/octet-stream", ".data")


class WasmHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

    def guess_type(self, path: str) -> str:
        if path.lower().endswith(".wasm"):
            return "application/wasm"
        return super().guess_type(path)


def main() -> int:
    root = Path(os.environ.get("PHOTOCRAFT_ROOT") or Path(__file__).resolve().parent.parent).resolve()
    web_dir = Path(os.environ.get("PHOTOCRAFT_WEB_DIR") or (root / ".local-web")).resolve()
    host = os.environ.get("PHOTOCRAFT_WEB_HOST", "0.0.0.0")
    port = int(os.environ.get("PHOTOCRAFT_WEB_PORT", "8080"))

    if not web_dir.is_dir():
        raise SystemExit(f"photocraft-web directory not found: {web_dir}")

    handler = functools.partial(WasmHandler, directory=str(web_dir))
    server = http.server.ThreadingHTTPServer((host, port), handler)
    print(f"Serving photocraft-web from {web_dir} on http://{host}:{port} (application/wasm enabled)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

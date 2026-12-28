"""PhotoCraft-Mobde3 MCP stdio server (English-only internal protocol).

Connects to PhotoCraft-Mobde3.exe live control port (photocraft-control-v1,
JSON-lines over TCP 127.0.0.1:7878) using only Python stdlib + bundled
Pillow/requests from mobde3/runtime. Zero global installs, zero writes to C:.
"""

from __future__ import annotations

import base64
from contextlib import contextmanager
import hashlib
import json
import os
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

try:
    import requests  # type: ignore
except ImportError:  # pragma: no cover
    requests = None  # type: ignore
from PIL import Image

_MCP_DIR = Path(__file__).resolve().parent
_REPO_DIR = _MCP_DIR.parent
_BRAIN_IMPORT_DIR = _REPO_DIR / "studio-brain"
for _p in (str(_MCP_DIR), str(_BRAIN_IMPORT_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from hybrid_memory import (  # noqa: E402
    HybridMemoryEngine,
    hex_palette_to_signature,
)
import design_qa  # noqa: E402
import qa_io  # noqa: E402
import research_policy  # noqa: E402
import research_store  # noqa: E402
import studio_extensions  # noqa: E402

# --------------------------------------------------------------------------- paths & env

ROOT = Path(os.environ.get("PHOTOCRAFT_ROOT") or Path(__file__).resolve().parent.parent).resolve()
DATA_DIR = ROOT / "PhotoCraftData"
FONTS_DIR = Path(os.environ.get("CRAFT_FONT_STORE") or (ROOT / "fonts")).resolve()
FONTS_CUSTOM_DIR = FONTS_DIR / "custom"
BRAIN_DIR = ROOT / "studio-brain"
ACTIONS_DIR = BRAIN_DIR / "actions"
PROJECTS_DIR = ROOT / "projects"
RECIPES_FILE = BRAIN_DIR / "learned_recipes.json"
BRAND_FILE = BRAIN_DIR / "brand_profiles.json"
VECTOR_MEMORY_DIR = BRAIN_DIR / "vector-memory"
VECTOR_MEMORY_DB = VECTOR_MEMORY_DIR / "memory.sqlite"
VECTOR_MODELS_DIR = Path(os.environ.get("FASTEMBED_CACHE_PATH") or (VECTOR_MEMORY_DIR / "models")).resolve()
EMBED_MODEL_NAME = os.environ.get(
    "PHOTOCRAFT_EMBED_MODEL",
    "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
)

PROJECT_SLUG_RE = re.compile(r"^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,79}$")

# Singleton ONNX embedding session (lazy-loaded once per process; zero torch/tf/jax).
_EMBED_LOCK = threading.Lock()
_EMBED_MODEL: Any = None
_DB_LOCK = threading.Lock()
_HYBRID_MEMORY = HybridMemoryEngine(VECTOR_MEMORY_DB, VECTOR_MODELS_DIR, EMBED_MODEL_NAME, logger=log) if "log" in globals() else None

PHOTOCRAFT_MODE = os.environ.get("PHOTOCRAFT_MODE", "auto" if os.name == "nt" else "live").strip().lower()
CONTROL_HOST = os.environ.get("PHOTOCRAFT_CONTROL_HOST", "127.0.0.1")
CONTROL_PORT = int(os.environ.get("PHOTOCRAFT_CONTROL_PORT", "7878"))
TOKEN_FILE = Path(os.environ.get("PHOTOCRAFT_CONTROL_TOKEN_FILE") or (DATA_DIR / "control.token"))


def _resolve_graphify_cmd() -> Path | None:
    env_cmd = (os.environ.get("GRAPHIFY_CMD") or "").strip()
    if env_cmd:
        found = shutil.which(env_cmd)
        if found:
            return Path(found)
        p = Path(env_cmd)
        if p.is_file():
            return p
    if os.name == "nt":
        win_default = Path(r"E:\Programs\Graphify\graphify-local.cmd")
        if win_default.is_file():
            return win_default
    for candidate in ("graphify", "graphify-local.cmd"):
        found = shutil.which(candidate)
        if found:
            return Path(found)
    return None


def _resolve_headless_cli() -> Path | None:
    override = (os.environ.get("PHOTOCRAFT_CLI") or "").strip()
    for candidate in (override, ROOT / "photocraft-cli.exe", ROOT / ".local-bin/bin/photocraft-cli"):
        if candidate and (found := shutil.which(str(candidate))):
            return Path(found).absolute()
    return None


def _use_headless() -> bool:
    return PHOTOCRAFT_MODE == "headless" or (
        PHOTOCRAFT_MODE == "auto" and not _probe_live()["reachable"]
    )


SERVER_NAME = "photocraft-mcp"
SERVER_VERSION = "1.2.0"
DEFAULT_PROTOCOL_VERSION = "2024-11-05"
SUPPORTED_PROTOCOLS = {"2024-11-05", "2025-03-26", "2025-06-18"}

PROTOCOL_METHODS = {
    "auth",
    "auth.challenge",
    "app.open",
    "app.save",
    "engine.commands",
    "engine.execute",
    "ui.inspect",
    "ui.menu.invoke",
    "ui.menu.list",
    "ui.dialog.open",
    "ui.dialog.set",
    "ui.dialog.confirm",
    "ui.dialog.cancel",
    "ui.dialog.apply",
    "ui.screenshot",
    "ui.set",
    "ui.resize",
    "ui.focus",
    "ui.pointer",
    "ui.context.choose",
    "ui.click",
    "ui.move",
    "ui.key",
    "ui.type",
    "ui.window.open",
    "ui.window.close",
    "ui.notice.post",
    "jobs.list",
    "jobs.cancel",
}

OPEN_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".psd", ".psb", ".pcraft", ".tif", ".tiff", ".bmp", ".gif"}
SAVE_EXTENSIONS = {".psd", ".psb", ".pcraft"}

ARABIC_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]")
FONT_MAGICS = (b"\x00\x01\x00\x00", b"OTTO", b"true", b"ttcf")

# Priority Arabic-first Google Fonts catalog for reliable offline discovery and download.
CURATED_GOOGLE_FONTS: dict[str, dict[str, Any]] = {
    "IBM Plex Sans Arabic": {
        "slug": "ibmplexsansarabic",
        "dir": "ofl/ibmplexsansarabic",
        "arabic": True,
        "weights": {
            "Thin": "IBMPlexSansArabic-Thin.ttf",
            "ExtraLight": "IBMPlexSansArabic-ExtraLight.ttf",
            "Light": "IBMPlexSansArabic-Light.ttf",
            "Regular": "IBMPlexSansArabic-Regular.ttf",
            "Medium": "IBMPlexSansArabic-Medium.ttf",
            "SemiBold": "IBMPlexSansArabic-SemiBold.ttf",
            "Bold": "IBMPlexSansArabic-Bold.ttf",
        },
    },
    "Cairo": {
        "slug": "cairo",
        "dir": "ofl/cairo",
        "arabic": True,
        "weights": {
            "Regular": "Cairo[slnt,wght].ttf",
            "Bold": "Cairo[slnt,wght].ttf",
        },
        "note": "Variable font on google/fonts main; static weights may require GitHub release fallback.",
    },
    "Tajawal": {
        "slug": "tajawal",
        "dir": "ofl/tajawal",
        "arabic": True,
        "weights": {
            "ExtraLight": "Tajawal-ExtraLight.ttf",
            "Light": "Tajawal-Light.ttf",
            "Regular": "Tajawal-Regular.ttf",
            "Medium": "Tajawal-Medium.ttf",
            "Bold": "Tajawal-Bold.ttf",
            "ExtraBold": "Tajawal-ExtraBold.ttf",
            "Black": "Tajawal-Black.ttf",
        },
    },
    "Amiri": {
        "slug": "amiri",
        "dir": "ofl/amiri",
        "arabic": True,
        "weights": {
            "Regular": "Amiri-Regular.ttf",
            "Italic": "Amiri-Italic.ttf",
            "Bold": "Amiri-Bold.ttf",
            "BoldItalic": "Amiri-BoldItalic.ttf",
        },
    },
    "Lalezar": {
        "slug": "lalezar",
        "dir": "ofl/lalezar",
        "arabic": True,
        "weights": {
            "Regular": "Lalezar-Regular.ttf",
            "Bold": "Lalezar-Regular.ttf",
        },
        "note": "Single display weight (Regular/Heavy).",
    },
    "Noto Sans Arabic": {
        "slug": "notosansarabic",
        "dir": "ofl/notosansarabic",
        "arabic": True,
        "weights": {"Regular": "NotoSansArabic[wdth,wght].ttf", "Bold": "NotoSansArabic[wdth,wght].ttf"},
    },
    "Almarai": {
        "slug": "almarai",
        "dir": "ofl/almarai",
        "arabic": True,
        "weights": {
            "Light": "Almarai-Light.ttf",
            "Regular": "Almarai-Regular.ttf",
            "Bold": "Almarai-Bold.ttf",
            "ExtraBold": "Almarai-ExtraBold.ttf",
        },
    },
    "Changa": {
        "slug": "changa",
        "dir": "ofl/changa",
        "arabic": True,
        "weights": {"Regular": "Changa[wght].ttf", "Bold": "Changa[wght].ttf"},
    },
    "El Messiri": {
        "slug": "elmessiri",
        "dir": "ofl/elmessiri",
        "arabic": True,
        "weights": {"Regular": "ElMessiri[wght].ttf", "Bold": "ElMessiri[wght].ttf"},
    },
    "Readex Pro": {
        "slug": "readexpro",
        "dir": "ofl/readexpro",
        "arabic": True,
        "weights": {"Regular": "ReadexPro[HEXP,wght].ttf", "Bold": "ReadexPro[HEXP,wght].ttf"},
    },
    "Lemonada": {
        "slug": "lemonada",
        "dir": "ofl/lemonada",
        "arabic": True,
        "weights": {"Regular": "Lemonada[wght].ttf", "Bold": "Lemonada[wght].ttf"},
        "note": "Variable weight font on google/fonts main (Lemonada[wght].ttf).",
    },
    "Aref Ruqaa": {
        "slug": "arefruqaa",
        "dir": "ofl/arefruqaa",
        "arabic": True,
        "weights": {"Regular": "ArefRuqaa-Regular.ttf", "Bold": "ArefRuqaa-Bold.ttf"},
    },
}

NUMERIC_WEIGHT_MAP: dict[int, str] = {
    100: "Thin",
    200: "ExtraLight",
    300: "Light",
    400: "Regular",
    500: "Medium",
    600: "SemiBold",
    700: "Bold",
    800: "ExtraBold",
    900: "Black",
}

# Safe zone presets as fractional margins: (top, right, bottom, left).
SAFE_ZONES: dict[str, dict[str, Any]] = {
    "ig_3_4": {"canvas": (1080, 1440), "margins": (0.10, 0.08, 0.12, 0.08)},
    "ig_4_5": {"canvas": (1080, 1350), "margins": (0.10, 0.08, 0.12, 0.08)},
    "reel_9_16": {"canvas": (1080, 1920), "margins": (0.14, 0.14, 0.22, 0.08)},
    "yt_16_9": {
        "canvas": (1280, 720),
        "margins": (0.09, 0.10, 0.18, 0.08),
        "avoid_note": "Avoid bottom-right YouTube timestamp badge (~20% width x 18% height).",
        "avoid_rect_frac": [0.80, 0.82, 0.20, 0.18],
    },
}


def log(msg: str) -> None:
    sys.stderr.write(f"[photocraft-mcp] {msg}\n")
    sys.stderr.flush()


def ensure_inside_root(path_str: str) -> Path:
    p = Path(path_str)
    if not p.is_absolute():
        p = ROOT / p
    resolved = p.resolve()
    if os.environ.get("PHOTOCRAFT_ALLOW_EXTERNAL_PATHS") != "1":
        try:
            resolved.relative_to(ROOT)
        except ValueError as exc:
            raise ValueError(f"Path must stay inside {ROOT}: {resolved}") from exc
    return resolved


def read_control_token() -> str:
    env_tok = (os.environ.get("PHOTOCRAFT_CONTROL_TOKEN") or "").strip()
    if env_tok:
        return env_tok
    if TOKEN_FILE.is_file():
        tok = TOKEN_FILE.read_text(encoding="utf-8").strip()
        if tok:
            return tok
    raise RuntimeError(
        f"Control token not found at {TOKEN_FILE}. Run launch-photocraft-mcp.bat to initialize it."
    )


def has_arabic(text: str) -> bool:
    return bool(ARABIC_RE.search(text or ""))


def weight_to_style_name(weight: int | str) -> str:
    raw = str(weight).strip()
    if raw.isdigit():
        num = int(raw)
        if num in NUMERIC_WEIGHT_MAP:
            return NUMERIC_WEIGHT_MAP[num]
        if num >= 900:
            return "Black"
        if num >= 800:
            return "ExtraBold"
        if num >= 700:
            return "Bold"
        if num >= 600:
            return "SemiBold"
        if num >= 500:
            return "Medium"
        if num >= 400:
            return "Regular"
        if num >= 300:
            return "Light"
        if num >= 200:
            return "ExtraLight"
        return "Thin"
    return raw


def normalize_weight_name(weight: int | str) -> str:
    return weight_to_style_name(weight)


def compute_safe_zone_info(zone_name: str, canvas_w: int, canvas_h: int) -> dict[str, Any]:
    zone = SAFE_ZONES.get(zone_name)
    if not zone:
        raise ValueError(f"Unknown safe_zone '{zone_name}'. Use one of: {', '.join(SAFE_ZONES)}, none")
    mt, mr, mb, ml = zone["margins"]
    x = int(round(canvas_w * ml))
    y = int(round(canvas_h * mt))
    w = max(40, int(round(canvas_w * (1.0 - ml - mr))))
    h = max(40, int(round(canvas_h * (1.0 - mt - mb))))
    info: dict[str, Any] = {"box": [x, y, w, h]}
    if "avoid_rect_frac" in zone:
        fx, fy, fw, fh = zone["avoid_rect_frac"]
        info["avoid_zones"] = [{
            "name": "yt_timestamp_badge",
            "rect": [
                int(round(canvas_w * fx)),
                int(round(canvas_h * fy)),
                int(round(canvas_w * fw)),
                int(round(canvas_h * fh)),
            ],
            "note": zone.get("avoid_note", ""),
        }]
    return info


def compute_safe_zone_box(zone_name: str, canvas_w: int, canvas_h: int) -> list[int]:
    return compute_safe_zone_info(zone_name, canvas_w, canvas_h)["box"]


# --------------------------------------------------------------------------- control client

class ControlClient:
    """Thread-safe persistent JSON-lines client for photocraft-control-v1."""

    def __init__(self, host: str, port: int) -> None:
        self.host = host
        self.port = port
        self._lock = threading.Lock()
        self._sock: socket.socket | None = None
        self._file: Any = None
        self._session_dir = None
        self._seq = 0
        self._commands_cache: list[dict[str, Any]] | None = None

    def _close(self) -> None:
        try:
            if self._file is not None:
                self._file.close()
        except OSError:
            pass
        try:
            if self._sock is not None:
                self._sock.close()
        except OSError:
            pass
        self._file = None
        self._sock = None

    def _send_raw(self, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        self._seq += 1
        req = {"id": self._seq, "method": method, "params": params or {}}
        payload = (json.dumps(req, ensure_ascii=False) + "\n").encode("utf-8")
        self._file.write(payload)
        self._file.flush()
        line = self._file.readline()
        if not line:
            raise ConnectionError("PhotoCraft control socket closed unexpectedly")
        return json.loads(line.decode("utf-8"))

    def _connect_and_auth(self) -> None:
        self._close()
        try:
            sock = socket.create_connection((self.host, self.port), timeout=15)
        except OSError as exc:
            raise RuntimeError(
                f"PhotoCraft control server is not reachable on {self.host}:{self.port}. "
                f"Start it with {ROOT / 'launch-photocraft-mcp.bat'}."
            ) from exc
        self._sock = sock
        self._file = sock.makefile("rwb")
        tok = read_control_token()
        resp = self._send_raw("auth", {"token": tok})
        if not resp.get("ok"):
            self._close()
            raise RuntimeError(f"Control auth failed: {resp.get('error', 'unknown error')}")

    def _call_headless(self, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        cli = _resolve_headless_cli()
        if cli is None:
            raise RuntimeError(
                "No headless PhotoCraft CLI binary was found "
                "(set PHOTOCRAFT_CLI or install into .local-bin/bin/photocraft-cli)."
            )
        # Each stdio process exits on EOF. Carry the active document across calls.
        method = {"app.open": "doc.open", "app.save": "doc.save"}.get(method, method)
        params = dict(params or {})
        if method in ("doc.open", "doc.save", "doc.render"):
            target = ensure_inside_root(params["path"])
            target.relative_to(ROOT)
            params["path"] = str(target)

        if self._session_dir is None:
            self._session_dir = tempfile.TemporaryDirectory(dir=ROOT, prefix=".photocraft-")
        current = Path(self._session_dir.name) / "current.pcraft"
        pending = current.with_name("pending.pcraft")
        requests = []
        if current.exists() and method not in ("doc.open", "engine.commands") and params.get("command") != "file.new":
            requests.append({"id": -1, "method": "doc.open", "params": {"path": str(current)}})
        self._seq += 1
        requests.append({"id": self._seq, "method": method, "params": params})
        checkpoint = method in ("doc.open", "engine.execute")
        if checkpoint:
            requests.append({"id": -2, "method": "doc.save", "params": {"path": str(pending)}})

        env = dict(os.environ)
        for key in ("PHOTOCRAFT_CONTROL_PORT", "PHOTOCRAFT_CONTROL_TOKEN", "PHOTOCRAFT_CONTROL_TOKEN_FILE"):
            env.pop(key, None)
        env["CRAFT_FONT_STORE"] = str(FONTS_DIR)
        env["PHOTOCRAFT_AUTOMATION_READ_ROOT"] = env["PHOTOCRAFT_AUTOMATION_WRITE_ROOT"] = str(ROOT)
        proc = subprocess.run(
            [str(cli), "serve", "--no-gpu", "--automation-read-root", str(ROOT),
             "--automation-write-root", str(ROOT)],
            input="".join(json.dumps(req, ensure_ascii=False) + "\n" for req in requests).encode(),
            cwd=ROOT,
            check=True,
            capture_output=True,
            env=env,
            timeout=60,
        )
        lines = [ln.strip() for ln in proc.stdout.decode("utf-8", errors="replace").splitlines() if ln.strip()]
        if not lines:
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"Headless CLI returned no output (exit={proc.returncode}): {err[:300]}")
        replies = [json.loads(line) for line in lines]
        if [r.get("id") for r in replies] != [r["id"] for r in requests]:
            raise RuntimeError("Unexpected headless response sequence")
        for reply in replies:
            if not reply.get("ok"):
                return reply
        if checkpoint:
            pending.replace(current)
            return replies[-2]
        return replies[-1]

    def call_protocol(self, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        if _use_headless():
            with self._lock:
                return self._call_headless(method, params)
        with self._lock:
            last_err: Exception | None = None
            # A lost reply to a mutation is ambiguous. Only retry known reads.
            read_only = method in {"engine.commands", "ui.inspect"} or (
                method == "engine.execute" and (params or {}).get("command") in {
                    "layer.list", "type.fonts", "type.info", "actions.list", "document.inspect", "session.inspect"
                })
            for attempt in range(2 if read_only else 1):
                try:
                    if self._sock is None:
                        self._connect_and_auth()
                    return self._send_raw(method, params)
                except (OSError, ConnectionError, json.JSONDecodeError) as exc:
                    last_err = exc
                    self._close()
                    if not read_only or attempt == 1:
                        break
                    time.sleep(0.2)
            raise RuntimeError(f"Control request failed for '{method}': {last_err}")

    def execute(self, command: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        return self.call_protocol("engine.execute", {"command": command, "params": params or {}})

    def get_commands(self, refresh: bool = False) -> list[dict[str, Any]]:
        if self._commands_cache is None or refresh:
            resp = self.call_protocol("engine.commands", {})
            if not resp.get("ok"):
                raise RuntimeError(f"engine.commands failed: {resp.get('error')}")
            self._commands_cache = resp.get("result") or []
        return self._commands_cache


CLIENT = ControlClient(CONTROL_HOST, CONTROL_PORT)


# --------------------------------------------------------------------------- helpers

def list_local_font_files() -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for folder, bucket in ((FONTS_DIR, "fonts"), (FONTS_CUSTOM_DIR, "fonts/custom")):
        if not folder.is_dir():
            continue
        for p in sorted(folder.iterdir()):
            if p.is_file() and p.suffix.lower() in (".ttf", ".otf"):
                out.append({
                    "file": p.name,
                    "folder": bucket,
                    "path": str(p),
                    "size_bytes": p.stat().st_size,
                })
    return out


def atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, indent=2, ensure_ascii=False)
            fh.write("\n")
        os.replace(tmp_name, path)
    finally:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)


def load_recipes() -> dict[str, Any]:
    if not RECIPES_FILE.is_file():
        return {"schema_version": 1, "recipes": {}}
    return json.loads(RECIPES_FILE.read_text(encoding="utf-8"))


def substitute_vars(obj: Any, params: dict[str, Any]) -> Any:
    if isinstance(obj, str):
        # Exact single placeholder keeps native JSON type (int/bool/list/dict).
        m = re.fullmatch(r"\{\{([a-zA-Z0-9_]+)\}\}", obj.strip())
        if m and m.group(1) in params:
            return params[m.group(1)]

        def repl(match: re.Match[str]) -> str:
            key = match.group(1)
            return str(params[key]) if key in params else match.group(0)

        return re.sub(r"\{\{([a-zA-Z0-9_]+)\}\}", repl, obj)
    if isinstance(obj, list):
        return [substitute_vars(x, params) for x in obj]
    if isinstance(obj, dict):
        return {k: substitute_vars(v, params) for k, v in obj.items()}
    return obj


# --------------------------------------------------------------------------- tool implementations

def tool_get_state(args: dict[str, Any]) -> dict[str, Any]:
    session = CLIENT.execute("session.inspect", {})
    doc = CLIENT.execute("document.inspect", {})
    layers = CLIENT.execute("layer.list", {})
    fonts_resp = CLIENT.execute("type.fonts", {})

    font_list = []
    if fonts_resp.get("ok"):
        res = fonts_resp.get("result") or {}
        font_list = res.get("fonts") or res.get("families") or []

    local_files = list_local_font_files()
    result: dict[str, Any] = {
        "mode": PHOTOCRAFT_MODE,
        "root": str(ROOT),
        "session": session.get("result") if session.get("ok") else {"error": session.get("error")},
        "document": doc.get("result") if doc.get("ok") else {"error": doc.get("error")},
        "layers": layers.get("result") if layers.get("ok") else {"error": layers.get("error")},
        "fonts": {
            "craft_font_store": str(FONTS_DIR),
            "engine_family_count": len(font_list) if isinstance(font_list, list) else 0,
            "local_font_files": local_files,
        },
    }
    return result


def tool_get_preview(args: dict[str, Any]) -> dict[str, Any]:
    result = _render_preview(args)
    if result.get("source") == "composite":
        with Path(result["path"]).open("rb") as preview:
            result["sha256"] = hashlib.file_digest(preview, "sha256").hexdigest()
    return result


def _render_preview(args: dict[str, Any]) -> dict[str, Any]:
    mode = str(args.get("mode") or "canvas").lower()
    include_b64 = bool(args.get("include_base64", False))
    raw_out = str(args.get("output_path") or (DATA_DIR / "preview.png"))
    out_path = ensure_inside_root(raw_out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    if mode == "ui":
        resp = CLIENT.call_protocol("ui.screenshot", {"path": str(out_path)})
        if not resp.get("ok"):
            raise RuntimeError(f"ui.screenshot failed: {resp.get('error')}")
        res = dict(resp.get("result") or {})
        res["path"] = str(out_path)
        res["bytes"] = out_path.stat().st_size if out_path.is_file() else 0
        if include_b64 and out_path.is_file():
            res["base64_png"] = base64.b64encode(out_path.read_bytes()).decode("ascii")
        return res

    if _use_headless():
        out_path.relative_to(ROOT)
        with CLIENT._lock:
            resp = CLIENT._call_headless("doc.render", {"path": str(out_path)})
        if not resp.get("ok"):
            raise RuntimeError(f"doc.render failed: {resp.get('error')}")
        with Image.open(out_path) as image:
            w, h = image.size
        res = {"path": str(out_path), "width": w, "height": h,
               "bytes": out_path.stat().st_size, "source": "composite"}
        if include_b64:
            res["base64_png"] = base64.b64encode(out_path.read_bytes()).decode("ascii")
        return res

    # The native desktop exports a capability-scoped PNG via app.save. Stage
    # it beside the destination so failed exports cannot replace the last preview.
    with tempfile.TemporaryDirectory(prefix=".preview-", dir=out_path.parent) as staging:
        preview_path = Path(staging) / "canvas.png"
        exp = CLIENT.call_protocol("app.save", {"path": str(preview_path)})
        if not exp.get("ok"):
            raise RuntimeError(f"Canvas export failed: {exp.get('error')}")
        with Image.open(preview_path) as img:
            if img.format != "PNG":
                raise OSError("Canvas export is not a PNG")
            w, h = img.size
            img.verify()
        preview_path.replace(out_path)
    res = {
        "path": str(out_path),
        "width": w,
        "height": h,
        "bytes": out_path.stat().st_size,
        "source": "composite",
    }
    if include_b64:
        res["base64_png"] = base64.b64encode(out_path.read_bytes()).decode("ascii")
    return res


def tool_search_fonts(args: dict[str, Any]) -> dict[str, Any]:
    query = str(args.get("query") or "").strip().lower()
    source = str(args.get("source") or "all").strip().lower()
    out: dict[str, Any] = {"query": query, "source": source, "local": [], "google": []}

    if source in ("all", "local"):
        local_files = list_local_font_files()
        matched_files = [
            f for f in local_files
            if not query or query in f["file"].lower() or query.replace(" ", "") in f["file"].lower()
        ]
        engine_matches: list[Any] = []
        try:
            tf = CLIENT.execute("type.fonts", {})
            if tf.get("ok"):
                res = tf.get("result") or {}
                fams = res.get("fonts") or res.get("families") or []
                if isinstance(fams, list):
                    for fam in fams:
                        if not query or query in str(fam).lower():
                            engine_matches.append(fam)
        except Exception as exc:
            engine_matches = [{"warning": str(exc)}]
        out["local"] = {
            "files": matched_files,
            "engine_families": engine_matches[:50],
            "note": "type.fonts.catalog and type.fonts.install are not built into PhotoCraft 0.24.6; local store uses CRAFT_FONT_STORE.",
        }

    if source in ("all", "google"):
        hits = []
        for family, meta in CURATED_GOOGLE_FONTS.items():
            if not query or query in family.lower() or query in meta["slug"]:
                hits.append({
                    "family": family,
                    "arabic": meta.get("arabic", False),
                    "weights": list(meta["weights"].keys()),
                    "note": meta.get("note", ""),
                })
        # Priority order: Arabic priority list first.
        out["google"] = hits
        if query and not hits:
            slug = re.sub(r"[^a-z0-9]", "", query)
            probe_url = f"https://api.github.com/repos/google/fonts/contents/ofl/{slug}"
            try:
                r = requests.get(probe_url, headers={"User-Agent": SERVER_NAME}, timeout=12)
                if r.status_code == 200 and isinstance(r.json(), list):
                    ttf_files = [x["name"] for x in r.json() if x.get("name", "").lower().endswith((".ttf", ".otf"))]
                    out["google"] = [{"family": args.get("query"), "slug": slug, "github_files": ttf_files}]
            except requests.RequestException as exc:
                out["google_probe_error"] = str(exc)[:200]
    return out


def tool_install_font(args: dict[str, Any]) -> dict[str, Any]:
    font_name = str(args.get("font_name") or "").strip()
    if not font_name:
        raise ValueError("font_name is required")
    raw_weights = args.get("weights") or ["Regular", "Bold"]
    if not isinstance(raw_weights, list):
        raw_weights = [raw_weights]
    weights = [normalize_weight_name(w) for w in raw_weights]
    target = str(args.get("target") or "custom").strip().lower()
    dest_dir = FONTS_DIR if target == "root" else FONTS_CUSTOM_DIR
    dest_dir.mkdir(parents=True, exist_ok=True)

    meta = None
    for fam, info in CURATED_GOOGLE_FONTS.items():
        if fam.lower() == font_name.lower():
            font_name = fam
            meta = info
            break

    base_raw = "https://raw.githubusercontent.com/google/fonts/main/"
    candidates: list[tuple[str, str]] = []
    if meta:
        seen_files: set[str] = set()
        for w in weights:
            fname = meta["weights"].get(str(w))
            if not fname:
                # Case-insensitive fallback match
                for k, v in meta["weights"].items():
                    if k.lower() == str(w).lower():
                        fname = v
                        break
            if fname and fname not in seen_files:
                seen_files.add(fname)
                candidates.append((fname, f"{base_raw}{meta['dir']}/{fname}"))
    else:
        slug = re.sub(r"[^a-z0-9]", "", font_name.lower())
        api_url = f"https://api.github.com/repos/google/fonts/contents/ofl/{slug}"
        r = requests.get(api_url, headers={"User-Agent": SERVER_NAME}, timeout=15)
        if r.status_code != 200:
            raise RuntimeError(f"Font '{font_name}' not found in Google Fonts ofl/{slug} (HTTP {r.status_code})")
        files = [x for x in r.json() if isinstance(x, dict) and x.get("name", "").lower().endswith((".ttf", ".otf"))]
        for w in weights:
            wl = str(w).lower()
            for x in files:
                if wl in x["name"].lower():
                    candidates.append((x["name"], x["download_url"]))
        if not candidates and files:
            candidates.append((files[0]["name"], files[0]["download_url"]))

    if not candidates:
        raise ValueError(f"No matching font weights found for '{font_name}' weights={weights}")

    downloaded: list[dict[str, Any]] = []
    for fname, url in candidates:
        safe_fname = re.sub(r"[^A-Za-z0-9._\-\[\],]", "_", fname)
        out_file = dest_dir / safe_fname
        r = requests.get(url, headers={"User-Agent": SERVER_NAME}, timeout=30)
        if r.status_code != 200:
            downloaded.append({"file": fname, "ok": False, "error": f"HTTP {r.status_code}", "url": url})
            continue
        blob = r.content
        if blob[:4] not in FONT_MAGICS:
            downloaded.append({"file": fname, "ok": False, "error": f"Invalid font magic {blob[:4].hex()}", "url": url})
            continue
        out_file.write_bytes(blob)
        downloaded.append({"file": safe_fname, "path": str(out_file), "bytes": len(blob), "ok": True})

    # Check live visibility in PhotoCraft (CRAFT_FONT_STORE is normally scanned at startup).
    loaded_faces: list[Any] = []
    try:
        tf = CLIENT.execute("type.fonts", {"family": font_name})
        if tf.get("ok"):
            loaded_faces = (tf.get("result") or {}).get("faces") or []
    except Exception:
        loaded_faces = []

    return {
        "font_name": font_name,
        "dest_dir": str(dest_dir),
        "downloaded": downloaded,
        "loaded_in_running_app": len(loaded_faces) > 0,
        "loaded_faces": loaded_faces,
        "restart_required": len(loaded_faces) == 0,
        "note": "Restart PhotoCraft via launch-photocraft-mcp.bat if newly added fonts are not yet loaded from CRAFT_FONT_STORE.",
    }


def tool_add_styled_text_layer(args: dict[str, Any]) -> dict[str, Any]:
    text = str(args.get("text") or "")
    if not text:
        raise ValueError("text is required")

    font = str(args.get("font") or "IBM Plex Sans Arabic")
    size = float(args.get("size", 64))
    color = args.get("color", "#ffffff")
    weight = int(args.get("weight", 700))
    align = str(args.get("align") or "center")
    direction = str(args.get("direction") or "auto").lower()
    if direction == "auto":
        direction = "rtl" if has_arabic(text) else "ltr"
    language = str(args.get("language") or ("ar" if direction == "rtl" else "en"))
    safe_zone = str(args.get("safe_zone") or "none").lower()
    layer_name = args.get("layer_name")
    antialias = str(args.get("antialias") or "smooth")

    # Resolve canvas size for safe zones.
    doc_resp = CLIENT.execute("document.inspect", {})
    if not doc_resp.get("ok"):
        raise RuntimeError(f"No active document or document.inspect failed: {doc_resp.get('error')}")
    doc = doc_resp.get("result") or {}
    cw = int(doc.get("width", 1080))
    ch = int(doc.get("height", 1350))

    box = args.get("box")
    x = args.get("x")
    y = args.get("y")
    avoid_zones: list[dict[str, Any]] = []
    if box is None and safe_zone != "none":
        zinfo = compute_safe_zone_info(safe_zone, cw, ch)
        box = zinfo["box"]
        avoid_zones = zinfo.get("avoid_zones") or []
        x = box[0] + box[2] // 2
        y = box[1] + int(box[3] * 0.45)
    elif box is None:
        if x is None:
            x = cw // 2
        if y is None:
            y = ch // 2

    create_params: dict[str, Any] = {
        "x": int(x if x is not None else (box[0] + box[2] // 2)),
        "y": int(y if y is not None else (box[1] + box[3] // 2)),
        "text": text,
        "align": align,
        "font": font,
        "size": size,
        "color": color,
    }
    if box is not None:
        create_params["box"] = [int(v) for v in box]
    if layer_name:
        create_params["name"] = str(layer_name)

    created = CLIENT.execute("type.create", create_params)
    if not created.get("ok"):
        raise RuntimeError(f"type.create failed: {created.get('error')}")
    layer_id = (created.get("result") or {}).get("layer")

    style_params: dict[str, Any] = {
        "layer": layer_id,
        "font": font,
        "weight": weight,
        "size": size,
        "color": color,
        "align": align,
        "direction": direction,
        "language": language,
    }
    if args.get("leading") is not None:
        style_params["leading"] = args["leading"]
    if args.get("tracking") is not None:
        style_params["tracking"] = args["tracking"]
    if args.get("faux_bold") is not None:
        style_params["fauxBold"] = bool(args["faux_bold"])
    if args.get("faux_italic") is not None:
        style_params["fauxItalic"] = bool(args["faux_italic"])

    styled = CLIENT.execute("type.setStyle", style_params)
    if not styled.get("ok"):
        raise RuntimeError(f"type.setStyle failed: {styled.get('error')}")

    if antialias and antialias != "smooth":
        CLIENT.execute("type.edit", {"layer": layer_id, "antialias": antialias})

    fx_results: dict[str, Any] = {}
    stroke = args.get("stroke")
    if isinstance(stroke, dict) and stroke.get("enabled", True):
        sp = {
            "size": stroke.get("size", 2),
            "position": stroke.get("position", "outside"),
            "color": stroke.get("color", "#000000"),
            "opacity": stroke.get("opacity", 100),
        }
        fx_results["stroke"] = CLIENT.execute("layer.layerStyle.stroke", sp)

    drop_shadow = args.get("drop_shadow")
    if isinstance(drop_shadow, dict) and drop_shadow.get("enabled", True):
        dp = {
            "enabled": True,
            "color": drop_shadow.get("color", "#000000"),
            "opacity": drop_shadow.get("opacity", 75),
            "angle": drop_shadow.get("angle", 120),
            "distance": drop_shadow.get("distance", 8),
            "spread": drop_shadow.get("spread", 10),
            "size": drop_shadow.get("size", 14),
        }
        fx_results["drop_shadow"] = CLIENT.execute("layer.layerStyle.dropShadow", dp)

    style_res = styled.get("result") or {}
    return {
        "layer": layer_id,
        "bounds": style_res.get("bounds"),
        "direction": direction,
        "language": language,
        "safe_zone": safe_zone,
        "safe_zone_box": box,
        "avoid_zones": avoid_zones,
        "applied_runs": style_res.get("runs"),
        "applied_paragraphs": style_res.get("paragraphs"),
        "effects": {k: {"ok": v.get("ok"), "error": v.get("error")} for k, v in fx_results.items()},
    }


def tool_list_commands(args: dict[str, Any]) -> dict[str, Any]:
    flt = str(args.get("filter") or "").strip().lower()
    limit = max(1, min(200, int(args.get("limit", 80))))
    refresh = bool(args.get("refresh", False))
    cmds = CLIENT.get_commands(refresh=refresh)
    matched = []
    for c in cmds:
        cid = str(c.get("id", ""))
        label = str(c.get("label", ""))
        params = str(c.get("params", ""))
        if not flt or flt in cid.lower() or flt in label.lower() or flt in params.lower():
            matched.append({
                "id": cid,
                "label": label,
                "menu": c.get("menu"),
                "needsDocument": c.get("needsDocument"),
                "enabled": c.get("enabled"),
                "params": params[:400],
            })
    return {
        "total_engine_commands": len(cmds),
        "matched_count": len(matched),
        "returned_count": min(len(matched), limit),
        "commands": matched[:limit],
    }


def load_actions_manifest_v1(manifest_path: Path | None = None) -> dict[str, Any]:
    """Validate studio-brain/actions/MANIFEST.json v1 while preserving unknown fields (T034a)."""
    target = manifest_path or (ACTIONS_DIR / "MANIFEST.json")
    if not target.is_file():
        raise FileNotFoundError(f"Actions manifest not found: {target.name}")
    raw = target.read_text(encoding="utf-8")
    doc = research_policy.parse_strict_json(raw)
    ok, err = research_policy.validate_manifest_v1(doc)
    if not ok:
        raise ValueError(f"Invalid actions manifest: {err}")
    return doc


def _managed_manifest_index(manifest_path: Path | None = None) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    """Return (by_filename_lower, by_sha256_lower) from MANIFEST.json if present."""
    target = manifest_path or (ACTIONS_DIR / "MANIFEST.json")
    if not target.is_file():
        return {}, {}
    doc = load_actions_manifest_v1(target)
    by_file: dict[str, dict[str, Any]] = {}
    by_sha: dict[str, dict[str, Any]] = {}
    for row in doc.get("files", []):
        if isinstance(row, dict):
            fn = str(row.get("file", "")).lower()
            sha = str(row.get("sha256", "")).lower()
            if fn:
                by_file[fn] = row
            if sha:
                by_sha[sha] = row
    return by_file, by_sha


def _is_inside_actions_dir(path: Path) -> bool:
    try:
        path.resolve().relative_to(ACTIONS_DIR.resolve())
        return True
    except ValueError:
        return False


def _guard_managed_action_bytes(
    *,
    raw_bytes: bytes,
    atn_path: Path | None = None,
    manifest_path: Path | None = None,
) -> dict[str, Any] | None:
    """Enforce manifest integrity and compatibility for managed actions (T035)."""
    by_file, by_sha = _managed_manifest_index(manifest_path)
    if not by_file and not by_sha:
        if atn_path is not None and _is_inside_actions_dir(atn_path):
            return design_qa.make_domain_error("DENIED", "Managed action manifest missing", None)
        return None
    digest = hashlib.sha256(raw_bytes).hexdigest().lower()
    in_managed_dir = atn_path is not None and _is_inside_actions_dir(atn_path)
    name_key = atn_path.name.lower() if atn_path is not None else ""

    return design_qa.guard_action_digest(by_file, by_sha, name_key, digest, in_managed_dir)


def _guard_managed_action_playback(
    *,
    action_name: str | int | None = None,
    set_name: str = "",
    actions_library: Any = None,
    manifest_path: Path | None = None,
) -> dict[str, Any] | None:
    """Block playback of managed fixture/unsupported sets by filename, set, name, or index."""
    by_file, _ = _managed_manifest_index(manifest_path)
    if not by_file:
        return None

    return design_qa.guard_playback(by_file, action_name, set_name, actions_library)


def tool_photocraft_call(args: dict[str, Any]) -> dict[str, Any]:
    method = str(args.get("method") or "").strip()
    if not method:
        raise ValueError("method is required")
    params = args.get("params") or {}
    if not isinstance(params, dict):
        raise ValueError("params must be an object")

    if method == "engine.execute" and params.get("command") in ("actions.load", "actions.play"):
        return tool_photocraft_call({"method": params["command"], "params": params.get("params")})
    # T035: Guard generic dispatch for actions.load and actions.play on managed corpus entries.
    if method == "actions.load":
        raw_data = params.get("data")
        if isinstance(raw_data, str) and raw_data.strip():
            try:
                decoded = base64.b64decode(raw_data, validate=True)
            except Exception as exc:
                raise ValueError(f"Invalid base64 actions.load payload: {exc}") from exc
            err = _guard_managed_action_bytes(raw_bytes=decoded)
            if err is not None:
                return err
    elif method == "actions.play":
        act = params.get("action")
        s_name = str(params.get("set") or "").strip()
        avail = None
        if isinstance(act, int) or isinstance(act, str):
            try:
                lr = CLIENT.execute("actions.list", {})
                if lr.get("ok"):
                    avail = lr.get("result")
            except Exception:
                avail = None
        err = _guard_managed_action_playback(action_name=act, set_name=s_name, actions_library=avail)
        if err is not None:
            return err
        if avail is None:
            return design_qa.make_domain_error("UNAVAILABLE", "Cannot inspect action library", "get_state")

    if method in PROTOCOL_METHODS:
        return CLIENT.call_protocol(method, params)
    return CLIENT.execute(method, params)


def tool_open_file(args: dict[str, Any]) -> dict[str, Any]:
    raw_path = str(args.get("path") or "").strip()
    if not raw_path:
        raise ValueError("path is required")
    target = ensure_inside_root(raw_path)
    if not target.is_file():
        raise FileNotFoundError(f"File not found: {target}")
    if target.suffix.lower() not in OPEN_EXTENSIONS:
        raise ValueError(f"Unsupported extension '{target.suffix}'. Allowed: {sorted(OPEN_EXTENSIONS)}")
    resp = CLIENT.call_protocol("app.open", {"path": str(target)})
    if not resp.get("ok"):
        raise RuntimeError(f"app.open failed: {resp.get('error')}")
    return {"ok": True, "path": str(target), "result": resp.get("result")}


def tool_save_document(args: dict[str, Any]) -> dict[str, Any]:
    raw_path = str(args.get("path") or "").strip()
    if not raw_path:
        raise ValueError("path is required")
    target = ensure_inside_root(raw_path)
    if target.suffix.lower() not in SAVE_EXTENSIONS:
        raise ValueError(
            f"Unsupported editable document extension '{target.suffix}'. "
            f"Use one of: {sorted(SAVE_EXTENSIONS)} (use get_preview for PNG)."
        )
    target.parent.mkdir(parents=True, exist_ok=True)
    resp = CLIENT.call_protocol("app.save", {"path": str(target)})
    if not resp.get("ok"):
        raise RuntimeError(f"app.save failed: {resp.get('error')}")
    return {
        "ok": True,
        "path": str(target),
        "bytes": target.stat().st_size if target.is_file() else 0,
        "result": resp.get("result"),
    }


def tool_run_action(args: dict[str, Any]) -> dict[str, Any]:
    atn_file = str(args.get("atn_file") or "").strip()
    action_name = str(args.get("action_name") or "").strip()
    set_name = str(args.get("set_name") or "").strip()
    replace = bool(args.get("replace", False))
    list_only = bool(args.get("list_only", False))

    atn_path: Path | None = None
    load_result: dict[str, Any] | None = None
    if atn_file:
        raw_p = Path(atn_file)
        if not raw_p.is_absolute() and raw_p.name == atn_file:
            preferred = ensure_inside_root(str(ACTIONS_DIR / atn_file))
            atn_path = preferred if preferred.is_file() else ensure_inside_root(atn_file)
        else:
            atn_path = ensure_inside_root(atn_file)
        if not atn_path.is_file():
            raise FileNotFoundError(f"ATN file not found: {atn_path}")
        if atn_path.suffix.lower() != ".atn":
            raise ValueError(f"Expected a .atn file, got '{atn_path.suffix}': {atn_path}")
        raw_bytes = atn_path.read_bytes()
        guard_err = _guard_managed_action_bytes(raw_bytes=raw_bytes, atn_path=atn_path)
        if guard_err is not None:
            return guard_err
        b64 = base64.b64encode(raw_bytes).decode("ascii")
        load_params: dict[str, Any] = {"data": b64, "replace": replace}
        if set_name:
            load_params["set"] = set_name
        load_resp = CLIENT.execute("actions.load", load_params)
        if not load_resp.get("ok"):
            raise RuntimeError(f"actions.load failed: {load_resp.get('error')}")
        load_result = load_resp.get("result")

    list_resp = CLIENT.execute("actions.list", {})
    if not list_resp.get("ok"):
        return design_qa.make_domain_error("UNAVAILABLE", "Cannot inspect action library", "get_state")
    available = list_resp.get("result")

    if list_only or not action_name:
        return {
            "ok": True,
            "atn_path": str(atn_path) if atn_path else None,
            "load": load_result,
            "actions_library": available,
        }

    play_guard_err = _guard_managed_action_playback(
        action_name=action_name,
        set_name=set_name,
        actions_library=available,
    )
    if play_guard_err is not None:
        return play_guard_err

    play_params: dict[str, Any] = {"action": action_name}
    resolved_via_index: int | None = None
    if set_name:
        supports_set = False
        try:
            for cmd in CLIENT.get_commands():
                if cmd.get("id") == "actions.play":
                    supports_set = '"set"' in str(cmd.get("params") or "")
                    break
        except Exception:
            supports_set = False
        if supports_set:
            play_params["set"] = set_name
        elif isinstance(available, dict) and isinstance(available.get("actions"), list):
            for idx, entry in enumerate(available["actions"]):
                if isinstance(entry, dict) and entry.get("name") == action_name and entry.get("set") == set_name:
                    resolved_via_index = idx
                    play_params["action"] = idx
                    break
            if resolved_via_index is None:
                in_set = [
                    e.get("name") for e in available["actions"]
                    if isinstance(e, dict) and e.get("set") == set_name
                ]
                raise ValueError(
                    f"Action '{action_name}' not found in set '{set_name}'. "
                    f"Actions in '{set_name}': {in_set}"
                )
        else:
            raise RuntimeError(
                f"Cannot disambiguate action '{action_name}' in set '{set_name}': actions.list failed."
            )

    play_resp = CLIENT.execute("actions.play", play_params)
    play_res = play_resp.get("result") if play_resp.get("ok") else None
    failed_step = play_res.get("failed") if isinstance(play_res, dict) else None
    play_ok = bool(play_resp.get("ok")) and not bool(failed_step)
    out: dict[str, Any] = {
        "ok": play_ok,
        "action": action_name,
        "set": set_name or None,
        "atn_path": str(atn_path) if atn_path else None,
        "load": load_result,
        "play": play_res,
        "failed_step": failed_step,
        "error": None if play_resp.get("ok") else play_resp.get("error"),
        "actions_library": available,
    }
    if resolved_via_index is not None:
        out["resolved_action_index"] = resolved_via_index
    return out


def tool_run_recipe(args: dict[str, Any]) -> dict[str, Any]:
    recipe_name = str(args.get("recipe_name") or "").strip()
    user_params = args.get("params") or {}
    project_slug = str(args.get("project_slug") or "").strip()
    db = load_recipes()
    recipe = (db.get("recipes") or {}).get(recipe_name)
    if not recipe:
        available = sorted(name for name, row in (db.get("recipes") or {}).items()
                           if not row.get("project") or row["project"] == project_slug)
        raise ValueError(f"Recipe '{recipe_name}' not found. Available: {available}")
    recipe_project = str(recipe.get("project") or (recipe.get("provenance") or {}).get("project") or "").strip()
    if recipe_project and recipe_project != project_slug:
        return design_qa.make_domain_error(
            "DENIED",
            f"Recipe '{recipe_name}' is scoped to project '{recipe_project}', not '{project_slug}'",
            "studio_preflight",
        )

    merged = dict(recipe.get("defaults") or {})
    merged.update(user_params)
    steps = recipe.get("steps") or []
    trace: list[dict[str, Any]] = []

    for idx, step in enumerate(steps):
        action = str(step.get("tool") or step.get("method") or "")
        raw_p = step.get("params") or {}
        resolved_p = substitute_vars(raw_p, merged)
        if action in (
            "add_styled_text_layer",
            "get_preview",
            "get_state",
            "open_file",
            "save_document",
            "run_action",
            "detect_overlaps",
            "snap_to_safe_area",
            "fit_text_to_box",
        ):
            res = HANDLERS[action](resolved_p)
            step_ok = bool(res.get("ok", True)) if isinstance(res, dict) else True
            trace.append({"step": idx, "action": action, "ok": step_ok, "result": res})
            if not step_ok:
                return {
                    "ok": False,
                    "recipe": recipe_name,
                    "failed_step": idx,
                    "hint": "Call photocraft_call('edit.undo') if needed to revert partial changes.",
                    "trace": trace,
                }
        else:
            res = tool_photocraft_call({"method": action, "params": resolved_p})
            ok = bool(res.get("ok"))
            if action == "select.subject" and ok and not (res.get("result") or {}).get("selected"):
                # An empty selection must not turn Layer Via Copy into a full-layer copy.
                ok = False
                res = {**res, "ok": False, "error": "No subject selected; refine the selection manually."}
            if action == "select.deselect" and not ok and res.get("errorCode") == "command_disabled" and res.get("reason") == "no selection":
                # Live Layer Via Copy may clear selection itself; the desired state already holds.
                trace.append({"step": idx, "action": action, "ok": True, "skipped": "already deselected"})
                continue
            trace.append({"step": idx, "action": action, "ok": ok, "response": res})
            if not ok:
                return {
                    "ok": False,
                    "recipe": recipe_name,
                    "failed_step": idx,
                    "message": f"Recipe {recipe_name}, step {idx + 1} ({action}): {res.get('error', 'command failed')}",
                    "hint": "Call photocraft_call('edit.undo') if needed to revert partial changes.",
                    "trace": trace,
                }
    return {"ok": True, "recipe": recipe_name, "steps_run": len(trace), "trace": trace}


def tool_save_learned_recipe(args: dict[str, Any]) -> dict[str, Any]:
    name = str(args.get("name") or "").strip()
    if not re.fullmatch(r"[a-zA-Z0-9_\-]{2,80}", name):
        raise ValueError("Recipe name must match [a-zA-Z0-9_-]{2,80}")
    steps = args.get("steps")
    if not isinstance(steps, list) or not steps:
        raise ValueError("steps must be a non-empty list")
    project_slug = str(args.get("project_slug") or "").strip()
    with research_store.writer_lock(BRAIN_DIR / ".research_writer.lock"):
        db = load_recipes()
        db.setdefault("schema_version", 2)
        recipes = db.setdefault("recipes", {})
        old = recipes.get(name, {})
        scope = old.get("project") or (old.get("provenance") or {}).get("project")
        if name.startswith("scout_") or (scope and scope != project_slug):
            return design_qa.make_domain_error("DENIED", "Cannot overwrite a protected recipe", None)
        rec_obj: dict[str, Any] = {
            **old,
            "description": str(args.get("description") or ""),
            "notes": str(args.get("notes") or ""),
            "defaults": args.get("defaults") or {},
            "steps": steps,
            "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        if project_slug:
            rec_obj["project"] = project_slug
        recipes[name] = rec_obj
        research_store.atomic_write_json_durable(RECIPES_FILE, db)
        total_recipes = len(recipes)
    memory_indexed = False
    memory_note = ""
    try:
        meta: dict[str, Any] = {"recipe_name": name, "updated_at": rec_obj["updated_at"]}
        if project_slug:
            meta["project"] = project_slug
        mem_res = _memory_upsert_entry(
            kind="recipe",
            title=name,
            key_slug=f"recipe:{name}",
            content=_recipe_to_memory_text(name, rec_obj),
            tags=["recipe", "learned"],
            metadata=meta,
        )
        memory_indexed = bool(mem_res.get("ok"))
    except Exception as exc:
        memory_note = str(exc)[:240]
    out: dict[str, Any] = {
        "saved": True,
        "recipe": name,
        "path": str(RECIPES_FILE),
        "total_recipes": total_recipes,
        "memory_indexed": memory_indexed,
    }
    if memory_note:
        out["memory_warning"] = memory_note
    return out


def _validate_project_slug(slug: str) -> Path:
    s = str(slug or "").strip()
    if not PROJECT_SLUG_RE.fullmatch(s):
        raise ValueError("Project slug must match ^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,79}$")
    return ensure_inside_root(str(PROJECTS_DIR / s))


def _load_brand_profiles() -> dict[str, Any]:
    if not BRAND_FILE.is_file():
        return {}
    try:
        data = json.loads(BRAND_FILE.read_text(encoding="utf-8"))
        return data.get("profiles") or {}
    except Exception:
        return {}


def _scan_project_files(proj_dir: Path) -> dict[str, list[str]]:
    inventory: dict[str, list[str]] = {}
    for sub in ("assets", "exports", "working"):
        d = proj_dir / sub
        if d.is_dir():
            files = sorted(
                p.relative_to(proj_dir).as_posix()
                for p in d.rglob("*")
                if p.is_file()
            )
            inventory[sub] = files
        else:
            inventory[sub] = []
    return inventory


def _format_yaml_value(val: str) -> str:
    return json.dumps(str(val), ensure_ascii=False)


def _write_project_state_yaml(
    proj_dir: Path,
    slug: str,
    title: str,
    platform: str,
    brand_profile: str,
    palette: dict[str, Any],
    safe_zone_info: dict[str, Any],
    inventory: dict[str, list[str]],
    layers_snapshot: list[dict[str, Any]],
    updated_at: str,
) -> Path:
    lines = [
        f"slug: {_format_yaml_value(slug)}",
        f"title: {_format_yaml_value(title)}",
        f"platform: {_format_yaml_value(platform)}",
        f"brand_profile: {_format_yaml_value(brand_profile)}",
        f"updated_at: {_format_yaml_value(updated_at)}",
        f"safe_zone_box: {json.dumps(safe_zone_info.get('box', []))}",
        "palette:",
        f"  canvas_background: {_format_yaml_value(palette.get('canvas_background', '#000000'))}",
        f"  primary_text: {_format_yaml_value(palette.get('primary_text', '#FFFFFF'))}",
        f"  secondary_text: {_format_yaml_value(palette.get('secondary_text', '#CBD5E1'))}",
        f"  accent: {_format_yaml_value(palette.get('accent', '#38BDF8'))}",
        f"  arabic_font: {_format_yaml_value(palette.get('arabic_font', 'IBM Plex Sans Arabic'))}",
        "files:",
    ]
    for sub in ("assets", "exports", "working"):
        items = inventory.get(sub) or []
        if not items:
            lines.append(f"  {sub}: []")
        else:
            lines.append(f"  {sub}:")
            for f in items:
                lines.append(f"    - {_format_yaml_value(f)}")
    if not layers_snapshot:
        lines.append("layers: []")
    else:
        lines.append("layers:")
        for layer in layers_snapshot:
            if isinstance(layer, dict):
                lname = str(layer.get("name") or "Layer")
                lkind = str(layer.get("kind") or layer.get("type") or "Unknown")
                lines.append(f"  - name: {_format_yaml_value(lname)}")
                lines.append(f"    kind: {_format_yaml_value(lkind)}")
            else:
                lines.append(f"  - name: {_format_yaml_value(str(layer))}")
    out_path = proj_dir / "project_state.yaml"
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return out_path


def _read_simple_yaml_meta(proj_dir: Path) -> dict[str, str]:
    meta: dict[str, str] = {}
    yp = proj_dir / "project_state.yaml"
    if not yp.is_file():
        return meta
    for line in yp.read_text(encoding="utf-8").splitlines():
        if line.startswith(("slug:", "title:", "platform:", "brand_profile:")):
            k, v = line.split(":", 1)
            v = v.strip()
            try:
                meta[k.strip()] = str(json.loads(v))
            except Exception:
                meta[k.strip()] = v.strip('"').strip("'")
    return meta


def _render_project_map(
    slug: str,
    title: str,
    platform: str,
    canvas_w: int,
    canvas_h: int,
    brand_profile: str,
    palette: dict[str, Any],
    safe_zone_info: dict[str, Any],
    inventory: dict[str, list[str]],
    layers_snapshot: list[dict[str, Any]],
    updated_at: str,
) -> str:
    inv_lines = []
    for sub in ("assets", "exports", "working"):
        files = inventory.get(sub) or []
        if files:
            inv_lines.append(f"- `{sub}/` ({len(files)} file(s)): " + ", ".join(f"`{f}`" for f in files))
        else:
            inv_lines.append(f"- `{sub}/` (empty)")
    if layers_snapshot:
        layer_lines = []
        for idx, layer in enumerate(layers_snapshot):
            if isinstance(layer, dict):
                layer_lines.append(
                    f"{idx + 1}. `{layer.get('name', 'Layer')}` ({layer.get('kind') or layer.get('type') or 'Unknown'})"
                )
            else:
                layer_lines.append(f"{idx + 1}. `{layer}`")
    else:
        layer_lines = ["- No layers recorded yet."]

    p60 = palette.get("palette_60_30_10") or {}
    return "\n".join([
        f"# PROJECT_MAP — {title} (`{slug}`)",
        "",
        f"> **Updated:** `{updated_at}`  ",
        f"> **Platform:** `{platform}` (`{canvas_w}x{canvas_h}`) | **Safe Zone Box:** `{safe_zone_info.get('box')}`  ",
        f"> **Brand Profile:** `{brand_profile}` | **Arabic Font:** `{palette.get('arabic_font', 'IBM Plex Sans Arabic')}`  ",
        f"> **Palette 60/30/10:** `60% {p60.get('primary_60', palette.get('canvas_background', '#000000'))}` / `30% {p60.get('secondary_30', palette.get('secondary_text', '#CBD5E1'))}` / `10% {p60.get('accent_10', palette.get('accent', '#38BDF8'))}`",
        "",
        "## [DIRECTORIES]",
        "- `assets/` — source imagery, cutouts, brand marks",
        "- `working/` — editable `.psd` / `.pcraft` project files",
        "- `exports/` — final social PNG previews and deliverables",
        "- `DESIGN.md` — visual direction, typography, and safe-zone specification",
        "- `PROJECT_MEMORY.md` — chronological session and revision log",
        "- `project_state.yaml` — machine-readable manifest indexed by Graphify",
        "",
        "## [FILES_INVENTORY]",
        *inv_lines,
        "",
        "## [LAYERS_SNAPSHOT]",
        *layer_lines,
        "",
    ])


def _run_project_graphify(proj_dir: Path) -> dict[str, Any]:
    graphify_cmd = _resolve_graphify_cmd()
    if graphify_cmd is None:
        return {"ok": True, "skipped": True, "reason": "Graphify CLI not installed (set GRAPHIFY_CMD to enable)."}
    graph_json = proj_dir / "graphify-out" / "graph.json"
    env = dict(os.environ)
    env["GRAPHIFY_BACKEND"] = "none"
    env["GRAPHIFY_QUERY_LOG_DISABLE"] = "1"
    cmds: list[list[str]] = []
    if not graph_json.is_file():
        cmds.append([str(graphify_cmd), "extract", str(proj_dir), "--code-only", "--max-workers", "2"])
        cmds.append([str(graphify_cmd), "cluster-only", str(proj_dir), "--no-label"])
    else:
        cmds.append([str(graphify_cmd), "update", str(proj_dir), "--force"])

    outputs: list[dict[str, Any]] = []
    for cmd in cmds:
        proc = subprocess.run(
            cmd,
            cwd=str(proj_dir),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
            timeout=120,
        )
        outputs.append({
            "cmd": cmd[1:],
            "exit_code": proc.returncode,
            "stdout_tail": proc.stdout[-400:],
            "stderr_tail": proc.stderr[-300:],
        })
        if proc.returncode != 0:
            return {"ok": False, "graph_json": str(graph_json), "steps": outputs}

    nodes = 0
    edges = 0
    if graph_json.is_file():
        try:
            gdata = json.loads(graph_json.read_text(encoding="utf-8"))
            nodes = len(gdata.get("nodes") or [])
            edges = len(gdata.get("links") or gdata.get("edges") or [])
        except Exception:
            pass
    return {"ok": graph_json.is_file(), "graph_json": str(graph_json), "nodes": nodes, "edges": edges, "steps": outputs}


def tool_init_design_project(args: dict[str, Any]) -> dict[str, Any]:
    slug = str(args.get("slug") or "").strip()
    title = str(args.get("title") or "").strip() or slug
    platform = str(args.get("platform") or "ig_3_4").strip()
    brand_profile = str(args.get("brand_profile") or "dark_emerald_neon").strip()
    design_md_content = str(args.get("design_md_content") or "")

    if platform not in SAFE_ZONES:
        raise ValueError(f"Unknown platform '{platform}'. Use one of: {', '.join(SAFE_ZONES)}")
    profiles = _load_brand_profiles()
    if profiles and brand_profile not in profiles:
        raise ValueError(f"Unknown brand_profile '{brand_profile}'. Available: {sorted(profiles.keys())}")
    palette = profiles.get(brand_profile) or {}

    proj_dir = _validate_project_slug(slug)
    project_folders = ("01_Assets_Materials", "02_Reference", "03_Brand_Logo", "04_Exports")
    for sub in project_folders:
        (proj_dir / sub).mkdir(parents=True, exist_ok=True)

    canvas_w, canvas_h = SAFE_ZONES[platform]["canvas"]
    sz_info = compute_safe_zone_info(platform, canvas_w, canvas_h)
    ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    if design_md_content.strip():
        design_text = design_md_content.rstrip() + "\n"
    else:
        p60 = palette.get("palette_60_30_10") or {}
        avoid_lines = []
        for az in sz_info.get("avoid_zones") or []:
            avoid_lines.append(f"- Avoid `{az['name']}`: `{az['rect']}` ({az.get('note', '')})")
        design_text = "\n".join([
            f"# DESIGN — {title}",
            "",
            f"- **Project Slug:** `{slug}`",
            f"- **Platform Preset:** `{platform}` (`{canvas_w}x{canvas_h}`)",
            f"- **Safe Zone Box `[x, y, w, h]`:** `{sz_info['box']}`",
            *avoid_lines,
            f"- **Brand Profile:** `{brand_profile}` (`{palette.get('label', brand_profile)}`)",
            "",
            "## Palette (60 / 30 / 10)",
            f"- **60% Primary (Canvas Background):** `{p60.get('primary_60', palette.get('canvas_background', '#000000'))}`",
            f"- **30% Secondary (Structure / Support):** `{p60.get('secondary_30', palette.get('secondary_text', '#CBD5E1'))}`",
            f"- **10% Accent (CTA / Highlights):** `{p60.get('accent_10', palette.get('accent', '#38BDF8'))}`",
            f"- **Primary Text:** `{palette.get('primary_text', '#FFFFFF')}`",
            f"- **Secondary Text:** `{palette.get('secondary_text', '#CBD5E1')}`",
            "",
            "## Typography",
            f"- **Arabic Font:** `{palette.get('arabic_font', 'IBM Plex Sans Arabic')}` (`direction: rtl`, `language: ar`)",
            f"- **Headline Weight:** `{palette.get('headline_weight', 700)}` | **Body Weight:** `{palette.get('body_weight', 400)}`",
            "",
            "## Layer Stack Rules",
            "1. Background (`Pixel` or solid color, 60% primary)",
            "2. Visual / Subject Cutout (`Pixel` with clean matte)",
            "3. Non-destructive Adjustment / Retouch Layers (Color Grade, Dodge & Burn)",
            "4. Typography & Watermark (`Type` layers strictly inside Safe Zone box)",
            "",
        ])

    ignore_text = "\n".join([
        "01_Assets_Materials/",
        "02_Reference/",
        "03_Brand_Logo/",
        "04_Exports/",
        "assets/",
        "exports/",
        "working/",
        "*.png",
        "*.jpg",
        "*.jpeg",
        "*.webp",
        "*.gif",
        "*.svg",
        "*.psd",
        "*.psb",
        "*.pcraft",
        "*.m3rg",
        "*.ttf",
        "*.otf",
        "*.onnx",
        "*.atn",
        "*.cube",
        "",
    ])

    inventory = _scan_project_files(proj_dir)
    (proj_dir / "DESIGN.md").write_text(design_text, encoding="utf-8")
    (proj_dir / ".graphifyignore").write_text(ignore_text, encoding="utf-8")
    (proj_dir / "PROJECT_MAP.md").write_text(
        _render_project_map(slug, title, platform, canvas_w, canvas_h, brand_profile, palette, sz_info, inventory, [], ts),
        encoding="utf-8",
    )
    mem_text = "\n".join([
        f"# PROJECT_MEMORY — {title} (`{slug}`)",
        "",
        f"> **Created:** `{ts}` | **Platform:** `{platform}` | **Brand Profile:** `{brand_profile}`",
        "",
        "## Chronological Log",
        f"- `{ts}` — Initialized design project `{slug}` with `DESIGN.md`, `PROJECT_MAP.md`, `.graphifyignore`, and `project_state.yaml`.",
        "",
    ])
    (proj_dir / "PROJECT_MEMORY.md").write_text(mem_text, encoding="utf-8")
    state_path = _write_project_state_yaml(proj_dir, slug, title, platform, brand_profile, palette, sz_info, inventory, [], ts)

    return {
        "ok": True,
        "slug": slug,
        "project_dir": str(proj_dir),
        "platform": platform,
        "brand_profile": brand_profile,
        "safe_zone": sz_info,
        "folders": list(project_folders),
        "files_created": [
            str(proj_dir / "DESIGN.md"),
            str(proj_dir / "PROJECT_MAP.md"),
            str(proj_dir / "PROJECT_MEMORY.md"),
            str(proj_dir / ".graphifyignore"),
            str(state_path),
        ],
    }


def tool_sync_project_memory(args: dict[str, Any]) -> dict[str, Any]:
    slug = str(args.get("slug") or "").strip()
    summary = str(args.get("summary") or "").strip()
    if not summary:
        raise ValueError("summary must be a non-empty string")
    design_md_update = str(args.get("design_md_update") or "")
    layers_snapshot = args.get("layers_snapshot") if isinstance(args.get("layers_snapshot"), list) else []
    run_graphify = bool(args.get("run_graphify", True))

    proj_dir = _validate_project_slug(slug)
    if not proj_dir.is_dir():
        raise FileNotFoundError(f"Project directory not found: {proj_dir}. Call init_design_project first.")

    ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    meta = _read_simple_yaml_meta(proj_dir)
    title = meta.get("title") or slug
    platform = meta.get("platform") or "ig_3_4"
    if platform not in SAFE_ZONES:
        platform = "ig_3_4"
    brand_profile = meta.get("brand_profile") or "dark_emerald_neon"
    palette = _load_brand_profiles().get(brand_profile) or {}
    canvas_w, canvas_h = SAFE_ZONES[platform]["canvas"]
    sz_info = compute_safe_zone_info(platform, canvas_w, canvas_h)

    design_path = proj_dir / "DESIGN.md"
    design_updated = False
    if design_md_update.strip():
        if design_md_update.lstrip().startswith("# "):
            design_path.write_text(design_md_update.rstrip() + "\n", encoding="utf-8")
        else:
            existing = design_path.read_text(encoding="utf-8") if design_path.is_file() else f"# DESIGN — {title}\n"
            design_path.write_text(
                existing.rstrip() + f"\n\n## Design Update ({ts})\n{design_md_update.strip()}\n",
                encoding="utf-8",
            )
        design_updated = True

    inventory = _scan_project_files(proj_dir)
    file_counts = {k: len(v) for k, v in inventory.items()}

    map_path = proj_dir / "PROJECT_MAP.md"
    map_path.write_text(
        _render_project_map(slug, title, platform, canvas_w, canvas_h, brand_profile, palette, sz_info, inventory, layers_snapshot, ts),
        encoding="utf-8",
    )

    mem_path = proj_dir / "PROJECT_MEMORY.md"
    mem_existing = mem_path.read_text(encoding="utf-8") if mem_path.is_file() else f"# PROJECT_MEMORY — {title} (`{slug}`)\n\n## Chronological Log\n"
    mem_entry = f"- `{ts}` — {summary} *(layers: {len(layers_snapshot)}, files: assets={file_counts['assets']}, exports={file_counts['exports']}, working={file_counts['working']})*\n"
    mem_path.write_text(mem_existing.rstrip() + "\n" + mem_entry, encoding="utf-8")

    state_path = _write_project_state_yaml(proj_dir, slug, title, platform, brand_profile, palette, sz_info, inventory, layers_snapshot, ts)

    graphify_res: dict[str, Any] | None = None
    if run_graphify:
        graphify_res = _run_project_graphify(proj_dir)

    return {
        "ok": True if (not run_graphify or (graphify_res and graphify_res.get("ok"))) else False,
        "slug": slug,
        "project_dir": str(proj_dir),
        "updated_at": ts,
        "design_updated": design_updated,
        "file_counts": file_counts,
        "layers_count": len(layers_snapshot),
        "state_yaml": str(state_path),
        "graphify": graphify_res,
    }


# --------------------------------------------------------------------------- lightweight local AI (no torch/tf/jax)

def _rgb_to_hex(rgb: Any) -> str:
    r, g, b = (max(0, min(255, int(round(float(c))))) for c in rgb)
    return f"#{r:02X}{g:02X}{b:02X}"


def _hex_to_rgb(hex_color: str) -> tuple[int, int, int] | None:
    s = str(hex_color or "").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    if len(s) != 6:
        return None
    try:
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
    except ValueError:
        return None


def _relative_luminance(rgb: tuple[int, int, int]) -> float:
    def chan(v: int) -> float:
        x = v / 255.0
        return x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4

    return 0.2126 * chan(rgb[0]) + 0.7152 * chan(rgb[1]) + 0.0722 * chan(rgb[2])


def _color_saturation(rgb: tuple[int, int, int]) -> float:
    mx = max(rgb)
    mn = min(rgb)
    return 0.0 if mx == 0 else (mx - mn) / float(mx)


def _suggest_safe_zone(width: int, height: int) -> str:
    if height <= 0 or width <= 0:
        return "ig_4_5"
    ratio = width / float(height)
    if ratio >= 1.35:
        return "yt_16_9"
    if ratio <= 0.65:
        return "reel_9_16"
    if ratio <= 0.775:
        return "ig_3_4"
    return "ig_4_5"


def _match_nearest_brand_profile(primary_hex: str, secondary_hex: str, accent_hex: str) -> dict[str, Any] | None:
    profiles = _load_brand_profiles()
    if not profiles:
        return None
    p_rgb = _hex_to_rgb(primary_hex) or (0, 0, 0)
    s_rgb = _hex_to_rgb(secondary_hex) or (255, 255, 255)
    a_rgb = _hex_to_rgb(accent_hex) or (56, 189, 248)

    best_name = ""
    best_dist = float("inf")
    best_profile: dict[str, Any] = {}
    for pname, prof in profiles.items():
        pal = prof.get("palette_60_30_10") or {}
        c60 = _hex_to_rgb(pal.get("primary_60") or prof.get("canvas_background") or "#000000") or (0, 0, 0)
        c30 = _hex_to_rgb(pal.get("secondary_30") or prof.get("secondary_text") or "#FFFFFF") or (255, 255, 255)
        c10 = _hex_to_rgb(pal.get("accent_10") or prof.get("accent") or "#38BDF8") or (56, 189, 248)
        d = (
            0.5 * sum((p_rgb[i] - c60[i]) ** 2 for i in range(3)) ** 0.5
            + 0.3 * sum((s_rgb[i] - c30[i]) ** 2 for i in range(3)) ** 0.5
            + 0.2 * sum((a_rgb[i] - c10[i]) ** 2 for i in range(3)) ** 0.5
        )
        if d < best_dist:
            best_dist = d
            best_name = pname
            best_profile = prof
    if not best_name:
        return None
    return {
        "profile": best_name,
        "label": best_profile.get("label", best_name),
        "distance": round(best_dist, 2),
        "arabic_font": best_profile.get("arabic_font", "IBM Plex Sans Arabic"),
    }


def _run_tesseract_ocr(img_path: Path, width: int, height: int, ocr_langs: str) -> dict[str, Any]:
    tess = shutil.which("tesseract")
    if not tess:
        return {"ok": False, "error": "tesseract binary not found on PATH", "lines": [], "words": [], "full_text": ""}

    # Verify requested languages if tesseract reports them.
    lang_arg = ocr_langs or "ara+eng"
    try:
        proc = subprocess.run(
            [tess, str(img_path), "stdout", "-l", lang_arg, "--psm", "6", "tsv"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=45,
        )
    except Exception as exc:
        return {"ok": False, "error": f"tesseract execution failed: {exc}", "lines": [], "words": [], "full_text": ""}

    if proc.returncode != 0:
        return {
            "ok": False,
            "error": (proc.stderr or "").strip()[:300] or f"tesseract exit {proc.returncode}",
            "lines": [],
            "words": [],
            "full_text": "",
        }

    words: list[dict[str, Any]] = []
    line_groups: dict[tuple[str, str, str], list[dict[str, Any]]] = {}
    rows = proc.stdout.splitlines()
    for row in rows[1:]:
        parts = row.split("\t")
        if len(parts) < 12:
            continue
        txt = parts[11].strip()
        if not txt:
            continue
        try:
            conf = float(parts[10])
            x, y, w, h = int(parts[6]), int(parts[7]), int(parts[8]), int(parts[9])
        except ValueError:
            continue
        if conf < 20.0:
            continue
        word_entry = {
            "text": txt,
            "confidence": round(conf, 1),
            "bbox": [x, y, w, h],
            "bbox_norm": [
                round(x / max(1, width), 4),
                round(y / max(1, height), 4),
                round(w / max(1, width), 4),
                round(h / max(1, height), 4),
            ],
            "has_arabic": has_arabic(txt),
        }
        words.append(word_entry)
        key = (parts[2], parts[3], parts[4])
        line_groups.setdefault(key, []).append(word_entry)

    lines_out: list[dict[str, Any]] = []
    for key in sorted(line_groups.keys(), key=lambda k: tuple(int(v) if v.isdigit() else 0 for v in k)):
        grp = line_groups[key]
        x1 = min(w["bbox"][0] for w in grp)
        y1 = min(w["bbox"][1] for w in grp)
        x2 = max(w["bbox"][0] + w["bbox"][2] for w in grp)
        y2 = max(w["bbox"][1] + w["bbox"][3] for w in grp)
        joined = " ".join(w["text"] for w in grp)
        lines_out.append({
            "text": joined,
            "direction": "rtl" if has_arabic(joined) else "ltr",
            "confidence": round(sum(w["confidence"] for w in grp) / len(grp), 1),
            "bbox": [x1, y1, x2 - x1, y2 - y1],
            "bbox_norm": [
                round(x1 / max(1, width), 4),
                round(y1 / max(1, height), 4),
                round((x2 - x1) / max(1, width), 4),
                round((y2 - y1) / max(1, height), 4),
            ],
        })

    full_text = "\n".join(ln["text"] for ln in lines_out)
    return {
        "ok": True,
        "languages": lang_arg,
        "word_count": len(words),
        "line_count": len(lines_out),
        "rtl_detected": has_arabic(full_text),
        "full_text": full_text,
        "lines": lines_out,
        "words": words[:120],
    }


def tool_analyze_reference_image(args: dict[str, Any]) -> dict[str, Any]:
    import numpy as np
    from sklearn.cluster import KMeans

    raw_path = str(args.get("image_path") or "").strip()
    if not raw_path:
        raise ValueError("image_path is required")
    img_path = ensure_inside_root(raw_path)
    if not img_path.is_file():
        raise FileNotFoundError(f"Reference image not found: {img_path}")

    n_colors = max(3, min(10, int(args.get("n_colors", 5))))
    run_ocr = bool(args.get("run_ocr", True))
    ocr_langs = str(args.get("ocr_langs") or "ara+eng").strip()

    with Image.open(img_path) as im:
        orig_w, orig_h = im.size
        rgb_img = im.convert("RGB")
        # Thumbnail to max 150x150 preserving visual area proportions (fast & low RAM).
        thumb = rgb_img.copy()
        thumb.thumbnail((150, 150), Image.Resampling.BILINEAR)
        pixels = np.asarray(thumb, dtype=np.float32).reshape(-1, 3)

    unique_count = len(np.unique(pixels.astype(np.uint8), axis=0))
    k = max(1, min(n_colors, unique_count))
    if k == 1:
        centers = pixels[:1]
        labels = np.zeros(len(pixels), dtype=np.int32)
    else:
        km = KMeans(n_clusters=k, n_init=4, random_state=42, max_iter=100)
        labels = km.fit_predict(pixels)
        centers = km.cluster_centers_

    counts = np.bincount(labels, minlength=k)
    total = float(counts.sum()) or 1.0
    clusters: list[dict[str, Any]] = []
    for idx in np.argsort(counts)[::-1]:
        rgb = tuple(max(0, min(255, int(round(float(c))))) for c in centers[idx])
        share = float(counts[idx]) / total
        clusters.append({
            "hex": _rgb_to_hex(rgb),
            "rgb": list(rgb),
            "share_pct": round(share * 100.0, 2),
            "saturation": round(_color_saturation(rgb), 3),
            "luminance": round(_relative_luminance(rgb), 3),
        })

    # Map clusters to 60/30/10 hierarchy cleanly.
    primary = clusters[0]
    secondary = clusters[1] if len(clusters) > 1 else clusters[0]
    if len(clusters) > 2:
        # Prefer the most saturated distinct color among remaining clusters as the 10% accent.
        accent = max(clusters[2:], key=lambda c: (c["saturation"], c["share_pct"]))
    else:
        accent = secondary

    p_rgb = tuple(primary["rgb"])
    suggested_text = "#FFFFFF" if _relative_luminance(p_rgb) < 0.45 else "#111827"
    mode = "Dark" if _relative_luminance(p_rgb) < 0.35 else ("Minimal" if primary["saturation"] < 0.15 else "Light")
    palette_60_30_10 = {
        "primary_60": primary["hex"],
        "secondary_30": secondary["hex"],
        "accent_10": accent["hex"],
        "suggested_text": suggested_text,
        "mode": mode,
        "measured_shares_pct": {
            "primary_60": primary["share_pct"],
            "secondary_30": secondary["share_pct"],
            "accent_10": accent["share_pct"],
        },
    }

    ocr_result = (
        _run_tesseract_ocr(img_path, orig_w, orig_h, ocr_langs)
        if run_ocr
        else {"ok": True, "skipped": True, "lines": [], "words": [], "full_text": ""}
    )

    suggested_zone = _suggest_safe_zone(orig_w, orig_h)
    return {
        "ok": True,
        "image_path": str(img_path),
        "width": orig_w,
        "height": orig_h,
        "thumbnail_size": [thumb.size[0], thumb.size[1]],
        "aspect_ratio": round(orig_w / max(1, orig_h), 3),
        "suggested_safe_zone": suggested_zone,
        "palette_60_30_10": palette_60_30_10,
        "dominant_colors": clusters,
        "suggested_brand_profile": _match_nearest_brand_profile(
            palette_60_30_10["primary_60"],
            palette_60_30_10["secondary_30"],
            palette_60_30_10["accent_10"],
        ),
        "ocr": ocr_result,
    }


def _get_hybrid_memory() -> HybridMemoryEngine:
    global _HYBRID_MEMORY
    if _HYBRID_MEMORY is None or _HYBRID_MEMORY.db_path != VECTOR_MEMORY_DB:
        _HYBRID_MEMORY = HybridMemoryEngine(VECTOR_MEMORY_DB, VECTOR_MODELS_DIR, EMBED_MODEL_NAME, logger=log)
        if (BRAIN_DIR / ".research_pending.json").exists() or (BRAIN_DIR / "imported_skills").is_dir():
            result = research_store.reconcile_pending(BRAIN_DIR, _HYBRID_MEMORY)
            if not result.get("ok"):
                _HYBRID_MEMORY = None
                raise RuntimeError("Approved knowledge reconciliation failed")
    return _HYBRID_MEMORY


def _get_embedding_model() -> Any:
    """Backward-compatible wrapper: loads fastembed ONLY if cached locally."""
    return _get_hybrid_memory()._try_get_local_embed_model()


def _init_memory_db() -> sqlite3.Connection:
    return _get_hybrid_memory().connect()


def _recipe_to_memory_text(name: str, recipe: dict[str, Any]) -> str:
    desc = str(recipe.get("description") or "")
    notes = str(recipe.get("notes") or "")
    steps = recipe.get("steps") or []
    step_tools = [str(s.get("tool") or s.get("method") or "") for s in steps if isinstance(s, dict)]
    defaults = recipe.get("defaults") or {}
    return (
        f"Recipe: {name}\n"
        f"Description: {desc}\n"
        f"Notes: {notes}\n"
        f"Steps: {', '.join(step_tools)}\n"
        f"Defaults: {json.dumps(defaults, ensure_ascii=False)}"
    )


def _memory_upsert_entry(
    kind: str,
    title: str,
    content: str,
    tags: list[str] | None = None,
    metadata: dict[str, Any] | None = None,
    key_slug: str | None = None,
    visual_sig: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return _get_hybrid_memory().upsert(
        kind=kind,
        title=title,
        content=content,
        tags=tags,
        metadata=metadata,
        key_slug=key_slug,
        visual_sig=visual_sig,
    )


def _memory_reindex_brain() -> dict[str, Any]:
    mem = _get_hybrid_memory()
    items: list[tuple[str, str, str, str, list[str], dict[str, Any], dict[str, Any] | None]] = []
    db = load_recipes()
    for name, rec in (db.get("recipes") or {}).items():
        if isinstance(rec, dict):
            defaults = rec.get("defaults") or {}
            hex_colors = [
                str(v)
                for k, v in defaults.items()
                if isinstance(v, str) and v.startswith("#") and len(v) == 7
            ]
            vis_sig = hex_palette_to_signature(hex_colors) if hex_colors else None
            meta: dict[str, Any] = {"recipe_name": name}
            proj = str(rec.get("project") or (rec.get("provenance") or {}).get("project") or "").strip()
            if proj:
                meta["project"] = proj
            if isinstance(rec.get("generation"), int):
                meta["generation"] = rec["generation"]
            items.append((
                "recipe",
                name,
                f"recipe:{name}",
                _recipe_to_memory_text(name, rec),
                ["recipe", "studio-brain"],
                meta,
                vis_sig,
            ))
    # Index approved v1 imported_skills/<id>.json
    imported_dir = BRAIN_DIR / "imported_skills"
    if imported_dir.is_dir():
        for skill_file in sorted(imported_dir.glob("*.json")):
            try:
                doc = research_policy.parse_strict_json(skill_file.read_text(encoding="utf-8"))
                ok_v1, _ = research_policy.validate_v1_document(doc, kind="imported_skill")
                if not ok_v1:
                    continue
                sid = str(doc.get("id") or skill_file.stem)
                tag = str(doc.get("tag") or "")
                proj = str(doc.get("project") or "")
                summary = str(doc.get("summary") or "")
                meta = {
                    "skill_id": sid,
                    "tag": tag,
                    "source_url": doc.get("source_url", ""),
                    "license": doc.get("license", ""),
                    "generation": int(doc.get("generation", 1)),
                }
                if proj:
                    meta["project"] = proj
                items.append((
                    "skill",
                    f"{tag}:{sid}" if tag else sid,
                    f"skill:{sid}",
                    f"Imported Skill ({tag}): {summary}",
                    ["skill", "imported", tag] if tag else ["skill", "imported"],
                    meta,
                    None,
                ))
            except Exception:
                continue
    profiles = _load_brand_profiles()
    for pname, prof in profiles.items():
        if isinstance(prof, dict):
            pal = prof.get("palette_60_30_10") or {}
            p60 = str(pal.get("primary_60") or prof.get("canvas_background") or "#101418")
            s30 = str(pal.get("secondary_30") or prof.get("secondary_text") or "#CBD5E1")
            a10 = str(pal.get("accent_10") or prof.get("accent") or "#38BDF8")
            sz_key = str(prof.get("default_safe_zone") or "ig_3_4")
            cw, ch = SAFE_ZONES.get(sz_key, {}).get("canvas", (1080, 1440))
            vis_sig = hex_palette_to_signature([p60, s30, a10], aspect_ratio=cw / max(1, ch))
            txt = (
                f"Brand Profile: {pname} ({prof.get('label', pname)})\n"
                f"Mode: {pal.get('mode', '')} | Safe Zone: {sz_key} | "
                f"Arabic Font: {prof.get('arabic_font', '')}\n"
                f"60/30/10 Palette: primary={p60}, secondary={s30}, accent={a10}"
            )
            items.append((
                "brand_profile",
                prof.get("label", pname),
                f"brand:{pname}",
                txt,
                ["brand", "palette", "60-30-10"],
                {"profile_key": pname, "palette_60_30_10": pal},
                vis_sig,
            ))
    res = mem.bulk_upsert(items)
    try:
        rec_res = research_store.reconcile_pending(BRAIN_DIR, mem)
        res["reconciled_pending"] = rec_res
    except Exception as exc:
        res["reconcile_warning"] = str(exc)[:200]
    return res


def tool_memory_search_and_learn(args: dict[str, Any]) -> dict[str, Any]:
    mem = _get_hybrid_memory()
    action = str(args.get("action") or "search").strip().lower()
    raw_q = args.get("query_or_entry")
    top_k = max(1, min(30, int(args.get("top_k", 5))))
    kind_filter = str(args.get("kind") or "").strip().lower()
    project_slug = str(args.get("project_slug") or "").strip() or None

    if action == "stats":
        return mem.stats()

    if action in ("reindex_recipes", "reindex"):
        res = _memory_reindex_brain()
        res["action"] = action
        return res

    if action == "list":
        return mem.list_entries(top_k=top_k, kind_filter=kind_filter, project_slug=project_slug)

    if action == "delete":
        return mem.delete(str(raw_q or "").strip(), project_slug=project_slug)

    if action in ("learn", "add", "upsert", "save"):
        if isinstance(raw_q, dict):
            title = str(raw_q.get("title") or args.get("title") or "").strip()
            content = str(raw_q.get("content") or raw_q.get("text") or "").strip()
            kind = str(raw_q.get("kind") or args.get("kind") or "lesson").strip().lower()
            tags = raw_q.get("tags") if isinstance(raw_q.get("tags"), list) else (args.get("tags") or [])
            metadata = raw_q.get("metadata") if isinstance(raw_q.get("metadata"), dict) else (args.get("metadata") or {})
            key_slug = str(raw_q.get("key_slug") or args.get("key_slug") or "").strip() or None
            vis_sig = raw_q.get("visual_sig") if isinstance(raw_q.get("visual_sig"), dict) else None
        else:
            content = str(raw_q or "").strip()
            title = str(args.get("title") or content[:64]).strip()
            kind = str(args.get("kind") or "lesson").strip().lower()
            tags = args.get("tags") if isinstance(args.get("tags"), list) else []
            metadata = args.get("metadata") if isinstance(args.get("metadata"), dict) else {}
            key_slug = str(args.get("key_slug") or "").strip() or None
            vis_sig = args.get("visual_sig") if isinstance(args.get("visual_sig"), dict) else None
        if metadata.get("project") and metadata["project"] != project_slug:
            raise PermissionError("Memory project mismatch")
        if project_slug and "project" not in metadata:
            metadata = {**metadata, "project": project_slug}
        res = mem.upsert(
            kind=kind,
            title=title,
            content=content,
            tags=tags,
            metadata=metadata,
            key_slug=key_slug,
            visual_sig=vis_sig,
        )
        res["action"] = "learn"
        return res

    if action == "search":
        query = str(raw_q.get("query") if isinstance(raw_q, dict) else (raw_q or "")).strip()
        if not query:
            raise ValueError("query_or_entry must be a non-empty search string")
        if mem.stats().get("total_entries", 0) == 0:
            _memory_reindex_brain()
        return mem.search(query=query, top_k=top_k, kind_filter=kind_filter, project_slug=project_slug)

    raise ValueError(f"Unknown action '{action}'. Use one of: search, learn, list, delete, reindex_recipes, stats")


# --------------------------------------------------------------------------- Phase 2.4 Studio Tools


def tool_search_free_assets(args: dict[str, Any]) -> dict[str, Any]:
    return studio_extensions.search_free_assets(
        query=str(args.get("query") or ""),
        category=str(args.get("category") or "all"),
        source=str(args.get("source") or "all"),
        limit=int(args.get("limit", 12)),
        data_dir=DATA_DIR,
    )


def tool_insert_asset_layer(args: dict[str, Any]) -> dict[str, Any]:
    url_or_path = str(args.get("url_or_path") or "").strip()
    layer_name = str(args.get("layer_name") or "").strip()
    auto_cutout = bool(args.get("auto_cutout", False))
    assets_dir = ROOT / "assets_library"

    resolved = studio_extensions.download_or_resolve_asset(url_or_path, assets_dir=assets_dir, root_dir=ROOT)
    asset_path = Path(resolved["path"])
    cutout_info: dict[str, Any] = {"applied": False}
    if auto_cutout and asset_path.suffix.lower() != ".svg":
        model_root = ROOT / "mobde3" / "models"
        isnet_path = model_root / "isnet-general-use" / "isnet-general-use.onnx"
        if not isnet_path.is_file():
            isnet_path = model_root / "isnet-general-use.onnx"
        cutout_out = assets_dir / f"{asset_path.stem}_cutout.png"
        cutout_info = studio_extensions.try_isnet_cutout(asset_path, cutout_out, model_path=isnet_path)
        if cutout_info.get("applied"):
            asset_path = cutout_out

    effective_name = layer_name or asset_path.stem
    inserted_via = "staged"
    engine_result: Any = None
    try:
        if _probe_live()["reachable"] or _resolve_headless_cli() is not None:
            engine_result = _client_call(
                "engine.execute",
                {"command": "file.placeEmbedded", "args": {"path": str(asset_path), "name": effective_name}},
            )
            inserted_via = "headless" if _use_headless() else "live"
    except Exception as exc:
        engine_result = {"warning": str(exc)}

    return {
        "ok": True,
        "layer_name": effective_name,
        "path": str(asset_path),
        "downloaded": resolved["downloaded"],
        "bytes": resolved["bytes"],
        "format": resolved["format"],
        "auto_cutout": cutout_info,
        "inserted_via": inserted_via,
        "engine_result": engine_result,
    }


def tool_remove_masked_object(args: dict[str, Any]) -> dict[str, Any]:
    raw_img = str(args.get("image_path") or "").strip()
    raw_mask = str(args.get("mask_path") or "").strip()
    mode = str(args.get("mode") or "auto").strip().lower()
    if not raw_img or not raw_mask:
        raise ValueError("Both image_path and mask_path are required (paths inside PHOTOCRAFT_ROOT).")
    img_path = ensure_inside_root(raw_img)
    mask_path = ensure_inside_root(raw_mask)
    out_raw = str(args.get("output_path") or "").strip()
    if out_raw:
        out_path = ensure_inside_root(out_raw)
    else:
        out_path = img_path.with_name(f"{img_path.stem}_inpainted.png")
    lama_model = ROOT / "mobde3" / "models" / "lama_fp32.onnx"
    return studio_extensions.run_object_removal(
        image_path=img_path,
        mask_path=mask_path,
        output_path=out_path,
        mode=mode,
        lama_model_path=lama_model,
    )


def tool_match_reference_memory(args: dict[str, Any]) -> dict[str, Any]:
    image_input = str(args.get("image_path_or_b64") or "").strip()
    top_k = max(1, min(15, int(args.get("top_k", 3))))
    if not image_input:
        raise ValueError("image_path_or_b64 is required")
    # If it looks like a local path, enforce containment inside ROOT.
    if len(image_input) < 512 and not image_input.lower().startswith("data:image/"):
        maybe_path = Path(image_input)
        if maybe_path.exists() or ("/" in image_input or "\\" in image_input):
            image_input = str(ensure_inside_root(image_input))
    mem = _get_hybrid_memory()
    if mem.stats().get("visual_signatures", 0) == 0:
        _memory_reindex_brain()
    return mem.match_visual(image_input, top_k=top_k)


def tool_build_carousel_deck(args: dict[str, Any]) -> dict[str, Any]:
    slug = str(args.get("slug") or "").strip()
    slides = args.get("slides") or []
    platform = str(args.get("platform") or "ig_3_4").strip()
    brand_profile = str(args.get("brand_profile") or "dark_emerald_neon").strip()
    if not slug:
        raise ValueError("slug is required")
    if not isinstance(slides, list) or not slides:
        raise ValueError("slides must be a non-empty list of slide objects")
    if platform not in SAFE_ZONES:
        raise ValueError(f"Unknown platform '{platform}'. Use one of: {', '.join(SAFE_ZONES)}")

    profiles = _load_brand_profiles()
    palette = profiles.get(brand_profile) or {}
    p60 = palette.get("palette_60_30_10") or {}
    canvas_w, canvas_h = SAFE_ZONES[platform]["canvas"]
    sz_info = compute_safe_zone_info(platform, canvas_w, canvas_h)
    safe_x, safe_y, safe_w, safe_h = sz_info["box"]

    proj_dir = _validate_project_slug(slug)
    exports_dir = proj_dir / "04_Exports" / "carousel"
    exports_dir.mkdir(parents=True, exist_ok=True)

    # Enforce 1-2 fonts max across the entire deck.
    headline_font = str(palette.get("arabic_font") or "IBM Plex Sans Arabic")
    body_font = str(palette.get("body_font") or headline_font)
    total = len(slides)
    built_slides: list[dict[str, Any]] = []
    for idx, slide in enumerate(slides, start=1):
        if not isinstance(slide, dict):
            continue
        headline = str(slide.get("headline") or f"Slide {idx}").strip()
        body = str(slide.get("body") or "").strip()
        cta = str(slide.get("cta") or "").strip()
        is_rtl = has_arabic(headline) or has_arabic(body)
        built_slides.append({
            "index": idx,
            "label": f"{idx:02d}/{total:02d}",
            "headline": headline,
            "body": body,
            "cta": cta,
            "direction": "rtl" if is_rtl else "ltr",
            "language": "ar" if is_rtl else "en",
            "fonts": {"headline": headline_font, "body": body_font},
            "palette_60_30_10": {
                "primary_60": p60.get("primary_60", palette.get("canvas_background", "#0A0F14")),
                "secondary_30": p60.get("secondary_30", palette.get("secondary_text", "#CBD5E1")),
                "accent_10": p60.get("accent_10", palette.get("accent", "#38BDF8")),
            },
            "grid_anchors": {
                "safe_zone_box": [safe_x, safe_y, safe_w, safe_h],
                "logo_anchor": [safe_x, safe_y],
                "slide_counter_anchor": [safe_x + safe_w - 80, safe_y],
                "headline_anchor": [safe_x, safe_y + int(safe_h * 0.28)],
                "body_anchor": [safe_x, safe_y + int(safe_h * 0.50)],
                "footer_anchor": [safe_x, safe_y + safe_h - 48],
            },
        })

    manifest = {
        "ok": True,
        "slug": slug,
        "platform": platform,
        "canvas": [canvas_w, canvas_h],
        "brand_profile": brand_profile,
        "safe_zone": sz_info,
        "font_pair": [headline_font, body_font] if body_font != headline_font else [headline_font],
        "slide_count": len(built_slides),
        "slides": built_slides,
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    manifest_path = exports_dir / "carousel_manifest.json"
    atomic_write_json(manifest_path, manifest)
    manifest["manifest_path"] = str(manifest_path)
    return manifest


def _summarize_lessons_log(max_chars: int = 1200) -> str:
    lp = BRAIN_DIR / "lessons_log.md"
    if not lp.is_file():
        return ""
    text = lp.read_text(encoding="utf-8", errors="replace").strip()
    if len(text) <= max_chars:
        return text
    # Keep header + most recent lessons tail.
    head = text[:320].rstrip()
    tail = text[-(max_chars - 350):].lstrip()
    return f"{head}\n...\n{tail}"


def _probe_live() -> dict[str, Any]:
    try:
        with socket.create_connection((CONTROL_HOST, CONTROL_PORT), timeout=0.25):
            return {
                "reachable": True,
                "transport": f"tcp://{CONTROL_HOST}:{CONTROL_PORT}",
                "token_file_exists": TOKEN_FILE.is_file(),
            }
    except OSError as exc:
        return {
            "reachable": False,
            "transport": f"tcp://{CONTROL_HOST}:{CONTROL_PORT}",
            "token_file_exists": TOKEN_FILE.is_file(),
            "note": str(exc)[:160],
        }


def tool_studio_preflight(args: dict[str, Any]) -> dict[str, Any]:
    task = str(args.get("task") or "").strip()
    if not task:
        raise ValueError("task is required")
    project_slug = str(args.get("project_slug") or "").strip()
    cmd_filter = str(args.get("include_commands_filter") or "").strip()

    # 1. Runtime & resource guardrails
    os_name = "windows" if os.name == "nt" else ("darwin" if sys.platform == "darwin" else "linux")
    constitution_path = ROOT / "STUDIO_CONSTITUTION.md"
    banned_loaded = [m for m in ("torch", "tensorflow", "jax") if m in sys.modules]
    cli = _resolve_headless_cli()
    connectivity = {} if PHOTOCRAFT_MODE == "headless" else _probe_live()
    effective_mode = "live"
    if PHOTOCRAFT_MODE == "headless" or (PHOTOCRAFT_MODE == "auto" and not connectivity["reachable"]):
        effective_mode = "headless-auto" if PHOTOCRAFT_MODE == "auto" else "headless"
        connectivity = {"reachable": cli is not None, "transport": "headless-cli",
                        "cli_path": str(cli) if cli else None}
    runtime: dict[str, Any] = {
        "effective_mode": effective_mode,
        "cli_available": cli is not None,
        "os": os_name,
        "mode": PHOTOCRAFT_MODE,
        "profile": f"{os_name}-{PHOTOCRAFT_MODE}",
        "root": str(ROOT),
        "connectivity": connectivity,
        "constitution_present": constitution_path.is_file(),
        "skill_md_bytes": (ROOT / "skills" / "photocraft-studio" / "SKILL.md").stat().st_size
        if (ROOT / "skills" / "photocraft-studio" / "SKILL.md").is_file()
        else 0,
        "resource_limits": {
            "peak_rss_ceiling_mb": 1200,
            "singleton_onnx_loaded": _EMBED_MODEL is not None,
            "embed_model": EMBED_MODEL_NAME,
            "forbidden_frameworks_loaded": banned_loaded,
        },
    }

    # 2. Memory hits (top 5) + lessons summary
    memory_hits: list[dict[str, Any]] = []
    memory_warning = ""
    try:
        mem_args: dict[str, Any] = {"action": "search", "query_or_entry": task, "top_k": 5}
        if project_slug:
            mem_args["project_slug"] = project_slug
        mem_res = tool_memory_search_and_learn(mem_args)
        if mem_res.get("ok") is False or not isinstance(mem_res.get("results"), list):
            raise ValueError("Local memory search incomplete")
        memory_hits = mem_res["results"]
    except Exception as exc:
        memory_warning = str(exc)[:240]

    # 3. Project context (DESIGN.md + PROJECT_MEMORY.md)
    project_context: dict[str, Any] = {"slug": project_slug or None, "exists": False}
    if project_slug:
        try:
            proj_dir = _validate_project_slug(project_slug)
            if proj_dir.is_dir():
                project_context["exists"] = True
                design_p = proj_dir / "DESIGN.md"
                mem_p = proj_dir / "PROJECT_MEMORY.md"
                if design_p.is_file():
                    project_context["design_md"] = design_p.read_text(encoding="utf-8", errors="replace")[:2000]
                if mem_p.is_file():
                    mtxt = mem_p.read_text(encoding="utf-8", errors="replace")
                    project_context["project_memory_tail"] = mtxt[-1500:]
        except Exception as exc:
            project_context["error"] = str(exc)[:180]

    # 4. Dynamic live capabilities (always derived from runtime registries; filter project-scoped recipes)
    raw_recipes = load_recipes().get("recipes") or {}
    recipes: list[str] = []
    for rname, rec in sorted(raw_recipes.items()):
        rproj = ""
        if isinstance(rec, dict):
            rproj = str(rec.get("project") or (rec.get("provenance") or {}).get("project") or "").strip()
        if rproj and rproj != project_slug:
            continue
        recipes.append(rname)
    actions = sorted(p.name for p in ACTIONS_DIR.glob("*.atn")) if ACTIONS_DIR.is_dir() else []
    profiles = sorted(_load_brand_profiles().keys())
    local_fonts = list_local_font_files()
    capabilities: dict[str, Any] = {
        "mcp_tools_count": len(TOOLS),
        "mcp_tools": [t["name"] for t in TOOLS],
        "recipes_count": len(recipes),
        "recipes": recipes,
        "actions_count": len(actions),
        "actions": actions,
        "brand_profiles_count": len(profiles),
        "brand_profiles": profiles,
        "local_fonts_count": len(local_fonts),
    }

    if cmd_filter:
        try:
            matched = tool_list_commands({"filter": cmd_filter, "limit": 25})
            capabilities["filtered_commands"] = matched.get("commands") or []
        except Exception as exc:
            capabilities["filtered_commands_error"] = str(exc)[:180]

    out: dict[str, Any] = {
        "ok": True,
        "task": task,
        "constitution_ref": "STUDIO_CONSTITUTION.md" if runtime["constitution_present"] else None,
        "runtime": runtime,
        "memory_hits": memory_hits,
        "lessons_summary": _summarize_lessons_log(),
        "project_context": project_context,
        "capabilities": capabilities,
    }
    if memory_warning:
        out["memory_warning"] = memory_warning
    return out


# --------------------------------------------------------------------------- Phase 3 Design QA Humble Adapters

_QA_EDIT_CHAIN = design_qa.EditChainState()
_QA_SNAPSHOT_ADAPTER: qa_io.FileSnapshotAdapter | None = None


def _get_snapshot_adapter() -> qa_io.FileSnapshotAdapter:
    global _QA_SNAPSHOT_ADAPTER
    if _QA_SNAPSHOT_ADAPTER is None or _QA_SNAPSHOT_ADAPTER.projects_dir != PROJECTS_DIR.resolve():
        def _write_copy(dest_path: Path) -> None:
            if not _resolve_headless_cli():
                raise NotImplementedError("Checkpoint verification requires the isolated PhotoCraft CLI")
            resp = CLIENT.call_protocol("app.save", {"path": str(dest_path)})
            if not resp.get("ok"):
                raise RuntimeError(f"Checkpoint copy failed: {resp.get('error')}")
            if not dest_path.is_file() or dest_path.stat().st_size <= 0:
                raise RuntimeError("Checkpoint copy produced missing or empty file")

        def _verify_copy(path: Path, revision: str, fingerprint: str) -> bool:
            with _isolated_document(path) as inspect:
                layers = _QA_RENDERER.decode_layers(inspect("layer.list", {}))
                return (design_qa.compute_layer_fingerprint(layers) == fingerprint
                        and _QA_RENDERER.get_document_state().get("revision") == revision)

        def _restore_copy(src_path: Path, receipt: design_qa.SnapshotReceipt) -> dict[str, Any]:
            resp = CLIENT.call_protocol("app.open", {"path": str(src_path)})
            if not resp.get("ok"):
                raise RuntimeError(f"Restore open failed: {resp.get('error')}")
            if design_qa.compute_layer_fingerprint(_QA_RENDERER.list_layers()) != receipt.layer_fingerprint:
                raise RuntimeError("Recovered layers differ from the verified checkpoint")
            tool_get_preview({})
            return {"ok": True, "path": str(src_path), "result": resp.get("result")}

        _QA_SNAPSHOT_ADAPTER = qa_io.FileSnapshotAdapter(
            projects_dir=PROJECTS_DIR,
            write_copy_fn=_write_copy,
            reopen_verify_fn=_verify_copy,
            writer_guard=lambda: research_store.writer_lock(DATA_DIR / "checkpoints.lock"),
            restore_fn=_restore_copy,
        )
    return _QA_SNAPSHOT_ADAPTER


@contextmanager
def _isolated_document(path: Path):
    """Use a private CLI session so inspection never modifies the active canvas."""
    isolated = ControlClient(CONTROL_HOST, CONTROL_PORT)
    try:
        opened = isolated._call_headless("doc.open", {"path": str(path)})
        if not opened.get("ok"):
            raise RuntimeError("Could not reopen isolated document")

        def execute(command, params):
            return isolated._call_headless("engine.execute", {"command": command, "params": params})

        yield execute
    finally:
        if isolated._session_dir:
            isolated._session_dir.cleanup()


class _ServerRendererAdapter:
    """Humble Object implementing design_qa.RendererPort over the live/headless CLIENT."""

    def get_document_state(self) -> dict[str, Any]:
        doc = CLIENT.execute("document.inspect", {})
        if not doc.get("ok"):
            return {"has_document": False, "engine": PHOTOCRAFT_MODE}
        res = doc.get("result") or {}
        if not isinstance(res, dict):
            return {"has_document": False, "engine": PHOTOCRAFT_MODE}
        width = int(res.get("width") or 0)
        height = int(res.get("height") or 0)
        if width <= 0 or height <= 0:
            return {"has_document": False, "engine": PHOTOCRAFT_MODE}
        revision = str(res.get("revision") or res.get("id") or res.get("document_id") or f"{width}x{height}")
        engine = "headless" if _use_headless() else "live"
        return {
            "has_document": True,
            "width": width,
            "height": height,
            "revision": revision,
            "engine_mode": engine,
            "headless_isolated": engine.startswith("headless"),
        }

    def list_layers(self) -> list[design_qa.LayerInfo]:
        return self.decode_layers(CLIENT.execute("layer.list", {}))

    @staticmethod
    def decode_layers(resp: dict[str, Any]) -> list[design_qa.LayerInfo]:
        if not resp.get("ok"):
            raise RuntimeError("Layer inspection failed")
        raw_layers = resp.get("result")
        if isinstance(raw_layers, dict):
            raw_layers = raw_layers.get("layers")
        if not isinstance(raw_layers, list):
            raise ValueError("Missing layer list")
        layers: list[design_qa.LayerInfo] = []
        for entry in qa_io.flatten_layers(raw_layers):
            lid = entry.get("id", entry.get("layer_id"))
            if not design_qa.is_valid_layer_id(lid):
                raise ValueError("Missing stable layer ID")
            raw_bounds = entry.get("bounds")
            box = design_qa.parse_box(raw_bounds) if raw_bounds is not None else None
            if box is None and all(k in entry for k in ("x", "y", "width", "height")):
                box = design_qa.parse_box([entry["x"], entry["y"], entry["width"], entry["height"]])
            layers.append(
                design_qa.LayerInfo(
                    layer_id=lid,
                    name=str(entry.get("name") or f"layer_{lid}"),
                    visible=bool(entry.get("visible", True)),
                    locked=bool(entry.get("locked", False)),
                    is_background=bool(entry.get("is_background", False)),
                    is_group=bool(entry.get("is_group", False)),
                    bounds=box,
                    kind=str(entry.get("kind") or entry.get("type") or "layer"),
                    text=str(entry.get("text") or ""),
                    font=str(entry.get("font") or ""),
                    font_size=int(entry.get("font_size") or 0),
                    direction=str(entry.get("direction") or ""),
                    language=str(entry.get("language") or ""),
                    has_effects=bool(entry.get("has_effects", False)),
                )
            )
        return layers

    def list_available_fonts(self) -> list[str]:
        resp = CLIENT.execute("type.fonts", {})
        fonts: list[str] = []
        if resp.get("ok"):
            res = resp.get("result")
            if isinstance(res, dict):
                fonts.extend(str(f) for f in (res.get("fonts") or res.get("families") or []))
            elif isinstance(res, list):
                fonts.extend(str(f) for f in res)
        for fpath in list_local_font_files():
            stem = Path(fpath["path"]).stem
            if stem not in fonts:
                fonts.append(stem)
        return fonts

    def measure_text_bounds(
        self,
        layer: design_qa.LayerInfo,
        size_px: int,
        direction: str,
        language: str,
    ) -> design_qa.Box | None:
        if not _resolve_headless_cli() or time.monotonic() >= self.probe_deadline:
            return None
        with tempfile.TemporaryDirectory(dir=ROOT, prefix=".fit-") as tmp:
            document = Path(tmp) / "measure.pcraft"
            if not CLIENT.call_protocol("app.save", {"path": str(document)}).get("ok"):
                return None
            with _isolated_document(document) as execute:
                style = qa_io.type_style(layer.layer_id, size_px, direction, language, self.px_per_pt)
                if not execute("type.setStyle", style).get("ok"):
                    return None
                info = execute("type.info", {"layer": layer.layer_id})
                measured = info.get("result") or {}
                if not info.get("ok") or measured.get("text") != layer.text or measured.get("warnings"):
                    return None
                if measured.get("textCut"):
                    return design_qa.Box(-1, -1, 1, 1)
                rows = self.decode_layers(execute("layer.list", {}))
                return next((row.bounds for row in rows if row.layer_id == layer.layer_id), None)

    def move_layer(self, layer_id: design_qa.LayerId, dx: int, dy: int) -> dict[str, Any]:
        cmds = {c.get("id") for c in CLIENT.get_commands() if isinstance(c, dict)}
        if "layer.translate" in cmds:
            return CLIENT.execute("layer.translate", {"layer": layer_id, "dx": dx, "dy": dy})
        return design_qa.make_domain_error("UNSUPPORTED", "Engine does not advertise layer.translate", None)

    def set_text_size(
        self,
        layer_id: design_qa.LayerId,
        size_px: int,
        direction: str,
        language: str,
    ) -> dict[str, Any]:
        cmds = {c.get("id") for c in CLIENT.get_commands() if isinstance(c, dict)}
        if "type.setStyle" in cmds:
            return CLIENT.execute("type.setStyle", qa_io.type_style(
                layer_id, size_px, direction, language, self.px_per_pt))
        return design_qa.make_domain_error("UNSUPPORTED", "Engine does not advertise type.setStyle", None)


class _TextProbe(_ServerRendererAdapter):
    """Per-request text metadata. Never reuse a previous document's metrics."""

    def __init__(self, layer_id):
        self.layer_id = layer_id
        self.probe_deadline = time.monotonic() + 30
        self.px_per_pt = 1.0

    def list_layers(self):
        rows = super().list_layers()
        self.base_layers = list(rows)
        for idx, row in enumerate(rows):
            if str(row.layer_id) != str(self.layer_id):
                continue
            response = CLIENT.execute("type.info", {"layer": row.layer_id})
            if not response.get("ok"):
                raise ValueError("Expected a measurable text layer")
            self.text_row, self.px_per_pt = qa_io.text_metrics(row, response["result"])
            rows[idx] = self.text_row
        return rows


_QA_RENDERER = _ServerRendererAdapter()


def tool_studio_get_instructions(args: dict[str, Any]) -> dict[str, Any]:
    return design_qa.studio_get_instructions(
        args,
        brand_profiles=_load_brand_profiles(),
        lessons_summary=_summarize_lessons_log(),
        references=[
            "STUDIO_CONSTITUTION.md",
            "studio-brain/DESIGNER_AGENT.md",
            "skills/photocraft-studio/references/research-qa.md",
        ],
    )


def tool_detect_overlaps(args: dict[str, Any]) -> dict[str, Any]:
    return design_qa.detect_overlaps(args, _QA_RENDERER)


def tool_snap_to_safe_area(args: dict[str, Any]) -> dict[str, Any]:
    return design_qa.snap_to_safe_area(args, _QA_RENDERER, _get_snapshot_adapter(), _QA_EDIT_CHAIN)


def tool_fit_text_to_box(args: dict[str, Any]) -> dict[str, Any]:
    return design_qa.fit_text_to_box(args, _TextProbe(args.get("layer_id")), _get_snapshot_adapter(), _QA_EDIT_CHAIN)


def tool_save_checkpoint(args: dict[str, Any]) -> dict[str, Any]:
    return design_qa.save_checkpoint(args, _QA_RENDERER, _get_snapshot_adapter(), _QA_EDIT_CHAIN)


# --------------------------------------------------------------------------- MCP registry

TOOLS: list[dict[str, Any]] = [
    {
        "name": "get_state",
        "description": "Return active PhotoCraft session, document dimensions, ordered layer tree, and CRAFT_FONT_STORE font summary.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "get_preview",
        "description": "Export a PNG preview of the current canvas composite (via scoped desktop PNG export or headless doc.render) or full UI window (mode='ui').",
        "inputSchema": {
            "type": "object",
            "properties": {
                "output_path": {"type": "string", "description": "Output PNG path inside PHOTOCRAFT_ROOT (default PhotoCraftData/preview.png)."},
                "mode": {"type": "string", "enum": ["canvas", "ui"], "default": "canvas"},
                "include_base64": {"type": "boolean", "default": False},
            },
        },
    },
    {
        "name": "search_fonts",
        "description": "Search local CRAFT_FONT_STORE fonts (fonts/ and fonts/custom/) and Arabic-priority Google Fonts catalog.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "default": ""},
                "source": {"type": "string", "enum": ["all", "local", "google"], "default": "all"},
            },
        },
    },
    {
        "name": "install_font",
        "description": "Download TTF/OTF weights from Google Fonts into PHOTOCRAFT_ROOT/fonts/custom (or fonts/) and check live availability.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "font_name": {"type": "string"},
                "weights": {"type": "array", "items": {"type": "string"}, "default": ["Regular", "Bold"]},
                "target": {"type": "string", "enum": ["custom", "root"], "default": "custom"},
            },
            "required": ["font_name"],
        },
    },
    {
        "name": "add_styled_text_layer",
        "description": "Create a styled text layer (type.create -> type.setStyle with Arabic RTL auto-detection -> optional stroke & dropShadow) with safe-zone presets.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "text": {"type": "string"},
                "font": {"type": "string", "default": "IBM Plex Sans Arabic"},
                "size": {"type": "number", "default": 64},
                "color": {"type": "string", "default": "#ffffff"},
                "weight": {"type": "integer", "default": 700},
                "align": {"type": "string", "enum": ["left", "center", "right", "justify"], "default": "center"},
                "direction": {"type": "string", "enum": ["auto", "rtl", "ltr"], "default": "auto"},
                "language": {"type": "string", "description": "Language tag (default 'ar' for RTL, 'en' for LTR)."},
                "safe_zone": {"type": "string", "enum": ["none", "ig_3_4", "ig_4_5", "reel_9_16", "yt_16_9"], "default": "none"},
                "x": {"type": "integer"},
                "y": {"type": "integer"},
                "box": {"type": "array", "items": {"type": "integer"}, "minItems": 4, "maxItems": 4},
                "layer_name": {"type": "string"},
                "leading": {"type": ["number", "string"]},
                "tracking": {"type": "number"},
                "faux_bold": {"type": "boolean"},
                "faux_italic": {"type": "boolean"},
                "antialias": {"type": "string", "enum": ["none", "sharp", "crisp", "strong", "smooth"], "default": "smooth"},
                "stroke": {
                    "type": "object",
                    "properties": {
                        "enabled": {"type": "boolean", "default": True},
                        "size": {"type": "number", "default": 2},
                        "position": {"type": "string", "enum": ["inside", "outside", "center"], "default": "outside"},
                        "color": {"type": "string", "default": "#000000"},
                        "opacity": {"type": "number", "default": 100},
                    },
                },
                "drop_shadow": {
                    "type": "object",
                    "properties": {
                        "enabled": {"type": "boolean", "default": True},
                        "color": {"type": "string", "default": "#000000"},
                        "opacity": {"type": "number", "default": 75},
                        "angle": {"type": "number", "default": 120},
                        "distance": {"type": "number", "default": 8},
                        "spread": {"type": "number", "default": 10},
                        "size": {"type": "number", "default": 14},
                    },
                },
            },
            "required": ["text"],
        },
    },
    {
        "name": "photocraft_list_commands",
        "description": "Search all 1,065 live PhotoCraft engine commands (including mobde3.*, masks, filters, styles, type).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "filter": {"type": "string", "default": ""},
                "limit": {"type": "integer", "default": 80},
                "refresh": {"type": "boolean", "default": False},
            },
        },
    },
    {
        "name": "photocraft_call",
        "description": "Invoke any PhotoCraft engine command or photocraft-control-v1 protocol method directly.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "method": {"type": "string"},
                "params": {"type": "object", "default": {}},
            },
            "required": ["method"],
        },
    },
    {
        "name": "open_file",
        "description": "Open an image (PNG/JPG/WebP/TIFF/BMP) or editable project (.psd/.psb/.pcraft) inside PhotoCraft via app.open (restricted to PHOTOCRAFT_ROOT).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "File path inside PHOTOCRAFT_ROOT."},
            },
            "required": ["path"],
        },
    },
    {
        "name": "save_document",
        "description": "Save the active PhotoCraft document as an editable layered file (.psd, .psb, or .pcraft) via app.save (restricted to PHOTOCRAFT_ROOT). Use get_preview for PNG.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "Output .psd/.psb/.pcraft path inside PHOTOCRAFT_ROOT."},
            },
            "required": ["path"],
        },
    },
    {
        "name": "run_action",
        "description": "Load a Photoshop .atn file via base64 actions.load (preferring studio-brain/actions/<file>, restricted to PHOTOCRAFT_ROOT), list available actions, and optionally play one via actions.play.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "atn_file": {"type": "string", "default": "", "description": "Optional .atn filename inside studio-brain/actions/ or relative/absolute path inside PHOTOCRAFT_ROOT."},
                "action_name": {"type": "string", "default": "", "description": "Action name to play. Leave empty (or set list_only=true) to load and list available actions without playing."},
                "set_name": {"type": "string", "default": "", "description": "Optional set name override for actions.load and disambiguation for actions.play."},
                "replace": {"type": "boolean", "default": False, "description": "Whether actions.load replaces existing actions in a set of the same name (defaults to false for safety)."},
                "list_only": {"type": "boolean", "default": False, "description": "When true, return load result and actions.list without calling actions.play."},
            },
        },
    },
    {
        "name": "run_recipe",
        "description": "Execute a saved multi-step recipe from studio-brain/learned_recipes.json with parameter substitution.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_slug": {"type": "string", "description": "Active project scope for private records."},
                "recipe_name": {"type": "string"},
                "params": {"type": "object", "default": {}},
            },
            "required": ["recipe_name"],
        },
    },
    {
        "name": "save_learned_recipe",
        "description": "Atomically save or update a reusable recipe in studio-brain/learned_recipes.json and auto-index it into local vector memory.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_slug": {"type": "string", "description": "Active project scope for private records."},
                "name": {"type": "string"},
                "description": {"type": "string", "default": ""},
                "notes": {"type": "string", "default": ""},
                "defaults": {"type": "object", "default": {}},
                "steps": {"type": "array", "items": {"type": "object"}},
            },
            "required": ["name", "steps"],
        },
    },
    {
        "name": "init_design_project",
        "description": "Create an isolated design project folder under PHOTOCRAFT_ROOT/projects/<slug>/ with 01_Assets_Materials/, 02_Reference/, 03_Brand_Logo/, 04_Exports/, DESIGN.md, PROJECT_MAP.md, PROJECT_MEMORY.md, .graphifyignore, and project_state.yaml.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {"type": "string", "description": "Safe folder slug matching ^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,79}$."},
                "title": {"type": "string"},
                "platform": {"type": "string", "enum": ["ig_3_4", "ig_4_5", "reel_9_16", "yt_16_9"], "default": "ig_3_4"},
                "brand_profile": {"type": "string", "default": "dark_emerald_neon"},
                "design_md_content": {"type": "string", "default": ""},
            },
            "required": ["slug", "title"],
        },
    },
    {
        "name": "sync_project_memory",
        "description": "Update DESIGN.md (optional), PROJECT_MAP.md (files + layers), PROJECT_MEMORY.md (timestamped entry), project_state.yaml, and optionally refresh projects/<slug>/graphify-out/ using local Graphify (zero LLM cost).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "summary": {"type": "string"},
                "design_md_update": {"type": "string", "default": ""},
                "layers_snapshot": {"type": "array", "items": {"type": "object"}, "default": []},
                "run_graphify": {"type": "boolean", "default": True},
            },
            "required": ["slug", "summary"],
        },
    },
    {
        "name": "analyze_reference_image",
        "description": "Analyze a reference image locally (no torch): KMeans on a 150x150 thumbnail extracts a 60/30/10 HEX palette + nearest brand profile, and Tesseract OCR (ara+eng) extracts Arabic/English text lines with bounding-box coordinates.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "image_path": {"type": "string", "description": "Image path inside PHOTOCRAFT_ROOT."},
                "n_colors": {"type": "integer", "default": 5, "minimum": 3, "maximum": 10},
                "run_ocr": {"type": "boolean", "default": True},
                "ocr_langs": {"type": "string", "default": "ara+eng"},
            },
            "required": ["image_path"],
        },
    },
    {
        "name": "memory_search_and_learn",
        "description": "Local multilingual semantic memory backed by studio-brain/vector-memory/memory.sqlite, singleton fastembed ONNX embeddings (Arabic+English, no torch), and numpy cosine similarity.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_slug": {"type": "string", "description": "Active project scope for private records."},
                "action": {
                    "type": "string",
                    "enum": ["search", "learn", "list", "delete", "reindex_recipes", "stats"],
                    "default": "search",
                },
                "query_or_entry": {
                    "description": "Search query string, entry text, ID/key_slug (delete), or structured object {title, content, kind, tags, metadata, key_slug}.",
                },
                "top_k": {"type": "integer", "default": 5, "minimum": 1, "maximum": 30},
                "kind": {"type": "string", "default": "", "description": "Optional filter/type: recipe, brand_profile, style, lesson, note."},
                "title": {"type": "string", "default": ""},
                "tags": {"type": "array", "items": {"type": "string"}, "default": []},
                "metadata": {"type": "object", "default": {}},
                "key_slug": {"type": "string", "default": ""},
            },
            "required": ["action"],
        },
    },
    {
        "name": "studio_preflight",
        "description": "Mandatory step #1 before any design/edit task: returns runtime OS/mode/connectivity/resource limits, top 5 semantic memory hits + lessons summary, project DESIGN.md/PROJECT_MEMORY.md context, and live dynamic lists of MCP tools, recipes, .atn actions, and brand profiles.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task": {"type": "string", "description": "Short summary of the task about to be executed."},
                "project_slug": {"type": "string", "default": "", "description": "Optional active project slug under projects/<slug>/."},
                "include_commands_filter": {"type": "string", "default": "", "description": "Optional engine command substring filter."},
            },
            "required": ["task"],
        },
    },
    {
        "name": "search_free_assets",
        "description": "Search free design assets across keyless Iconify (SVG icons) and Openverse (CC photos/backgrounds), plus optional free-key Pexels and Pixabay configured in PhotoCraftData/.env.local or env.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Search keywords."},
                "category": {"type": "string", "enum": ["all", "icon", "photo", "background"], "default": "all"},
                "source": {"type": "string", "enum": ["all", "iconify", "openverse", "pexels", "pixabay"], "default": "all"},
                "limit": {"type": "integer", "default": 12, "minimum": 1, "maximum": 50},
            },
            "required": ["query"],
        },
    },
    {
        "name": "insert_asset_layer",
        "description": "Safely download an HTTP(S) asset into assets_library/ (sanitized filename, path-traversal safe) or resolve a local file inside PHOTOCRAFT_ROOT, optionally run offline IS-Net cutout, and insert it as a PhotoCraft layer.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "url_or_path": {"type": "string", "description": "Asset HTTP(S) URL or local path inside PHOTOCRAFT_ROOT."},
                "layer_name": {"type": "string", "default": ""},
                "auto_cutout": {"type": "boolean", "default": False},
            },
            "required": ["url_or_path"],
        },
    },
    {
        "name": "remove_masked_object",
        "description": "Remove a masked object. Auto/fast-inpaint uses lightweight OpenCV/PIL; explicit lama-onnx uses the optional local CPU ONNX model (slower, zero PyTorch).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "image_path": {"type": "string", "description": "Source image path inside PHOTOCRAFT_ROOT."},
                "mask_path": {"type": "string", "description": "Binary mask path inside PHOTOCRAFT_ROOT (white = remove)."},
                "output_path": {"type": "string", "default": ""},
                "mode": {"type": "string", "enum": ["auto", "lama-onnx", "fast-inpaint"], "default": "auto"},
            },
            "required": ["image_path", "mask_path"],
        },
    },
    {
        "name": "match_reference_memory",
        "description": "Match a reference image (path inside PHOTOCRAFT_ROOT or base64) against past recipes, references, and brand profiles using the offline-safe hybrid memory visual signature (<20 ms, PIL/numpy only).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "image_path_or_b64": {"type": "string", "description": "Image file path or base64 string (optional data URL prefix)."},
                "top_k": {"type": "integer", "default": 3, "minimum": 1, "maximum": 15},
            },
            "required": ["image_path_or_b64"],
        },
    },
    {
        "name": "build_carousel_deck",
        "description": "Build a multi-slide brand-consistent carousel manifest enforcing safe zones, 60/30/10 palette, 1-2 font pair max, RTL Arabic detection, slide numbering, and fixed grid anchors.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {"type": "string", "description": "Project slug under projects/<slug>/."},
                "slides": {"type": "array", "items": {"type": "object"}, "description": "List of {headline, body, cta} slide specs."},
                "platform": {"type": "string", "enum": ["ig_3_4", "ig_4_5", "reel_9_16", "yt_16_9"], "default": "ig_3_4"},
                "brand_profile": {"type": "string", "default": "dark_emerald_neon"},
            },
            "required": ["slug", "slides"],
        },
    },
    {
        "name": "studio_get_instructions",
        "description": "Return compact studio constitution rules, gotchas, 60/30/10 brand palette HEX codes, fonts, and references (bounded to 4096 bytes).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "brand_profile": {"type": "string", "default": "default_dark", "description": "Brand profile ID."},
                "zone": {"type": "string", "enum": ["ig_3_4", "ig_4_5", "reel_9_16", "yt_16_9"], "default": "ig_4_5"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "detect_overlaps",
        "description": "Detect positive-area overlaps between visible leaf layers including effects (read-only).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "ignore_ids": {
                    "type": "array",
                    "items": {"oneOf": [{"type": "string"}, {"type": "integer"}]},
                    "default": [],
                },
                "min_area": {"type": "integer", "default": 1, "minimum": 1},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "snap_to_safe_area",
        "description": "Plan or apply minimal-displacement snapping of a layer inside a platform safe zone without resizing.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "layer_id": {"oneOf": [{"type": "string"}, {"type": "integer"}]},
                "zone": {"type": "string", "enum": ["ig_3_4", "ig_4_5", "reel_9_16", "yt_16_9"]},
                "apply": {"type": "boolean", "default": False},
                "checkpoint_id": {"type": "string"},
            },
            "required": ["layer_id", "zone"],
            "additionalProperties": False,
        },
    },
    {
        "name": "fit_text_to_box",
        "description": "Find the largest feasible font size for shaped Arabic RTL or LTR text inside a box intersected with a platform safe zone.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "layer_id": {"oneOf": [{"type": "string"}, {"type": "integer"}]},
                "box": {"type": "array", "items": {"type": "integer"}, "minItems": 4, "maxItems": 4},
                "zone": {"type": "string", "enum": ["ig_3_4", "ig_4_5", "reel_9_16", "yt_16_9"]},
                "min_px": {"type": "integer", "default": 8, "minimum": 1},
                "apply": {"type": "boolean", "default": False},
                "checkpoint_id": {"type": "string"},
            },
            "required": ["layer_id", "box", "zone"],
            "additionalProperties": False,
        },
    },
    {
        "name": "save_checkpoint",
        "description": "Create a crash-safe, verified document snapshot and receipt before multi-step edits.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "request_id": {"type": "string"},
                "project_slug": {"type": "string"},
                "name": {"type": "string"},
            },
            "required": ["request_id", "project_slug", "name"],
            "additionalProperties": False,
        },
    },
]

HANDLERS = {
    "get_state": tool_get_state,
    "get_preview": tool_get_preview,
    "search_fonts": tool_search_fonts,
    "install_font": tool_install_font,
    "add_styled_text_layer": tool_add_styled_text_layer,
    "photocraft_list_commands": tool_list_commands,
    "photocraft_call": tool_photocraft_call,
    "open_file": tool_open_file,
    "save_document": tool_save_document,
    "run_action": tool_run_action,
    "run_recipe": tool_run_recipe,
    "save_learned_recipe": tool_save_learned_recipe,
    "init_design_project": tool_init_design_project,
    "sync_project_memory": tool_sync_project_memory,
    "analyze_reference_image": tool_analyze_reference_image,
    "memory_search_and_learn": tool_memory_search_and_learn,
    "studio_preflight": tool_studio_preflight,
    "search_free_assets": tool_search_free_assets,
    "insert_asset_layer": tool_insert_asset_layer,
    "remove_masked_object": tool_remove_masked_object,
    "match_reference_memory": tool_match_reference_memory,
    "build_carousel_deck": tool_build_carousel_deck,
    "studio_get_instructions": tool_studio_get_instructions,
    "detect_overlaps": tool_detect_overlaps,
    "snap_to_safe_area": tool_snap_to_safe_area,
    "fit_text_to_box": tool_fit_text_to_box,
    "save_checkpoint": tool_save_checkpoint,
}


# --------------------------------------------------------------------------- standardized domain failure normalization

_KNOWN_ERROR_CODES: frozenset[str] = frozenset({
    "INVALID_INPUT",
    "DENIED",
    "PREFLIGHT_REQUIRED",
    "LOCAL_MATCH",
    "CONFLICT",
    "NO_RESULT",
    "RATE_LIMIT",
    "UNAVAILABLE",
    "TIMEOUT",
    "INTERNAL",
    "NO_DOCUMENT",
    "LAYER_NOT_FOUND",
    "NO_FIT",
    "FONT_MISSING",
    "UNSUPPORTED",
    "CHECKPOINT_REQUIRED",
    "RESTORE_FAILED",
})

_SENSITIVE_PATH_RE = re.compile(r"(?:[A-Za-z]:\\[^\s'\"]+|/(?:home|Users|tmp|var|etc|root)/[^\s'\"]+)")


def _sanitize_error_message(raw: Any) -> str:
    txt = str(raw or "Tool execution failed")
    txt = txt.splitlines()[0] if txt else "Tool execution failed"
    txt = _SENSITIVE_PATH_RE.sub("[path]", txt)
    txt = re.sub(r"[\x00-\x1f\x7f]", " ", txt).strip()
    return txt[:240] or "Tool execution failed"


def _infer_error_code_and_hint(exc_or_msg: Any, tool_name: str) -> tuple[str, str | None]:
    msg = str(exc_or_msg or "")
    low = msg.lower()
    if isinstance(exc_or_msg, NotImplementedError):
        return "UNSUPPORTED", None
    if isinstance(exc_or_msg, FileNotFoundError):
        return "INVALID_INPUT", "open_file" if tool_name == "open_file" else None
    if isinstance(exc_or_msg, ValueError):
        return "INVALID_INPUT", None
    if isinstance(exc_or_msg, TimeoutError):
        return "TIMEOUT", "get_state"
    if isinstance(exc_or_msg, PermissionError):
        return "DENIED", None
    if "no document" in low or "open a document" in low:
        return "NO_DOCUMENT", "open_file"
    if "layer not found" in low:
        return "LAYER_NOT_FOUND", "get_state"
    if "checkpoint" in low:
        return "CHECKPOINT_REQUIRED", "save_checkpoint"
    if "font" in low and ("missing" in low or "not found" in low):
        return "FONT_MISSING", "search_fonts"
    if "unsupported" in low:
        return "UNSUPPORTED", None
    if "conflict" in low:
        return "CONFLICT", None
    if "control token" in low or "unreachable" in low or "connection refused" in low:
        return "UNAVAILABLE", "studio_preflight"
    return "INTERNAL", "studio_preflight" if tool_name != "studio_preflight" else None


def _normalize_failure_payload(
    *,
    raw_result: dict[str, Any] | None = None,
    exc: Exception | None = None,
    tool_name: str = "",
) -> dict[str, Any]:
    if raw_result is not None:
        raw_code = str(raw_result.get("code") or "").strip().upper()
        raw_msg = raw_result.get("message") or raw_result.get("error") or "Operation failed"
        if raw_code in _KNOWN_ERROR_CODES:
            code = raw_code
            default_hint = None
        else:
            code, default_hint = _infer_error_code_and_hint(raw_msg, tool_name)
        msg = _sanitize_error_message(raw_msg)
        hint = raw_result.get("suggested_next_tool", default_hint)
        if not isinstance(hint, str) or hint not in HANDLERS:
            hint = None
        out = {}
        out["ok"] = False
        out["code"] = code
        out["message"] = msg
        out["suggested_next_tool"] = hint
        out["error"] = msg
        return out

    code, hint = _infer_error_code_and_hint(exc, tool_name)
    msg = _sanitize_error_message(exc)
    if hint not in HANDLERS:
        hint = None
    return {
        "ok": False,
        "code": code,
        "message": msg,
        "suggested_next_tool": hint,
        "error": msg,
    }


# --------------------------------------------------------------------------- stdio MCP loop

def send_json(obj: dict[str, Any]) -> None:
    line = json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n"
    sys.stdout.buffer.write(line.encode("utf-8"))
    sys.stdout.buffer.flush()


def handle_message(msg: dict[str, Any]) -> None:
    mid = msg.get("id")
    method = msg.get("method", "")
    params = msg.get("params") or {}

    # Notifications have no id and require no reply.
    if mid is None:
        return

    if method == "initialize":
        req_ver = params.get("protocolVersion") or DEFAULT_PROTOCOL_VERSION
        proto = req_ver if req_ver in SUPPORTED_PROTOCOLS else DEFAULT_PROTOCOL_VERSION
        send_json({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "protocolVersion": proto,
                "capabilities": {"tools": {}},
                "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
            },
        })
        return

    if method == "ping":
        send_json({"jsonrpc": "2.0", "id": mid, "result": {}})
        return

    if method == "tools/list":
        send_json({"jsonrpc": "2.0", "id": mid, "result": {"tools": TOOLS}})
        return

    if method == "tools/call":
        tname = str(params.get("name") or "")
        targs = params.get("arguments") or {}
        handler = HANDLERS.get(tname)
        if handler is None:
            send_json({
                "jsonrpc": "2.0",
                "id": mid,
                "error": {"code": -32601, "message": f"Unknown tool: {tname}"},
            })
            return
        try:
            res = handler(targs)
            if isinstance(res, dict) and res.get("ok") is False:
                norm = _normalize_failure_payload(raw_result=res, tool_name=tname)
                send_json({
                    "jsonrpc": "2.0",
                    "id": mid,
                    "result": {
                        "content": [{"type": "text", "text": json.dumps(norm, ensure_ascii=False)}],
                        "isError": True,
                    },
                })
                return
            send_json({
                "jsonrpc": "2.0",
                "id": mid,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False, indent=2)}],
                    "isError": False,
                },
            })
        except Exception as exc:
            norm = _normalize_failure_payload(exc=exc, tool_name=tname)
            send_json({
                "jsonrpc": "2.0",
                "id": mid,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(norm, ensure_ascii=False)}],
                    "isError": True,
                },
            })
        return

    send_json({
        "jsonrpc": "2.0",
        "id": mid,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    })


def main() -> int:
    log(f"started root={ROOT} control={CONTROL_HOST}:{CONTROL_PORT} fonts={FONTS_DIR}")
    for raw in sys.stdin.buffer:
        line = raw.strip()
        if not line:
            continue
        try:
            msg = json.loads(line.decode("utf-8"))
        except Exception as exc:
            send_json({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": f"Parse error: {exc}"}})
            continue
        handle_message(msg)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

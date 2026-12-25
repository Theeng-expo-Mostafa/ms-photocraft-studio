"""Custom multi-provider AI helper for the Mobde3 panel in PhotoCraft-Mobde3.

Derived from mobde3/mobde3_photo_helper.py (kept unmodified for instant rollback via
`launch-photocraft-mcp.bat --vanilla`). Preserves the exact stdin single-line JSON ->
stdout ASCII JSON-lines protocol (`progress` / `result`) and error codes:
no_key, bad_key, no_credit, offline, busy, nsfw, refused, failed, input.

Secrets are never stored in mobde3_providers.json; they are resolved strictly from OS
environment variables or `PhotoCraftData/.env.local` (or `$MOBDE3_SETTINGS/.env.local`).
"""

from __future__ import annotations

import base64
import concurrent.futures
import hashlib
import io
import json
import math
import os
import re
import secrets
import shutil
import socket
import struct
import sys
import time
import urllib.parse
import uuid
import webbrowser
from pathlib import Path
from typing import Any

UA = "PhotoCraft-Mobde3-Custom/1.1 (+https://github.com/storytold/photocraft)"
TIMEOUT = 40
MAX_IMAGE = 80 * 1024 * 1024
FALLBACK_MATTE_MODEL = "isnet-general-use/isnet-general-use.onnx"
LOCAL_ASSET_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".svg"}

_HERE = Path(__file__).resolve().parent
_ROOT = _HERE.parent
_DEFAULT_CONFIG_PATH = _HERE / "mobde3_providers.json"
_CONFIG_CACHE: dict[str, Any] | None = None
_ENV_CACHE: dict[str, str] | None = None

_PROTOCOL = sys.stdout.buffer
sys.stdout = sys.stderr  # library chatter must never reach the protocol stream


# --------------------------------------------------------------------------- protocol helpers

def emit(value: dict) -> None:
    line = json.dumps(value, ensure_ascii=True, separators=(",", ":")) + "\n"
    _PROTOCOL.write(line.encode("ascii"))
    _PROTOCOL.flush()


def progress(fraction: float, message: str = "") -> None:
    emit({"event": "progress", "progress": max(0.0, min(1.0, float(fraction))), "message": message})


class Failure(Exception):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}" if detail else code)


def session():
    import requests

    s = requests.Session()
    s.headers.update({"User-Agent": UA})
    return s


# --------------------------------------------------------------------------- config & secrets

def _default_config() -> dict[str, Any]:
    return {
        "schema_version": 1,
        "env_file": "PhotoCraftData\\.env.local",
        "routing": {
            "hf.generate": {"default_provider": "higgsfield", "allowed_providers": ["higgsfield", "n8n", "gemini", "comfyui"]},
            "hf.edit": {"default_provider": "higgsfield", "allowed_providers": ["higgsfield", "n8n", "gemini", "comfyui"]},
            "images.search": {
                "default_providers": ["local_assets", "openverse", "pexels", "unsplash"],
                "icon_providers": ["local_assets", "iconify"],
            },
            "matte": {"default_model": FALLBACK_MATTE_MODEL, "fallback_model": FALLBACK_MATTE_MODEL},
        },
        "providers": {
            "higgsfield": {"kind": "mcp_oauth"},
            "n8n": {"webhook_url": "", "webhook_url_env": "MOBDE3_N8N_WEBHOOK_URL", "auth_header_env": "MOBDE3_N8N_AUTH_HEADER", "timeout_seconds": 180},
            "gemini": {
                "base_url": "https://generativelanguage.googleapis.com/v1beta",
                "api_key_envs": ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
                "default_model": "gemini-2.0-flash-exp-image-generation",
                "model_env": "MOBDE3_GEMINI_IMAGE_MODEL",
                "timeout_seconds": 120,
            },
            "comfyui": {
                "base_url": "http://127.0.0.1:8188",
                "base_url_env": "MOBDE3_COMFYUI_URL",
                "workflow_file": "",
                "workflow_env": "MOBDE3_COMFYUI_WORKFLOW",
                "default_checkpoint": "v1-5-pruned-emaonly.safetensors",
                "timeout_seconds": 300,
            },
            "pexels": {"api_key_env": "PEXELS_API_KEY", "endpoint": "https://api.pexels.com/v1/search"},
            "unsplash": {"api_key_env": "UNSPLASH_ACCESS_KEY", "endpoint": "https://api.unsplash.com/search/photos"},
            "local_assets": {"path": str(_ROOT / "assets_library"), "path_env": "MOBDE3_ASSETS_LIBRARY", "extensions": sorted(LOCAL_ASSET_EXTS)},
        },
    }


def load_config() -> dict[str, Any]:
    global _CONFIG_CACHE
    if _CONFIG_CACHE is not None:
        return _CONFIG_CACHE
    cfg_path = Path(os.environ.get("MOBDE3_PROVIDERS_CONFIG") or _DEFAULT_CONFIG_PATH)
    cfg = _default_config()
    if cfg_path.is_file():
        try:
            loaded = json.loads(cfg_path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                cfg.update({k: v for k, v in loaded.items() if k not in ("routing", "providers")})
                if isinstance(loaded.get("routing"), dict):
                    cfg["routing"] = {**cfg["routing"], **loaded["routing"]}
                if isinstance(loaded.get("providers"), dict):
                    merged = dict(cfg["providers"])
                    for k, v in loaded["providers"].items():
                        if isinstance(v, dict) and isinstance(merged.get(k), dict):
                            merged[k] = {**merged[k], **v}
                        else:
                            merged[k] = v
                    cfg["providers"] = merged
        except (OSError, ValueError) as e:
            sys.stderr.write(f"custom helper: failed to parse {cfg_path}: {e}\n")
    _CONFIG_CACHE = cfg
    return cfg


def _parse_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    try:
        for raw_line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[7:].strip()
            if "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip()
            if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
                val = val[1:-1]
            if key:
                values[key] = val
    except OSError:
        return {}
    return values


def _load_env_local() -> dict[str, str]:
    global _ENV_CACHE
    if _ENV_CACHE is not None:
        return _ENV_CACHE
    merged: dict[str, str] = {}
    cfg = load_config()
    candidates: list[Path] = []
    env_override = os.environ.get("MOBDE3_ENV_FILE")
    if env_override:
        candidates.append(Path(env_override))
    cfg_env = str(cfg.get("env_file") or "").strip()
    if cfg_env:
        p = Path(cfg_env)
        candidates.append(p if p.is_absolute() else (_ROOT / p))
    settings_dir = os.environ.get("MOBDE3_SETTINGS") or ""
    if settings_dir:
        candidates.append(Path(settings_dir) / ".env.local")
    for cand in candidates:
        for k, v in _parse_env_file(cand).items():
            merged.setdefault(k, v)
    _ENV_CACHE = merged
    return merged


def get_secret(env_name: str) -> str:
    """Resolve a secret from OS env first, then .env.local. Never prints values."""
    if not env_name:
        return ""
    val = (os.environ.get(env_name) or "").strip()
    if val:
        return val
    return (_load_env_local().get(env_name) or "").strip()


def get_first_secret(names: list[str] | tuple[str, ...]) -> str:
    for name in names:
        val = get_secret(name)
        if val:
            return val
    return ""


# --------------------------------------------------------------------------- file & image helpers

def safe_name(text: str, limit: int = 60) -> str:
    text = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', " ", str(text or "")).strip().strip(".")
    text = re.sub(r"\s+", " ", text)
    return text[:limit].strip() or "image"


def unique_path(folder: Path, stem: str, ext: str) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{stem}{ext}"
    n = 2
    while path.exists():
        path = folder / f"{stem} ({n}){ext}"
        n += 1
    return path


def read_raw(path: str):
    """A raw RGBA exchange file as a PIL image."""
    from PIL import Image

    data = Path(path).read_bytes()
    if len(data) < 12 or data[:4] != b"M3RG":
        raise Failure("input", "not a Mobde3 exchange file")
    w, h = struct.unpack("<II", data[4:12])
    if w <= 0 or h <= 0 or w * h > 64 * 1024 * 1024 or len(data) < 12 + w * h * 4:
        raise Failure("input", "bad image size")
    return Image.frombuffer("RGBA", (w, h), data[12 : 12 + w * h * 4], "raw", "RGBA", 0, 1).copy()


def fetch(s, url: str, limit: int = MAX_IMAGE) -> bytes:
    import requests

    try:
        with s.get(url, timeout=TIMEOUT, stream=True, allow_redirects=True) as r:
            if r.status_code >= 400:
                raise Failure("failed", f"download HTTP {r.status_code}")
            out = bytearray()
            for chunk in r.iter_content(256 * 1024):
                out.extend(chunk)
                if len(out) > limit:
                    raise Failure("input", "the file is too large")
            return bytes(out)
    except requests.exceptions.ConnectionError as e:
        raise Failure("offline", str(e)[:200]) from e
    except requests.exceptions.Timeout as e:
        raise Failure("offline", "timeout") from e


def flatten(img, colour=(255, 255, 255)):
    from PIL import Image

    base = Image.new("RGB", img.size, colour)
    base.paste(img, mask=img.getchannel("A"))
    return base


def shrink(img, longest: int):
    from PIL import Image

    if max(img.size) <= longest:
        return img
    scale = longest / max(img.size)
    return img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.LANCZOS)


def img_to_png_bytes(img) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def save_result(req: dict, data: bytes, size: tuple | None, stem: str, provider: str | None = None) -> dict:
    from PIL import Image

    img = Image.open(io.BytesIO(data)).convert("RGBA")
    if size:
        img = img.resize(size, Image.LANCZOS)
    path = unique_path(Path(req["work"]), stem + "-" + uuid.uuid4().hex[:8], ".png")
    img.save(path, "PNG")
    saved = unique_path(Path(req["out"]) / "AI", safe_name(stem), ".png")
    img.save(saved, "PNG")
    out = {"path": str(path), "saved": str(saved), "width": img.width, "height": img.height}
    if provider:
        out["provider"] = provider
    return out


# --------------------------------------------------------------------------- local ONNX models

def _model_roots() -> list[Path]:
    roots: list[Path] = []
    for key in ("PHOTOCRAFT_MOBDE3_MODELS", "MOBDE3_MODELS"):
        val = (os.environ.get(key) or "").strip()
        if val:
            roots.append(Path(val))
    roots.append(_ROOT / "mobde3" / "models")
    # Deduplicate preserving order
    unique: list[Path] = []
    seen: set[str] = set()
    for r in roots:
        norm = str(r.resolve()) if r.exists() else str(r)
        if norm not in seen:
            seen.add(norm)
            unique.append(r)
    return unique


def _resolve_model_candidate(candidate: str) -> Path | None:
    cand = (candidate or "").strip()
    if not cand:
        return None
    cp = Path(cand)
    if cp.is_absolute() and cp.is_file():
        return cp
    # Keep relative names safe inside model roots.
    rel_candidates = [Path(cand)]
    if not cand.lower().endswith(".onnx"):
        rel_candidates.append(Path(f"{cand}.onnx"))
        rel_candidates.append(Path(cand) / f"{Path(cand).name}.onnx")
    for root in _model_roots():
        for rel in rel_candidates:
            try:
                resolved = (root / rel).resolve()
                resolved.relative_to(root.resolve())
            except (OSError, ValueError):
                continue
            if resolved.is_file():
                return resolved
    return None


def model_path(name: str) -> Path:
    found = _resolve_model_candidate(name)
    if found is None:
        raise Failure("input", "the background model is not installed")
    return found


def ort_session(model: Path, gpu: bool):
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.log_severity_level = 3
    available = ort.get_available_providers()
    tries = []
    if gpu:
        for p in ("CUDAExecutionProvider", "DmlExecutionProvider"):
            if p in available:
                tries.append([p, "CPUExecutionProvider"])
    tries.append(["CPUExecutionProvider"])
    error = None
    for providers in tries:
        try:
            if providers[0] == "DmlExecutionProvider":
                options.enable_mem_pattern = False
                options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
            return ort.InferenceSession(str(model), sess_options=options, providers=providers)
        except Exception as e:  # noqa: BLE001 - fall back to the next provider
            error = e
    raise Failure("failed", f"could not load the model: {error}")


def _input_spatial_size(sess) -> tuple[int, int]:
    """Return (height, width) from the ONNX input shape when concrete integers exist."""
    try:
        shape = sess.get_inputs()[0].shape
        if len(shape) >= 4:
            h, w = shape[2], shape[3]
            if isinstance(h, int) and isinstance(w, int) and h > 0 and w > 0:
                return (h, w)
    except Exception:  # noqa: BLE001
        pass
    return (1024, 1024)


def _select_matte_session(req: dict) -> tuple[Any, str, bool]:
    cfg = load_config()
    matte_cfg = (cfg.get("routing") or {}).get("matte") or {}
    requested = (
        str(req.get("model") or "").strip()
        or get_secret("MOBDE3_BG_MODEL")
        or str(matte_cfg.get("default_model") or FALLBACK_MATTE_MODEL).strip()
    )
    fallback_name = str(matte_cfg.get("fallback_model") or FALLBACK_MATTE_MODEL).strip()
    gpu = bool(req.get("gpu", True))
    fell_back = False

    chosen = _resolve_model_candidate(requested)
    if chosen is not None:
        try:
            return ort_session(chosen, gpu), str(chosen.name), False
        except Failure as exc:
            sys.stderr.write(f"custom helper: model '{requested}' failed ({exc}); falling back to {fallback_name}\n")
            fell_back = True
    elif requested and requested != fallback_name:
        sys.stderr.write(f"custom helper: model '{requested}' not found; falling back to {fallback_name}\n")
        fell_back = True

    fb_path = model_path(fallback_name)
    return ort_session(fb_path, gpu), str(fb_path.name), fell_back


def matte(img, gpu: bool, req: dict | None = None):
    """ONNX matte of `img` (PIL RGBA) at its own size, as an L image."""
    import numpy as np
    from PIL import Image

    progress(0.1, "Loading the model")
    eff_req = dict(req or {})
    eff_req["gpu"] = gpu
    sess, model_name, fell_back = _select_matte_session(eff_req)
    in_h, in_w = _input_spatial_size(sess)
    rgb = Image.new("RGB", img.size, (255, 255, 255))
    rgb.paste(img, mask=img.getchannel("A"))
    progress(0.35, "Finding the subject")
    small = rgb.resize((in_w, in_h), Image.LANCZOS)
    arr = np.asarray(small).astype(np.float32)
    arr = arr / max(float(arr.max()), 1e-6)
    arr = arr - 0.5
    tensor = np.expand_dims(arr.transpose((2, 0, 1)), 0).astype(np.float32)
    pred = sess.run(None, {sess.get_inputs()[0].name: tensor})[0]
    if pred.ndim == 4:
        pred = pred[:, 0, :, :]
    lo, hi = float(pred.min()), float(pred.max())
    pred = (pred - lo) / max(hi - lo, 1e-6)
    mask = Image.fromarray((np.squeeze(pred) * 255).astype("uint8"), mode="L").resize(img.size, Image.LANCZOS)
    alpha = np.asarray(img.getchannel("A"))
    return Image.fromarray(np.minimum(np.asarray(mask), alpha)), model_name, fell_back


def background_remove(req: dict) -> dict:
    img = read_raw(req["input"])
    mask, model_name, fell_back = matte(img, bool(req.get("gpu", True)), req)
    progress(0.85, "Writing the layer")
    out = img.copy()
    out.putalpha(mask)
    folder = Path(req["work"])
    path = unique_path(folder, "cutout-" + uuid.uuid4().hex[:8], ".png")
    out.save(path, "PNG")
    saved = None
    if req.get("save", True):
        saved = unique_path(Path(req["out"]) / "Background Removed", safe_name(req.get("name") or "cutout"), ".png")
        out.save(saved, "PNG")
    return {
        "path": str(path),
        "saved": str(saved) if saved else None,
        "width": out.width,
        "height": out.height,
        "model_used": model_name,
        "fallback_used": fell_back,
    }


def subject_mask(req: dict) -> dict:
    img = read_raw(req["input"])
    mask, model_name, fell_back = matte(img, bool(req.get("gpu", True)), req)
    path = unique_path(Path(req["work"]), "subject-" + uuid.uuid4().hex[:8], ".png")
    mask.save(path, "PNG")
    return {"path": str(path), "model_used": model_name, "fallback_used": fell_back}


# --------------------------------------------------------------------------- image search & local library

AR_WORDS = {
    "قطة": "cat", "قط": "cat", "كلب": "dog", "حصان": "horse", "طائر": "bird", "عصفور": "bird", "سمكة": "fish",
    "شجرة": "tree", "زهرة": "flower", "ورد": "roses", "وردة": "rose", "جبل": "mountain", "جبال": "mountains",
    "بحر": "sea", "شاطئ": "beach", "صحراء": "desert", "سماء": "sky", "غيوم": "clouds", "شمس": "sun", "قمر": "moon",
    "نجوم": "stars", "مدينة": "city", "مسجد": "mosque", "كعبة": "kaaba", "سيارة": "car", "طائرة": "airplane",
    "قهوة": "coffee", "طعام": "food", "أكل": "food", "اكل": "food", "فاكهة": "fruit", "تفاح": "apple", "كتاب": "book",
    "مكتب": "office", "حاسوب": "computer", "كمبيوتر": "computer", "هاتف": "phone", "موبايل": "phone", "طفل": "child",
    "أطفال": "children", "امرأة": "woman", "رجل": "man", "عائلة": "family", "مدرسة": "school", "طبيعة": "nature",
    "غابة": "forest", "نهر": "river", "ثلج": "snow", "مطر": "rain", "ليل": "night", "نار": "fire", "ماء": "water",
    "قلب": "heart", "نجمة": "star", "سهم": "arrow", "بيت": "home", "منزل": "house", "موسيقى": "music", "كاميرا": "camera",
    "رياضة": "sport", "كرة": "ball", "قلم": "pen", "ساعة": "clock", "فلوس": "money", "مال": "money", "علم": "flag",
    "خريطة": "map", "عالم": "world", "ذكاء اصطناعي": "artificial intelligence", "روبوت": "robot", "فضاء": "space",
    "خلفية": "background", "نمط": "pattern", "أيقونة": "icon", "ايقونة": "icon", "مستخدم": "user", "بحث": "search",
    "إعدادات": "settings", "اعدادات": "settings", "بريد": "mail", "رسالة": "message", "تحميل": "download", "قفل": "lock",
    "صح": "check", "تشغيل": "play", "فيديو": "video", "صوت": "sound", "تقويم": "calendar", "موقع": "location",
}

LICENCE_NAMES = {
    "cc0": "CC0 1.0", "pdm": "Public Domain Mark", "by": "CC BY", "by-sa": "CC BY-SA", "by-nd": "CC BY-ND",
    "by-nc": "CC BY-NC", "by-nc-sa": "CC BY-NC-SA", "by-nc-nd": "CC BY-NC-ND",
}


def translate(query: str) -> str:
    q = query.strip()
    if not re.search(r"[\u0600-\u06ff]", q):
        return q
    for ar, en in sorted(AR_WORDS.items(), key=lambda kv: -len(kv[0])):
        q = q.replace(ar, f" {en} ")
    q = re.sub(r"[\u0600-\u06ff]+", " ", q)
    return re.sub(r"\s+", " ", q).strip()


def _assets_root() -> Path:
    cfg = load_config()
    lcfg = (cfg.get("providers") or {}).get("local_assets") or {}
    env_key = str(lcfg.get("path_env") or "MOBDE3_ASSETS_LIBRARY")
    raw = (os.environ.get(env_key) or str(lcfg.get("path") or "assets_library")).strip()
    p = Path(raw)
    return (p if p.is_absolute() else (_ROOT / p)).resolve()


def _file_url_to_path(url: str) -> Path:
    if url.lower().startswith("file://"):
        parsed = urllib.parse.urlparse(url)
        raw = urllib.request.url2pathname(parsed.path) if hasattr(urllib, "request") else urllib.parse.unquote(parsed.path)
        if parsed.netloc and parsed.netloc.lower() != "localhost":
            raw = f"//{parsed.netloc}{raw}"
        # Handle Windows drive path /E:/...
        if re.match(r"^/[a-zA-Z]:/", raw):
            raw = raw[1:]
        return Path(raw).resolve()
    return Path(url).resolve()


def cache_thumb(s, url: str, folder: Path, ext: str) -> str | None:
    f = folder / (hashlib.sha1(url.encode("utf-8")).hexdigest() + ext)
    if f.is_file():
        return str(f)
    try:
        if url.lower().startswith("file://"):
            src = _file_url_to_path(url)
            src.relative_to(_assets_root())
            if ext == ".svg" or src.suffix.lower() == ".svg":
                shutil.copyfile(src, f)
            else:
                from PIL import Image

                with Image.open(src) as img:
                    img = img.convert("RGB")
                    img.thumbnail((256, 256))
                    img.save(f, "JPEG", quality=85)
            return str(f)
        data = fetch(s, url, 6 * 1024 * 1024)
        if ext == ".jpg":
            from PIL import Image

            img = Image.open(io.BytesIO(data)).convert("RGB")
            img.thumbnail((256, 256))
            img.save(f, "JPEG", quality=85)
        else:
            f.write_bytes(data)
        return str(f)
    except Exception:  # noqa: BLE001 - a missing preview is not an error
        return None


def local_assets_search(raw_query: str, english_query: str, kind: str) -> list[dict]:
    root = _assets_root()
    if not root.is_dir():
        return []
    tokens = [t.lower() for t in re.split(r"[\s,_\-]+", f"{raw_query} {english_query}") if t.strip()]
    want_icons = kind == "icon"
    out: list[dict] = []
    for p in sorted(root.rglob("*")):
        if not p.is_file():
            continue
        ext = p.suffix.lower()
        if ext not in LOCAL_ASSET_EXTS:
            continue
        if want_icons and ext != ".svg":
            continue
        if not want_icons and ext == ".svg":
            continue
        rel = p.relative_to(root).as_posix()
        hay = rel.lower()
        if tokens and not any(tok in hay for tok in tokens):
            continue
        file_uri = p.resolve().as_uri()
        out.append({
            "kind": "icon" if ext == ".svg" else "photo",
            "title": p.stem[:200],
            "creator": "Local Library",
            "licence": "Local Asset",
            "licenceUrl": "",
            "source": file_uri,
            "provider": "local_assets",
            "url": file_uri,
            "thumbUrl": file_uri,
            "text": f"Local asset: {rel}",
        })
        if len(out) >= 40:
            break
    return out


def openverse(s, query: str, page: int, commercial: bool) -> list:
    import requests

    params = {"q": query, "page_size": "20", "page": str(page), "mature": "false"}
    if commercial:
        params["license_type"] = "commercial"
    try:
        r = s.get("https://api.openverse.org/v1/images/", params=params, timeout=TIMEOUT)
    except requests.exceptions.RequestException as e:
        raise Failure("offline", str(e)[:200]) from e
    if r.status_code >= 400:
        raise Failure("failed", f"search HTTP {r.status_code}")
    out = []
    for item in r.json().get("results", []):
        lic = str(item.get("license") or "").lower()
        version = str(item.get("license_version") or "")
        name = LICENCE_NAMES.get(lic, lic.upper())
        if lic not in ("cc0", "pdm") and version:
            name = f"{name} {version}"
        out.append({
            "kind": "photo",
            "title": str(item.get("title") or "")[:200],
            "creator": str(item.get("creator") or "")[:200],
            "licence": name,
            "licenceUrl": str(item.get("license_url") or ""),
            "source": str(item.get("foreign_landing_url") or ""),
            "provider": str(item.get("source") or item.get("provider") or "openverse"),
            "url": str(item.get("url") or ""),
            "thumbUrl": str(item.get("thumbnail") or item.get("url") or ""),
            "text": str(item.get("attribution") or ""),
        })
    return [i for i in out if i["url"].startswith("http")]


def iconify(s, query: str, page: int) -> list:
    import requests

    try:
        r = s.get("https://api.iconify.design/search", params={"query": query, "limit": "96"}, timeout=TIMEOUT)
    except requests.exceptions.RequestException as e:
        raise Failure("offline", str(e)[:200]) from e
    if r.status_code >= 400:
        raise Failure("failed", f"search HTTP {r.status_code}")
    data = r.json()
    names = [n for n in data.get("icons", []) if ":" in n and not n.startswith(("line-md:", "svg-spinners:"))]
    names = names[(page - 1) * 24 : page * 24]
    sets = data.get("collections") or {}
    out = []
    for full in names:
        prefix, name = full.split(":", 1)
        info = sets.get(prefix) or {}
        lic = info.get("license") or {}
        author = info.get("author") or {}
        licence = str(lic.get("title") or lic.get("spdx") or "")
        title = name.replace("-", " ")
        text = f"\"{title}\" from {info.get('name') or prefix} by {author.get('name') or 'unknown'}, licensed under {licence}"
        out.append({
            "kind": "icon",
            "title": title,
            "creator": str(author.get("name") or ""),
            "licence": licence,
            "licenceUrl": str(lic.get("url") or ""),
            "source": str(author.get("url") or f"https://icon-sets.iconify.design/{prefix}/{name}/"),
            "provider": f"Iconify / {info.get('name') or prefix}",
            "url": f"https://api.iconify.design/{prefix}/{name}.svg",
            "thumbUrl": f"https://api.iconify.design/{prefix}/{name}.svg?height=96",
            "text": text,
        })
    return out


def pexels_search(s, query: str, page: int, explicit: bool = False) -> list:
    import requests

    cfg = ((load_config().get("providers") or {}).get("pexels") or {})
    key = get_secret(str(cfg.get("api_key_env") or "PEXELS_API_KEY"))
    if not key:
        if explicit:
            raise Failure("no_key", "PEXELS_API_KEY is not set")
        return []
    endpoint = str(cfg.get("endpoint") or "https://api.pexels.com/v1/search")
    try:
        r = s.get(endpoint, headers={"Authorization": key}, params={"query": query, "per_page": 20, "page": page}, timeout=TIMEOUT)
    except requests.exceptions.RequestException as e:
        raise Failure("offline", str(e)[:200]) from e
    if r.status_code in (401, 403):
        raise Failure("bad_key", f"pexels HTTP {r.status_code}")
    if r.status_code == 429:
        raise Failure("busy", "pexels rate limited")
    if r.status_code >= 400:
        raise Failure("failed", f"pexels HTTP {r.status_code}")
    out = []
    for item in r.json().get("photos", []):
        src = item.get("src") or {}
        url = str(src.get("large2x") or src.get("large") or src.get("original") or "")
        thumb = str(src.get("medium") or src.get("small") or url)
        photographer = str(item.get("photographer") or "")
        if not url.startswith("http"):
            continue
        out.append({
            "kind": "photo",
            "title": str(item.get("alt") or f"Pexels {item.get('id')}")[:200],
            "creator": photographer[:200],
            "licence": "Pexels License",
            "licenceUrl": "https://www.pexels.com/license/",
            "source": str(item.get("url") or ""),
            "provider": "pexels",
            "url": url,
            "thumbUrl": thumb,
            "text": f"Photo by {photographer} on Pexels",
        })
    return out


def unsplash_search(s, query: str, page: int, explicit: bool = False) -> list:
    import requests

    cfg = ((load_config().get("providers") or {}).get("unsplash") or {})
    key = get_secret(str(cfg.get("api_key_env") or "UNSPLASH_ACCESS_KEY"))
    if not key:
        if explicit:
            raise Failure("no_key", "UNSPLASH_ACCESS_KEY is not set")
        return []
    endpoint = str(cfg.get("endpoint") or "https://api.unsplash.com/search/photos")
    try:
        r = s.get(
            endpoint,
            headers={"Authorization": f"Client-ID {key}", "Accept-Version": "v1"},
            params={"query": query, "per_page": 20, "page": page},
            timeout=TIMEOUT,
        )
    except requests.exceptions.RequestException as e:
        raise Failure("offline", str(e)[:200]) from e
    if r.status_code in (401, 403):
        raise Failure("bad_key", f"unsplash HTTP {r.status_code}")
    if r.status_code == 429:
        raise Failure("busy", "unsplash rate limited")
    if r.status_code >= 400:
        raise Failure("failed", f"unsplash HTTP {r.status_code}")
    out = []
    for item in r.json().get("results", []):
        urls = item.get("urls") or {}
        user = item.get("user") or {}
        links = item.get("links") or {}
        url = str(urls.get("regular") or urls.get("full") or "")
        thumb = str(urls.get("small") or urls.get("thumb") or url)
        name = str(user.get("name") or user.get("username") or "")
        if not url.startswith("http"):
            continue
        out.append({
            "kind": "photo",
            "title": str(item.get("alt_description") or item.get("description") or f"Unsplash {item.get('id')}")[:200],
            "creator": name[:200],
            "licence": "Unsplash License",
            "licenceUrl": "https://unsplash.com/license",
            "source": str(links.get("html") or ""),
            "provider": "unsplash",
            "url": url,
            "thumbUrl": thumb,
            "text": f"Photo by {name} on Unsplash",
        })
    return out


def images_search(req: dict) -> dict:
    query = str(req.get("query") or "").strip()
    if not query:
        raise Failure("input", "write what to search for")
    kind = str(req.get("kind") or "photo")
    page = max(1, min(12, int(req.get("page") or 1)))
    english = translate(query) or query
    provider_req = str(req.get("provider") or "all").strip().lower()
    explicit_single = provider_req not in ("", "all")

    s = session()
    progress(0.1, "Searching")
    items: list[dict] = []
    errors: list[Failure] = []
    providers_used: list[str] = []

    if kind == "icon":
        sources = [provider_req] if explicit_single else ["local_assets", "iconify"]
    elif explicit_single:
        sources = [provider_req]
    else:
        cfg_sources = ((load_config().get("routing") or {}).get("images.search") or {}).get("default_providers")
        sources = [str(x).lower() for x in (cfg_sources or ["local_assets", "openverse", "pexels", "unsplash"])]

    for src in sources:
        try:
            if src == "local_assets":
                res = local_assets_search(query, english, kind) if page == 1 else []
            elif src == "iconify":
                res = iconify(s, english, page)
            elif src == "openverse":
                res = openverse(s, english, page, bool(req.get("commercial", True)))
            elif src == "pexels":
                res = pexels_search(s, english, page, explicit=explicit_single)
            elif src == "unsplash":
                res = unsplash_search(s, english, page, explicit=explicit_single)
            else:
                if explicit_single:
                    raise Failure("input", f"unknown search provider '{src}'")
                continue
            if res:
                providers_used.append(src)
                items.extend(res)
        except Failure as exc:
            if explicit_single:
                raise
            errors.append(exc)

    if not items and errors:
        raise errors[0]

    cache = Path(req["work"]) / "thumbs"
    cache.mkdir(parents=True, exist_ok=True)
    ext = ".svg" if kind == "icon" else ".jpg"

    def thumb(item):
        item_ext = ".svg" if item.get("kind") == "icon" else ext
        item["thumb"] = cache_thumb(s, item["thumbUrl"], cache, item_ext)
        return item

    out = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for i, item in enumerate(pool.map(thumb, items)):
            if item.get("thumb"):
                out.append(item)
            progress(0.2 + 0.8 * (i + 1) / max(1, len(items)), "Loading previews")
    return {"items": out, "query": english, "page": page, "providers_used": providers_used}


def attribution_text(item: dict) -> str:
    lines = [
        f"Title: {item.get('title') or ''}",
        f"Creator: {item.get('creator') or ''}",
        f"Licence: {item.get('licence') or ''} {item.get('licenceUrl') or ''}".strip(),
        f"Source: {item.get('source') or ''}",
        f"Provider: {item.get('provider') or ''}",
        f"Attribution: {item.get('text') or ''}",
        f"File: {item.get('url') or ''}",
        "Added with Mobde3 Custom Helper for PhotoCraft.",
    ]
    return "\n".join(lines) + "\n"


def images_download(req: dict) -> dict:
    from PIL import Image

    url = str(req.get("url") or "").strip()
    kind = str(req.get("kind") or "photo")
    folder = Path(req["out"]) / ("Icons" if kind == "icon" else "Images")
    stem = safe_name(req.get("title") or "image")

    # Local asset copy (strictly confined inside assets_library).
    if not url.startswith("https://"):
        if url.startswith("http://"):
            raise Failure("input", "insecure http link not allowed")
        try:
            src = _file_url_to_path(url)
            src.relative_to(_assets_root())
        except Exception as exc:
            raise Failure("input", "local asset path must stay inside assets_library") from exc
        if not src.is_file():
            raise Failure("input", "local asset file not found")
        progress(0.2, "Copying local asset")
        path = unique_path(folder, stem, src.suffix.lower())
        shutil.copyfile(src, path)
        text = attribution_text(req)
        Path(str(path) + ".attribution.txt").write_text(text, encoding="utf-8")
        progress(1.0, "Done")
        return {"path": str(path), "attribution": str(path) + ".attribution.txt", "provider": "local_assets"}

    s = session()
    progress(0.1, "Downloading")
    if kind == "icon":
        color = str(req.get("color") or "#000000")
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
            color = "#000000"
        size = max(64, min(4096, int(req.get("size") or 1024)))
        data = fetch(s, url + "?" + urllib.parse.urlencode({"height": str(size), "color": color}), 4 * 1024 * 1024)
        if b"<svg" not in data[:2000]:
            raise Failure("failed", "the icon could not be downloaded")
        path = unique_path(folder, stem, ".svg")
        path.write_bytes(data)
    else:
        data = fetch(s, url)
        try:
            img = Image.open(io.BytesIO(data))
            img.load()
        except Exception as error:  # noqa: BLE001
            raise Failure("failed", "the link is not an image") from error
        if img.format in ("JPEG", "PNG"):
            path = unique_path(folder, stem, ".jpg" if img.format == "JPEG" else ".png")
            path.write_bytes(data)
        else:
            path = unique_path(folder, stem, ".png")
            img.convert("RGBA").save(path, "PNG")
    text = attribution_text(req)
    Path(str(path) + ".attribution.txt").write_text(text, encoding="utf-8")
    progress(1.0, "Done")
    return {"path": str(path), "attribution": str(path) + ".attribution.txt"}


# ------------------------------------------------------------------------------ Higgsfield (original OAuth MCP)

MCP_URL = "https://mcp.higgsfield.ai/mcp"
AUTH_META = "https://mcp.higgsfield.ai/.well-known/oauth-authorization-server"
SCOPE = "openid email offline_access"
LOGIN_FILE = "mobde3-higgsfield.json"

EDIT_MODEL = {
    "studio": "auto", "grok": "nano_banana_3", "qwen": "seedream_5_5",
    "Auto": "auto", "Nano Banana Pro": "nano_banana_pro", "Nano Banana 3": "nano_banana_3", "Seedream 5.5": "seedream_5_5",
}
GEN_MODEL = {
    "studio": "auto", "grok": "nano_banana_pro", "qwen": "seedream_5_5", "soul": "soul_2",
    "Auto": "auto", "Nano Banana Pro": "nano_banana_pro", "Seedream 5.5": "seedream_5_5", "Soul 2": "soul_2", "Nano Banana 3": "nano_banana_3",
}
RATIOS = ["1:1", "3:2", "2:3", "4:3", "3:4", "4:5", "5:4", "16:9", "9:16", "21:9"]
SOUL_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"]
UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")


def nearest_ratio(w: int, h: int, ratios: list) -> str:
    want = w / max(1, h)

    def value(r: str) -> float:
        a, b = r.split(":")
        return float(a) / float(b)

    return min(ratios, key=lambda r: abs(math.log(value(r) / want)))


def login_path() -> Path:
    folder = os.environ.get("MOBDE3_SETTINGS") or ""
    if not folder:
        raise Failure("no_key", "no settings folder")
    return Path(folder) / LOGIN_FILE


def load_login() -> dict:
    try:
        data = json.loads(login_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise Failure("no_key") from None
    if not data.get("access_token") and not data.get("refresh_token"):
        raise Failure("no_key")
    return data


def save_login(data: dict) -> None:
    path = login_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=1), encoding="utf-8")
    os.replace(tmp, path)


def net(call):
    import requests

    try:
        return call()
    except requests.exceptions.ConnectionError as e:
        raise Failure("offline", str(e)[:200]) from e
    except requests.exceptions.Timeout as e:
        raise Failure("offline", "timeout") from e


def auth_meta(s) -> dict:
    r = net(lambda: s.get(AUTH_META, timeout=TIMEOUT))
    if r.status_code != 200:
        raise Failure("busy", f"sign-in service HTTP {r.status_code}")
    return r.json()


def token_request(s, meta: dict, form: dict) -> dict:
    r = net(lambda: s.post(meta["token_endpoint"], data=form, timeout=TIMEOUT))
    if r.status_code in (400, 401):
        raise Failure("bad_key", r.text[:200])
    if r.status_code >= 400:
        raise Failure("busy", f"token HTTP {r.status_code}")
    tok = r.json()
    if not tok.get("access_token"):
        raise Failure("bad_key", "no access token")
    return tok


def store_tokens(login: dict, tok: dict) -> dict:
    login["access_token"] = tok["access_token"]
    if tok.get("refresh_token"):
        login["refresh_token"] = tok["refresh_token"]
    login["expires_at"] = time.time() + float(tok.get("expires_in") or 3600) - 60
    save_login(login)
    return login


def refresh(s, login: dict) -> dict:
    if not login.get("refresh_token"):
        raise Failure("bad_key", "signed out")
    meta = auth_meta(s)
    tok = token_request(s, meta, {"grant_type": "refresh_token", "refresh_token": login["refresh_token"], "client_id": login["client_id"]})
    return store_tokens(login, tok)


def school_logo() -> str:
    """The school's logo as a data URI (checked in mobde3/ as well as beside this script)."""
    for candidate in (
        _HERE / "arabianaischool-logo.png",
        _ROOT / "mobde3" / "arabianaischool-logo.png",
        _HERE.parent.parent / "assets" / "brand" / "arabianaischool-logo.png",
    ):
        try:
            return "data:image/png;base64," + base64.b64encode(candidate.read_bytes()).decode("ascii")
        except OSError:
            continue
    return ""


def login_page(ok: bool) -> str:
    logo = school_logo()
    logo_tag = f'<img src="{logo}" alt="">' if logo else ""
    title, line, mark, colour = (
        ("Signed In", "Your account is now connected to Mobde3. You can close this tab and return to PhotoCraft.", "&#10003;", "#16824F")
        if ok else
        ("Sign-In Incomplete", "Return to Mobde3 and click Sign In again.", "!", "#F56A00"))
    return f"""<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Mobde3 - {title}</title>
<style>
*{{box-sizing:border-box;margin:0}}
body{{min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F0F5FB;font-family:"Segoe UI",sans-serif;color:#0E1B2E}}
.card{{width:min(440px,92vw);background:#fff;border-radius:22px;overflow:hidden;box-shadow:0 18px 50px rgba(9,27,56,.16)}}
.top{{background:#091B38;padding:26px 28px 22px;display:flex;align-items:center;gap:16px;border-bottom:5px solid #F56A00}}
.top img{{width:64px;height:64px;border-radius:50%;background:#fff;padding:4px}}
.brand b{{display:block;color:#fff;font-size:26px}}
.body{{padding:34px 30px 30px;text-align:center}}
.mark{{width:72px;height:72px;margin:0 auto 18px;border-radius:50%;background:{colour};color:#fff;font-size:40px;line-height:72px;font-weight:700}}
h1{{font-size:24px;margin-bottom:12px;color:#091B38}}
p{{font-size:16px;line-height:1.6;color:#58667A}}
</style></head><body><div class="card"><div class="top">{logo_tag}<div class="brand"><b>Mobde3</b></div></div>
<div class="body"><div class="mark">{mark}</div><h1>{title}</h1><p>{line}</p></div></div></body></html>"""


def hf_login(req: dict) -> dict:
    s = session()
    meta = auth_meta(s)
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listener.bind(("127.0.0.1", 0))
    listener.listen(4)
    port = listener.getsockname()[1]
    redirect = f"http://127.0.0.1:{port}/callback"
    reg = net(lambda: s.post(meta["registration_endpoint"], json={
        "client_name": "Mobde3 Photo (PhotoCraft)", "redirect_uris": [redirect],
        "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"],
        "token_endpoint_auth_method": "none", "scope": SCOPE}, timeout=TIMEOUT))
    if reg.status_code >= 400:
        raise Failure("busy", f"register HTTP {reg.status_code}")
    client_id = reg.json()["client_id"]
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    state = secrets.token_urlsafe(24)
    url = meta["authorization_endpoint"] + "?" + urllib.parse.urlencode({
        "response_type": "code", "client_id": client_id, "redirect_uri": redirect, "scope": SCOPE,
        "code_challenge": challenge, "code_challenge_method": "S256", "state": state, "resource": MCP_URL})
    progress(0.2, "Opening the browser")
    emit({"event": "progress", "progress": 0.25, "message": "browser", "url": url})
    webbrowser.open(url)
    listener.settimeout(1.0)
    deadline = time.time() + 300
    code = None
    page_ok, page_bad = login_page(True), login_page(False)
    while code is None:
        if time.time() > deadline:
            raise Failure("refused", "sign-in timed out")
        try:
            conn, _ = listener.accept()
        except socket.timeout:
            continue
        with conn:
            conn.settimeout(5)
            try:
                head = conn.recv(8192).decode("latin-1")
            except OSError:
                continue
            target = head.split(" ")[1] if head.count(" ") >= 2 else ""
            query = urllib.parse.parse_qs(urllib.parse.urlparse(target).query)
            if not target.startswith("/callback"):
                conn.sendall(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n")
                continue
            good = query.get("state", [""])[0] == state and query.get("code")
            body = (page_ok if good else page_bad).encode("utf-8")
            conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: " + str(len(body)).encode() + b"\r\nConnection: close\r\n\r\n" + body)
            if query.get("error"):
                raise Failure("refused", query.get("error", [""])[0])
            if good:
                code = query["code"][0]
    listener.close()
    progress(0.8, "Finishing the sign-in")
    tok = token_request(s, meta, {"grant_type": "authorization_code", "code": code, "redirect_uri": redirect,
                                  "client_id": client_id, "code_verifier": verifier})
    store_tokens({"client_id": client_id}, tok)
    try:
        info = hf_balance(s)
    except Failure:
        info = {}
    progress(1.0, "Done")
    return dict(info, signed_in=True)


class Mcp:
    def __init__(self, s) -> None:
        self.s = s
        self.login = load_login()
        self.session_id = None
        self.next_id = 0
        if float(self.login.get("expires_at") or 0) < time.time():
            self.login = refresh(s, self.login)
        self.rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                "clientInfo": {"name": "mobde3-photo", "version": "1.0"}})
        self.post({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def post(self, body: dict, retry: bool = True):
        headers = {"Authorization": "Bearer " + self.login["access_token"], "Accept": "application/json, text/event-stream",
                   "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18"}
        if self.session_id:
            headers["Mcp-Session-Id"] = self.session_id
        r = net(lambda: self.s.post(MCP_URL, json=body, headers=headers, timeout=120))
        if r.status_code == 401 and retry:
            self.login = refresh(self.s, self.login)
            return self.post(body, retry=False)
        if r.status_code == 401:
            raise Failure("bad_key", "signed out")
        if r.status_code == 429:
            raise Failure("busy", "rate limited")
        if r.status_code >= 500:
            raise Failure("busy", f"HTTP {r.status_code}")
        if r.status_code >= 400:
            raise Failure("failed", f"HTTP {r.status_code} {r.text[:200]}")
        self.session_id = r.headers.get("Mcp-Session-Id") or self.session_id
        return r

    def rpc(self, method: str, params: dict) -> dict:
        self.next_id += 1
        r = self.post({"jsonrpc": "2.0", "id": self.next_id, "method": method, "params": params})
        message = None
        if "text/event-stream" in r.headers.get("Content-Type", ""):
            last = None
            for event in re.split(r"\r?\n\r?\n", r.content.decode("utf-8", "replace")):
                data = "\n".join(line[5:].lstrip() for line in event.splitlines() if line.startswith("data:"))
                if not data:
                    continue
                try:
                    value = json.loads(data)
                except ValueError:
                    continue
                if isinstance(value, dict) and ("result" in value or "error" in value):
                    last = value
                    if value.get("id") == self.next_id:
                        message = value
            message = message or last
        else:
            try:
                message = r.json()
            except ValueError:
                message = None
        if not isinstance(message, dict):
            raise Failure("failed", "no answer from the service")
        if message.get("error"):
            raise Failure("failed", str(message["error"].get("message"))[:300])
        return message.get("result") or {}

    def tool(self, name: str, arguments: dict) -> dict:
        result = self.rpc("tools/call", {"name": name, "arguments": arguments})
        text = "\n".join(c.get("text", "") for c in result.get("content") or [] if isinstance(c, dict))
        data = result.get("structuredContent")
        if data is None:
            data = parse_json(text)
        if result.get("isError"):
            raise tool_failure(text)
        return {"data": data, "text": text}


def parse_json(text: str):
    text = text.strip()
    for candidate in (text, text[text.find("{"): text.rfind("}") + 1] if "{" in text else ""):
        if candidate:
            try:
                return json.loads(candidate)
            except ValueError:
                pass
    return None


def tool_failure(text: str) -> Failure:
    low = text.lower()
    if any(w in low for w in ("credit", "balance", "insufficient", "top up", "upgrade", "plan")):
        return Failure("no_credit", text[:300])
    if "nsfw" in low or "moderation" in low or "safety" in low:
        return Failure("nsfw", text[:300])
    if "rate" in low and "limit" in low:
        return Failure("busy", text[:300])
    return Failure("refused", text[:300])


def walk(value):
    stack = [value]
    while stack:
        item = stack.pop()
        if isinstance(item, dict):
            for k, v in item.items():
                yield k, v
                stack.append(v)
        elif isinstance(item, list):
            stack.extend(item)


def find(value, keys: tuple, test=lambda v: isinstance(v, str) and v):
    for k, v in walk(value):
        if k in keys and test(v):
            return v
    return None


def from_text(text: str, pattern: str):
    m = re.search(pattern, text or "")
    return m.group(1) if m else None


def hf_balance(s) -> dict:
    out = Mcp(s).tool("balance", {})
    data = out["data"] or {}
    credits = find(data, ("credits", "available_credits", "balance"), lambda v: isinstance(v, (int, float, str)))
    plan = find(data, ("plan", "plan_name", "subscription", "tier"), lambda v: isinstance(v, str) and v)
    return {"credits": credits, "plan": plan}


def upload(mcp: Mcp, img) -> str:
    progress(0.12, "Uploading")
    buf = io.BytesIO()
    img.save(buf, "PNG")
    out = mcp.tool("media_upload", {"filename": f"mobde3-{uuid.uuid4().hex[:8]}.png", "content_type": "image/png"})
    data, text = out["data"], out["text"]
    url = find(data, ("upload_url", "url")) or from_text(text, r"(https://\S+?)(?:[\"'\s]|$)")
    media_id = find(data, ("media_id", "id"), lambda v: isinstance(v, str) and UUID_RE.match(v)) or \
        from_text(text, r"([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})")
    if not url or not media_id:
        raise Failure("failed", "upload: " + text[:200])
    put = net(lambda: mcp.s.put(url, data=buf.getvalue(), headers={"Content-Type": "image/png"}, timeout=180))
    if put.status_code >= 400:
        raise Failure("failed", f"upload HTTP {put.status_code}")
    mcp.tool("media_confirm", {"media_id": media_id, "type": "image"})
    return media_id


def job_of(out: dict) -> str:
    data, text = out["data"], out["text"]
    if data and find(data, ("unlim_choice",), lambda v: bool(v)):
        return "unlim"
    job = find(data, ("job_id", "id"), lambda v: isinstance(v, str) and UUID_RE.match(v)) or \
        from_text(text, r"job[_ ]?id\W+([0-9a-fA-F-]{36})")
    if not job:
        raise tool_failure(text or "no job")
    return job


def submit(mcp: Mcp, tool: str, params: dict) -> str:
    progress(0.3, "Sending")
    job = job_of(mcp.tool(tool, {"params": params}))
    if job == "unlim":
        job = job_of(mcp.tool(tool, {"params": dict(params, use_unlim=True)}))
    return job


def wait_result(mcp: Mcp, job: str) -> bytes:
    started = time.time()
    while True:
        out = mcp.tool("jobs_wait", {"jobs": [{"index": 0, "job_id": job}], "timeout_seconds": 15})
        data, text = out["data"] or {}, out["text"]
        status = str(find(data, ("status", "state")) or "").lower()
        if status in ("nsfw", "ip_detected"):
            raise Failure("nsfw", str(find(data, ("error",)) or status))
        if status in ("failed", "canceled", "cancelled", "error"):
            raise Failure("failed", str(find(data, ("error",)) or status)[:300])
        url = find(data, ("url", "result_url", "image_url", "raw_url", "min_url"), lambda v: isinstance(v, str) and v.startswith("http"))
        if status == "completed" or (url and status in ("", "done", "success")):
            if not url:
                url = from_text(text, r"(https://\S+\.(?:png|jpe?g|webp)\S*)")
            if not url:
                raise Failure("failed", "no image in the result")
            progress(0.92, "Downloading the result")
            return fetch(mcp.s, url)
        waited = time.time() - started
        if waited > 900:
            raise Failure("failed", "timeout")
        progress(min(0.9, 0.35 + waited / 150.0), "In the queue" if status in ("queued", "pending") else "Waiting for the result")


def hf_generate_higgsfield(req: dict) -> dict:
    prompt = str(req.get("prompt") or "").strip()
    if not prompt:
        raise Failure("input", "write a prompt")
    model = GEN_MODEL.get(str(req.get("model") or "studio"), "auto")
    w, h = int(req.get("width") or 1024), int(req.get("height") or 1024)
    params = {"model": model, "prompt": prompt, "aspect_ratio": nearest_ratio(w, h, SOUL_RATIOS if model == "soul_2" else RATIOS)}
    if model in ("auto", "nano_banana_pro", "seedream_5_5", "nano_banana_3"):
        params["resolution"] = "2k"
    if model == "auto":
        params["quality"] = "high"
    mcp = Mcp(session())
    data = wait_result(mcp, submit(mcp, "generate_image", params))
    return save_result(req, data, None, "generated", provider="higgsfield")


def hf_edit_higgsfield(req: dict) -> dict:
    mode = str(req.get("mode") or "edit")
    prompt = str(req.get("prompt") or "").strip()
    if mode == "edit" and not prompt:
        raise Failure("input", "write a prompt")
    img = read_raw(req["input"])
    w, h = img.size
    mcp = Mcp(session())
    if mode == "upscale":
        factor = max(1, min(4, int(req.get("factor") or 2)))
        send = shrink(flatten(img), 2048)
        media = upload(mcp, send)
        job = submit(mcp, "upscale_image", {"image_id": media, "width": send.width, "height": send.height,
                                            "resolution": "4k" if factor >= 3 or max(w, h) * factor > 2600 else "2k"})
        return save_result(req, wait_result(mcp, job), (w * factor, h * factor), "upscaled", provider="higgsfield")
    if mode == "expand" and not str(req.get("extra") or "").strip():
        box = img.getchannel("A").point(lambda a: 255 if a > 8 else 0).getbbox() or (0, 0, w, h)
        inner = shrink(flatten(img.crop(box)), 1536)
        scale = inner.width / max(1, box[2] - box[0])
        media = upload(mcp, inner)
        target = (max(16, round(w * scale)), max(16, round(h * scale)))
        base = {"image_id": media, "aspect_ratio": nearest_ratio(w, h, RATIOS)}
        try:
            job = submit(mcp, "outpaint_image", dict(base, width=target[0], height=target[1]))
        except Failure as f:
            if not str(f).startswith("refused"):
                raise
            job = submit(mcp, "outpaint_image", base)
        return save_result(req, wait_result(mcp, job), (w, h), "expanded", provider="higgsfield")
    model = EDIT_MODEL.get(str(req.get("model") or "studio"), "auto")
    send = shrink(flatten(img), 1536)
    media = upload(mcp, send)
    params = {"model": model, "prompt": prompt, "medias": [{"value": media, "role": "image_references"}],
              "aspect_ratio": "auto"}
    if model == "auto":
        params["quality"] = "high"
    if model in ("auto", "seedream_5_5", "nano_banana_3", "nano_banana_pro"):
        params["resolution"] = "2k"
    data = wait_result(mcp, submit(mcp, "generate_image", params))
    return save_result(req, data, (w, h), "edit", provider="higgsfield")


# ------------------------------------------------------------------------------ provider: n8n webhook

def _n8n_dispatch(req: dict, op: str) -> dict:
    cfg = ((load_config().get("providers") or {}).get("n8n") or {})
    url = get_secret(str(cfg.get("webhook_url_env") or "MOBDE3_N8N_WEBHOOK_URL")) or str(cfg.get("webhook_url") or "").strip()
    if not url:
        raise Failure("no_key", "MOBDE3_N8N_WEBHOOK_URL is not configured")
    timeout = int(cfg.get("timeout_seconds") or 180)
    headers: dict[str, str] = {"Content-Type": "application/json"}
    auth_hdr = get_secret(str(cfg.get("auth_header_env") or "MOBDE3_N8N_AUTH_HEADER"))
    if auth_hdr:
        headers["Authorization"] = auth_hdr

    payload: dict[str, Any] = {
        "op": op,
        "mode": str(req.get("mode") or ("generate" if op == "hf.generate" else "edit")),
        "prompt": str(req.get("prompt") or "").strip(),
        "model": str(req.get("model") or ""),
        "width": int(req.get("width") or 1024),
        "height": int(req.get("height") or 1024),
        "factor": int(req.get("factor") or 2),
    }
    target_size: tuple[int, int] | None = None
    stem = "generated"
    if op == "hf.edit":
        img = read_raw(req["input"])
        w, h = img.size
        if payload["mode"] == "upscale":
            f = max(1, min(4, payload["factor"]))
            target_size = (w * f, h * f)
            stem = "upscaled"
        elif payload["mode"] == "expand":
            target_size = (w, h)
            stem = "expanded"
        else:
            target_size = (w, h)
            stem = "edit"
        payload["width"] = w
        payload["height"] = h
        payload["mime_type"] = "image/png"
        payload["image_base64"] = base64.b64encode(img_to_png_bytes(img)).decode("ascii")
    elif not payload["prompt"]:
        raise Failure("input", "write a prompt")

    s = session()
    progress(0.25, "Calling n8n webhook")
    r = net(lambda: s.post(url, json=payload, headers=headers, timeout=timeout))
    if r.status_code in (401, 403):
        raise Failure("bad_key", f"n8n HTTP {r.status_code}")
    if r.status_code == 429:
        raise Failure("busy", "n8n rate limited")
    if r.status_code >= 500:
        raise Failure("busy", f"n8n HTTP {r.status_code}")
    if r.status_code >= 400:
        raise Failure("failed", f"n8n HTTP {r.status_code} {r.text[:200]}")

    ctype = (r.headers.get("Content-Type") or "").lower()
    if ctype.startswith("image/"):
        return save_result(req, r.content, target_size, stem, provider="n8n")

    try:
        data = r.json()
    except ValueError as exc:
        raise Failure("failed", "n8n returned non-JSON, non-image response") from exc

    b64_raw = find(data, ("image_base64", "b64_json", "data"))
    if isinstance(b64_raw, str) and b64_raw:
        if "," in b64_raw and b64_raw.startswith("data:"):
            b64_raw = b64_raw.split(",", 1)[1]
        try:
            img_bytes = base64.b64decode(b64_raw)
        except Exception as exc:
            raise Failure("failed", "invalid base64 image from n8n") from exc
        return save_result(req, img_bytes, target_size, stem, provider="n8n")

    img_url = find(data, ("url", "image_url", "result_url"), lambda v: isinstance(v, str) and v.startswith(("http://", "https://")))
    if img_url:
        progress(0.85, "Downloading n8n result")
        return save_result(req, fetch(s, img_url), target_size, stem, provider="n8n")

    raise Failure("failed", "n8n response missing image data or URL")


# ------------------------------------------------------------------------------ provider: Gemini REST

def _gemini_dispatch(req: dict, op: str) -> dict:
    cfg = ((load_config().get("providers") or {}).get("gemini") or {})
    key_envs = cfg.get("api_key_envs") or ["GEMINI_API_KEY", "GOOGLE_API_KEY"]
    api_key = get_first_secret(key_envs)
    if not api_key:
        raise Failure("no_key", "GEMINI_API_KEY is not set")
    base_url = str(cfg.get("base_url") or "https://generativelanguage.googleapis.com/v1beta").rstrip("/")
    model = (
        str(req.get("gemini_model") or "").strip()
        or get_secret(str(cfg.get("model_env") or "MOBDE3_GEMINI_IMAGE_MODEL"))
        or str(cfg.get("default_model") or "gemini-2.0-flash-exp-image-generation").strip()
    )
    timeout = int(cfg.get("timeout_seconds") or 120)
    prompt = str(req.get("prompt") or "").strip()
    if op == "hf.generate" and not prompt:
        raise Failure("input", "write a prompt")

    target_size: tuple[int, int] | None = None
    stem = "generated"
    parts: list[dict[str, Any]] = []
    if op == "hf.edit":
        img = read_raw(req["input"])
        target_size = img.size
        stem = "edit"
        if not prompt:
            prompt = "Enhance this image while preserving the subject and composition."
        parts.append({
            "inline_data": {
                "mime_type": "image/png",
                "data": base64.b64encode(img_to_png_bytes(flatten(img))).decode("ascii"),
            }
        })
    parts.append({"text": prompt})

    s = session()
    headers = {"Content-Type": "application/json", "x-goog-api-key": api_key}
    progress(0.25, "Calling Gemini API")

    if model.lower().startswith("imagen-"):
        endpoint = f"{base_url}/models/{model}:predict"
        body = {"instances": [{"prompt": prompt}], "parameters": {"sampleCount": 1}}
    else:
        endpoint = f"{base_url}/models/{model}:generateContent"
        body = {
            "contents": [{"parts": parts}],
            "generationConfig": {"responseModalities": ["TEXT", "IMAGE"]},
        }

    r = net(lambda: s.post(endpoint, headers=headers, json=body, timeout=timeout))
    if r.status_code in (401, 403):
        raise Failure("bad_key", f"gemini HTTP {r.status_code}")
    if r.status_code == 429:
        raise Failure("busy", "gemini rate limited")
    if r.status_code >= 500:
        raise Failure("busy", f"gemini HTTP {r.status_code}")
    if r.status_code >= 400:
        low = r.text.lower()
        if "safety" in low or "blocked" in low:
            raise Failure("nsfw", r.text[:250])
        raise Failure("failed", f"gemini HTTP {r.status_code} {r.text[:200]}")

    data = r.json()
    feedback = data.get("promptFeedback") or {}
    if feedback.get("blockReason"):
        raise Failure("nsfw", str(feedback.get("blockReason")))

    # Extract image bytes from Imagen (:predict) or Gemini (:generateContent)
    b64_img = None
    for pred in data.get("predictions") or []:
        if isinstance(pred, dict) and pred.get("bytesBase64Encoded"):
            b64_img = pred["bytesBase64Encoded"]
            break
    if not b64_img:
        for cand in data.get("candidates") or []:
            finish = str(cand.get("finishReason") or "").upper()
            if finish in ("SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST"):
                raise Failure("nsfw", finish)
            for part in (cand.get("content") or {}).get("parts") or []:
                inline = part.get("inlineData") or part.get("inline_data")
                if isinstance(inline, dict) and inline.get("data"):
                    b64_img = inline["data"]
                    break
            if b64_img:
                break
    if not b64_img:
        raise Failure("failed", "gemini response contained no image")
    img_bytes = base64.b64decode(b64_img)
    return save_result(req, img_bytes, target_size, stem, provider="gemini")


# ------------------------------------------------------------------------------ provider: ComfyUI

def _default_comfy_workflow(prompt: str, width: int, height: int, checkpoint: str, input_image_name: str | None = None) -> dict[str, Any]:
    wf: dict[str, Any] = {
        "3": {
            "class_type": "KSampler",
            "inputs": {
                "seed": int(time.time()) % 2147483647,
                "steps": 20,
                "cfg": 7.0,
                "sampler_name": "euler",
                "scheduler": "normal",
                "denoise": 0.65 if input_image_name else 1.0,
                "model": ["4", 0],
                "positive": ["6", 0],
                "negative": ["7", 0],
                "latent_image": ["5", 0],
            },
        },
        "4": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": checkpoint}},
        "6": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["4", 1]}},
        "7": {"class_type": "CLIPTextEncode", "inputs": {"text": "blurry, watermark, low quality", "clip": ["4", 1]}},
        "8": {"class_type": "VAEDecode", "inputs": {"samples": ["3", 0], "vae": ["4", 2]}},
        "9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "mobde3", "images": ["8", 0]}},
    }
    if input_image_name:
        wf["10"] = {"class_type": "LoadImage", "inputs": {"image": input_image_name}}
        wf["5"] = {"class_type": "VAEEncode", "inputs": {"pixels": ["10", 0], "vae": ["4", 2]}}
    else:
        wf["5"] = {"class_type": "EmptyLatentImage", "inputs": {"width": max(64, (width // 8) * 8), "height": max(64, (height // 8) * 8), "batch_size": 1}}
    return wf


def _comfyui_dispatch(req: dict, op: str) -> dict:
    cfg = ((load_config().get("providers") or {}).get("comfyui") or {})
    base_url = (get_secret(str(cfg.get("base_url_env") or "MOBDE3_COMFYUI_URL")) or str(cfg.get("base_url") or "http://127.0.0.1:8188")).rstrip("/")
    timeout = int(cfg.get("timeout_seconds") or 300)
    prompt = str(req.get("prompt") or "").strip()
    if op == "hf.generate" and not prompt:
        raise Failure("input", "write a prompt")

    s = session()
    target_size: tuple[int, int] | None = None
    stem = "generated"
    uploaded_name: str | None = None
    width, height = int(req.get("width") or 1024), int(req.get("height") or 1024)

    if op == "hf.edit":
        img = read_raw(req["input"])
        width, height = img.size
        target_size = (width, height)
        stem = "edit"
        progress(0.15, "Uploading to ComfyUI")
        files = {"image": (f"mobde3-{uuid.uuid4().hex[:8]}.png", img_to_png_bytes(flatten(img)), "image/png")}
        ur = net(lambda: s.post(f"{base_url}/upload/image", files=files, data={"overwrite": "true"}, timeout=TIMEOUT))
        if ur.status_code >= 400:
            raise Failure("failed", f"comfyui upload HTTP {ur.status_code}")
        uploaded_name = str(ur.json().get("name") or "")

    workflow = req.get("comfy_workflow")
    if not isinstance(workflow, dict):
        wf_path_str = get_secret(str(cfg.get("workflow_env") or "MOBDE3_COMFYUI_WORKFLOW")) or str(cfg.get("workflow_file") or "").strip()
        if wf_path_str and Path(wf_path_str).is_file():
            workflow = json.loads(Path(wf_path_str).read_text(encoding="utf-8"))
        else:
            ckpt = str(req.get("checkpoint") or cfg.get("default_checkpoint") or "v1-5-pruned-emaonly.safetensors")
            workflow = _default_comfy_workflow(prompt, width, height, ckpt, uploaded_name)

    progress(0.3, "Queuing ComfyUI workflow")
    pr = net(lambda: s.post(f"{base_url}/prompt", json={"prompt": workflow}, timeout=TIMEOUT))
    if pr.status_code >= 400:
        raise Failure("failed", f"comfyui prompt HTTP {pr.status_code} {pr.text[:200]}")
    prompt_id = str(pr.json().get("prompt_id") or "")
    if not prompt_id:
        raise Failure("failed", "comfyui did not return prompt_id")

    started = time.time()
    while True:
        hr = net(lambda: s.get(f"{base_url}/history/{prompt_id}", timeout=TIMEOUT))
        if hr.status_code >= 400:
            raise Failure("failed", f"comfyui history HTTP {hr.status_code}")
        hist = hr.json()
        entry = hist.get(prompt_id) if isinstance(hist, dict) else None
        if isinstance(entry, dict):
            outputs = entry.get("outputs") or {}
            for node_out in outputs.values():
                imgs = node_out.get("images") if isinstance(node_out, dict) else None
                if isinstance(imgs, list) and imgs:
                    info = imgs[0]
                    params = {
                        "filename": info.get("filename", ""),
                        "subfolder": info.get("subfolder", ""),
                        "type": info.get("type", "output"),
                    }
                    progress(0.9, "Downloading ComfyUI output")
                    vr = net(lambda: s.get(f"{base_url}/view", params=params, timeout=TIMEOUT))
                    if vr.status_code >= 400:
                        raise Failure("failed", f"comfyui view HTTP {vr.status_code}")
                    return save_result(req, vr.content, target_size, stem, provider="comfyui")
        waited = time.time() - started
        if waited > timeout:
            raise Failure("failed", "comfyui timeout")
        progress(min(0.88, 0.35 + waited / max(timeout, 1)), "Waiting for ComfyUI")
        time.sleep(0.25)


# ------------------------------------------------------------------------------ provider router

def _select_provider(req: dict, op: str) -> str:
    routing = ((load_config().get("routing") or {}).get(op) or {})
    default_p = str(routing.get("default_provider") or "higgsfield").strip().lower()
    raw = str(req.get("provider") or get_secret("MOBDE3_AI_PROVIDER") or default_p).strip().lower()
    allowed = [str(x).lower() for x in (routing.get("allowed_providers") or ["higgsfield", "n8n", "gemini", "comfyui"])]
    if raw not in allowed:
        raise Failure("input", f"unsupported provider '{raw}' for {op}; allowed={allowed}")
    return raw


def hf_generate(req: dict) -> dict:
    provider = _select_provider(req, "hf.generate")
    if provider == "higgsfield":
        return hf_generate_higgsfield(req)
    if provider == "n8n":
        return _n8n_dispatch(req, "hf.generate")
    if provider == "gemini":
        return _gemini_dispatch(req, "hf.generate")
    if provider == "comfyui":
        return _comfyui_dispatch(req, "hf.generate")
    raise Failure("input", f"unknown provider '{provider}'")


def hf_edit(req: dict) -> dict:
    provider = _select_provider(req, "hf.edit")
    if provider == "higgsfield":
        return hf_edit_higgsfield(req)
    if provider == "n8n":
        return _n8n_dispatch(req, "hf.edit")
    if provider == "gemini":
        return _gemini_dispatch(req, "hf.edit")
    if provider == "comfyui":
        return _comfyui_dispatch(req, "hf.edit")
    raise Failure("input", f"unknown provider '{provider}'")


def hf_check(req: dict) -> dict:
    info = hf_balance(session())
    return dict(info, valid=True)


OPS = {
    "background.remove": background_remove,
    "subject.mask": subject_mask,
    "images.search": images_search,
    "images.download": images_download,
    "hf.generate": hf_generate,
    "hf.edit": hf_edit,
    "hf.check": hf_check,
    "hf.login": hf_login,
}


def main() -> int:
    try:
        raw = sys.stdin.buffer.readline(4 * 1024 * 1024)
        req = json.loads(raw.decode("utf-8"))
        op = OPS.get(str(req.get("op")))
        if op is None:
            raise Failure("input", f"unknown operation {req.get('op')!r}")
        Path(req.get("work") or ".").mkdir(parents=True, exist_ok=True)
        started = time.time()
        result = op(req)
        result["ok"] = True
        result["seconds"] = round(time.time() - started, 2)
        emit(dict(result, event="result"))
        return 0
    except Failure as error:
        emit({"event": "result", "ok": False, "error": str(error)})
        return 1
    except BaseException as error:
        name = type(error).__name__
        text = str(error).splitlines()[0][:300] if str(error) else ""
        code = "offline" if ("connection" in name.lower() or "timeout" in name.lower()) else "failed"
        emit({"event": "result", "ok": False, "error": f"{code}: {name}: {text}"})
        return 1


if __name__ == "__main__":
    code = main()
    try:
        sys.stderr.flush()
    finally:
        os._exit(code)

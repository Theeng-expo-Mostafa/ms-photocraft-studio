"""Extended Studio Tools for photocraft-mcp.

Provides:
- Free asset search across keyless Iconify (SVG icons) and Openverse (CC photos)
  plus optional free-key Pexels and Pixabay (read from PhotoCraftData/.env.local or env).
- Path-traversal-safe asset download into assets_library/ with optional offline IS-Net cutout.
- Masked object removal via mobde3/models/lama_fp32.onnx (onnxruntime/DirectML, zero PyTorch)
  with automatic OpenCV / pure-PIL fast-inpaint fallback.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable

from PIL import Image, ImageFilter

try:
    import requests  # type: ignore
except ImportError:  # pragma: no cover - stdlib fallback handles HTTP cleanly
    requests = None  # type: ignore

try:
    import numpy as np  # type: ignore
except ImportError:  # pragma: no cover - pure-PIL fallback handles inpainting cleanly
    np = None  # type: ignore

try:
    import cv2  # type: ignore
except ImportError:  # pragma: no cover
    cv2 = None  # type: ignore

SAFE_FILENAME_RE = re.compile(r"[^a-zA-Z0-9._-]+")
MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024
ALLOWED_ASSET_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif", ".bmp", ".tif", ".tiff"}
WINDOWS_RESERVED = {
    "con", "prn", "aux", "nul",
    *(f"com{i}" for i in range(1, 10)),
    *(f"lpt{i}" for i in range(1, 10)),
}


def load_env_local(data_dir: Path | None) -> dict[str, str]:
    """Read key=value pairs from PhotoCraftData/.env.local without mutating logs or globals."""
    values: dict[str, str] = {}
    if data_dir is None:
        return values
    env_file = Path(data_dir) / ".env.local"
    if not env_file.is_file():
        return values
    try:
        for raw_line in env_file.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k:
                values[k] = v
    except OSError:
        return {}
    return values


def _get_secret(name: str, data_dir: Path | None) -> str:
    env_val = (os.environ.get(name) or "").strip()
    if env_val:
        return env_val
    return (load_env_local(data_dir).get(name) or "").strip()


def default_http_get_json(url: str, headers: dict[str, str] | None = None, timeout: int = 15) -> Any:
    hdrs = {"User-Agent": "MS-PhotoCraft-Studio/1.2", **(headers or {})}
    if requests is not None:
        resp = requests.get(url, headers=hdrs, timeout=timeout)
        resp.raise_for_status()
        return resp.json()
    req = urllib.request.Request(url, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 - caller validates https/http
        return json.loads(resp.read().decode("utf-8"))


def default_http_download_bytes(url: str, max_bytes: int = MAX_DOWNLOAD_BYTES, timeout: int = 30) -> tuple[bytes, str]:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Unsupported URL scheme '{parsed.scheme}'; only http/https allowed")
    hdrs = {"User-Agent": "MS-PhotoCraft-Studio/1.2"}
    if requests is not None:
        with requests.get(url, headers=hdrs, timeout=timeout, stream=True) as resp:
            resp.raise_for_status()
            ctype = str(resp.headers.get("Content-Type") or "")
            chunks: list[bytes] = []
            total = 0
            for chunk in resp.iter_content(chunk_size=65536):
                if not chunk:
                    continue
                total += len(chunk)
                if total > max_bytes:
                    raise ValueError(f"Download exceeds size limit ({max_bytes} bytes)")
                chunks.append(chunk)
            return b"".join(chunks), ctype
    req = urllib.request.Request(url, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 - scheme validated above
        ctype = str(resp.headers.get("Content-Type") or "")
        data = resp.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise ValueError(f"Download exceeds size limit ({max_bytes} bytes)")
        return data, ctype


# --------------------------------------------------------------------------- payload parsers


def parse_iconify_payload(data: Any, limit: int = 12) -> list[dict[str, Any]]:
    """Parse Iconify /search JSON response into normalized asset records."""
    if not isinstance(data, dict):
        return []
    icons = data.get("icons") or []
    collections = data.get("collections") or {}
    out: list[dict[str, Any]] = []
    for raw_id in icons:
        if len(out) >= limit:
            break
        icon_id = str(raw_id or "").strip()
        if ":" not in icon_id:
            continue
        prefix, name = icon_id.split(":", 1)
        col_meta = collections.get(prefix) if isinstance(collections, dict) else {}
        lic_obj = (col_meta or {}).get("license") or {}
        license_title = str(lic_obj.get("title") or lic_obj.get("spdx") or "Open Source (Iconify)")
        svg_url = f"https://api.iconify.design/{urllib.parse.quote(prefix)}/{urllib.parse.quote(name)}.svg"
        out.append({
            "source": "iconify",
            "category": "icon",
            "title": icon_id,
            "url": svg_url,
            "preview_url": svg_url,
            "license": license_title,
            "width": 256,
            "height": 256,
            "format": "svg",
            "attribution": f"Iconify ({prefix}:{name}) - {license_title}",
        })
    return out


def parse_openverse_payload(data: Any, limit: int = 12) -> list[dict[str, Any]]:
    """Parse Openverse /v1/images/ JSON response into normalized asset records."""
    if not isinstance(data, dict):
        return []
    results = data.get("results") or []
    out: list[dict[str, Any]] = []
    for item in results:
        if len(out) >= limit:
            break
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        if not url:
            continue
        ext = str(item.get("filetype") or "").lower().lstrip(".")
        if not ext:
            ext = Path(urllib.parse.urlparse(url).path).suffix.lstrip(".").lower() or "jpg"
        lic = str(item.get("license") or "cc").upper()
        lic_ver = str(item.get("license_version") or "").strip()
        license_label = f"CC {lic} {lic_ver}".strip() if not lic.startswith("CC") else f"{lic} {lic_ver}".strip()
        creator = str(item.get("creator") or "Unknown")
        out.append({
            "source": "openverse",
            "category": "photo",
            "title": str(item.get("title") or "Openverse Image").strip(),
            "url": url,
            "preview_url": str(item.get("thumbnail") or url),
            "license": license_label,
            "width": int(item.get("width") or 0),
            "height": int(item.get("height") or 0),
            "format": ext,
            "attribution": str(item.get("attribution") or f"{creator} ({license_label})"),
        })
    return out


def parse_pexels_payload(data: Any, limit: int = 12) -> list[dict[str, Any]]:
    """Parse Pexels /v1/search JSON response into normalized asset records."""
    if not isinstance(data, dict):
        return []
    photos = data.get("photos") or []
    out: list[dict[str, Any]] = []
    for item in photos:
        if len(out) >= limit:
            break
        if not isinstance(item, dict):
            continue
        src = item.get("src") if isinstance(item.get("src"), dict) else {}
        url = str(src.get("large2x") or src.get("large") or src.get("original") or "").strip()
        if not url:
            continue
        photographer = str(item.get("photographer") or "Pexels Contributor")
        out.append({
            "source": "pexels",
            "category": "photo",
            "title": str(item.get("alt") or f"Pexels Photo {item.get('id', '')}").strip(),
            "url": url,
            "preview_url": str(src.get("medium") or url),
            "license": "Pexels License (Free commercial & personal use)",
            "width": int(item.get("width") or 0),
            "height": int(item.get("height") or 0),
            "format": "jpg",
            "attribution": f"Photo by {photographer} on Pexels",
        })
    return out


def parse_pixabay_payload(data: Any, limit: int = 12) -> list[dict[str, Any]]:
    """Parse Pixabay /api/ JSON response into normalized asset records."""
    if not isinstance(data, dict):
        return []
    hits = data.get("hits") or []
    out: list[dict[str, Any]] = []
    for item in hits:
        if len(out) >= limit:
            break
        if not isinstance(item, dict):
            continue
        url = str(item.get("largeImageURL") or item.get("webformatURL") or "").strip()
        if not url:
            continue
        ext = Path(urllib.parse.urlparse(url).path).suffix.lstrip(".").lower() or "jpg"
        user = str(item.get("user") or "Pixabay Contributor")
        out.append({
            "source": "pixabay",
            "category": "photo" if str(item.get("type") or "photo") == "photo" else str(item.get("type")),
            "title": str(item.get("tags") or f"Pixabay {item.get('id', '')}").strip(),
            "url": url,
            "preview_url": str(item.get("previewURL") or item.get("webformatURL") or url),
            "license": "Pixabay Content License (Free commercial & personal use)",
            "width": int(item.get("imageWidth") or 0),
            "height": int(item.get("imageHeight") or 0),
            "format": ext,
            "attribution": f"Image by {user} on Pixabay",
        })
    return out


def search_free_assets(
    query: str,
    category: str = "all",
    source: str = "all",
    limit: int = 12,
    data_dir: Path | None = None,
    http_get: Callable[..., Any] | None = None,
) -> dict[str, Any]:
    """Search free assets across Iconify, Openverse, Pexels (optional key), and Pixabay (optional key)."""
    q = str(query or "").strip()
    if not q:
        raise ValueError("query must be non-empty")
    cat = str(category or "all").strip().lower()
    src = str(source or "all").strip().lower()
    lim = max(1, min(50, int(limit or 12)))
    getter = http_get or default_http_get_json

    enc_q = urllib.parse.quote(q)
    per_source = max(1, min(lim, 20))
    items: list[dict[str, Any]] = []
    sources_queried: list[str] = []
    warnings: list[str] = []

    want_icons = cat in ("all", "icon", "icons", "svg", "vector")
    want_photos = cat in ("all", "photo", "photos", "background", "backgrounds", "image", "images")

    if src in ("all", "iconify") and want_icons:
        sources_queried.append("iconify")
        try:
            url = f"https://api.iconify.design/search?query={enc_q}&limit={per_source}"
            items.extend(parse_iconify_payload(getter(url), limit=per_source))
        except Exception as exc:
            warnings.append(f"iconify: {exc}")

    if src in ("all", "openverse") and want_photos:
        sources_queried.append("openverse")
        try:
            url = f"https://api.openverse.org/v1/images/?q={enc_q}&page_size={per_source}"
            items.extend(parse_openverse_payload(getter(url), limit=per_source))
        except Exception as exc:
            warnings.append(f"openverse: {exc}")

    pexels_key = _get_secret("PEXELS_API_KEY", data_dir)
    if src in ("all", "pexels") and want_photos:
        if pexels_key:
            sources_queried.append("pexels")
            try:
                url = f"https://api.pexels.com/v1/search?query={enc_q}&per_page={per_source}"
                items.extend(parse_pexels_payload(getter(url, headers={"Authorization": pexels_key}), limit=per_source))
            except Exception as exc:
                warnings.append(f"pexels: {exc}")
        elif src == "pexels":
            warnings.append("pexels: PEXELS_API_KEY not configured in environment or PhotoCraftData/.env.local")

    pixabay_key = _get_secret("PIXABAY_API_KEY", data_dir)
    if src in ("all", "pixabay") and want_photos:
        if pixabay_key:
            sources_queried.append("pixabay")
            try:
                url = f"https://pixabay.com/api/?key={urllib.parse.quote(pixabay_key)}&q={enc_q}&per_page={max(3, per_source)}&safesearch=true"
                items.extend(parse_pixabay_payload(getter(url), limit=per_source))
            except Exception as exc:
                warnings.append(f"pixabay: {exc}")
        elif src == "pixabay":
            warnings.append("pixabay: PIXABAY_API_KEY not configured in environment or PhotoCraftData/.env.local")

    return {
        "ok": True,
        "query": q,
        "category": cat,
        "source": src,
        "sources_queried": sources_queried,
        "total": len(items[:lim]),
        "results": items[:lim],
        "warnings": warnings,
    }


# --------------------------------------------------------------------------- safe download & cutout


def sanitize_asset_filename(name: str, default_ext: str = ".png") -> str:
    """Sanitize a user- or URL-supplied filename to prevent path traversal."""
    raw = str(name or "").replace("\\", "/").split("/")[-1].strip()
    raw = raw.replace("\x00", "")
    stem = Path(raw).stem if raw else "asset"
    ext = Path(raw).suffix.lower() if raw else ""
    if ext not in ALLOWED_ASSET_EXTS:
        ext = default_ext if default_ext.lower() in ALLOWED_ASSET_EXTS else ".png"
    clean_stem = SAFE_FILENAME_RE.sub("_", stem).strip("._-")[:64] or "asset"
    if clean_stem.lower() in WINDOWS_RESERVED:
        clean_stem = f"asset_{clean_stem}"
    return f"{clean_stem}{ext}"


def _ext_from_content_type(content_type: str) -> str:
    ct = (content_type or "").lower()
    if "svg" in ct:
        return ".svg"
    if "png" in ct:
        return ".png"
    if "webp" in ct:
        return ".webp"
    if "gif" in ct:
        return ".gif"
    if "jpeg" in ct or "jpg" in ct:
        return ".jpg"
    return ".png"


def download_or_resolve_asset(
    url_or_path: str,
    assets_dir: Path,
    root_dir: Path,
    http_download: Callable[..., tuple[bytes, str]] | None = None,
) -> dict[str, Any]:
    """Safely download an HTTP(S) asset into assets_library/ or resolve a local path inside root_dir."""
    raw = str(url_or_path or "").strip()
    if not raw:
        raise ValueError("url_or_path must be non-empty")

    assets_dir = Path(assets_dir).resolve()
    root_dir = Path(root_dir).resolve()
    assets_dir.mkdir(parents=True, exist_ok=True)

    if raw.lower().startswith(("http://", "https://")):
        downloader = http_download or default_http_download_bytes
        data, ctype = downloader(raw)
        url_name = Path(urllib.parse.urlparse(raw).path).name
        fallback_ext = _ext_from_content_type(ctype)
        safe_name = sanitize_asset_filename(url_name, default_ext=fallback_ext)
        digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:8]
        final_name = f"{Path(safe_name).stem}_{digest}{Path(safe_name).suffix}"
        dest = (assets_dir / final_name).resolve()
        try:
            dest.relative_to(assets_dir)
        except ValueError as exc:
            raise ValueError(f"Unsafe target filename resolved outside assets_library: {final_name}") from exc
        dest.write_bytes(data)
        return {
            "ok": True,
            "path": str(dest),
            "downloaded": True,
            "bytes": len(data),
            "source_url": raw,
            "format": dest.suffix.lstrip(".").lower(),
        }

    # Local path — strictly enforce containment within root_dir.
    candidate = Path(raw)
    if not candidate.is_absolute():
        candidate = root_dir / candidate
    resolved = candidate.resolve()
    try:
        resolved.relative_to(root_dir)
    except ValueError as exc:
        raise ValueError(f"Local asset path escapes PHOTOCRAFT_ROOT: {resolved}") from exc
    if not resolved.is_file():
        raise FileNotFoundError(f"Asset file not found: {resolved}")
    return {
        "ok": True,
        "path": str(resolved),
        "downloaded": False,
        "bytes": resolved.stat().st_size,
        "format": resolved.suffix.lstrip(".").lower(),
    }


def _create_onnx_session(model_path: Path) -> Any:
    """Create an onnxruntime session preferring DirectML on Windows, CPU everywhere else."""
    import onnxruntime as ort  # type: ignore

    available = set(ort.get_available_providers())
    providers: list[str] = []
    if "DmlExecutionProvider" in available:
        providers.append("DmlExecutionProvider")
    if "CPUExecutionProvider" in available or not providers:
        providers.append("CPUExecutionProvider")
    return ort.InferenceSession(str(model_path), providers=providers)


def try_isnet_cutout(
    input_path: Path,
    output_path: Path,
    model_path: Path | None = None,
) -> dict[str, Any]:
    """Attempt offline IS-Net background removal via onnxruntime. Falls back gracefully."""
    if model_path is None or not Path(model_path).is_file():
        return {"applied": False, "reason": "IS-Net ONNX model not found locally; keeping original asset"}
    if np is None:
        return {"applied": False, "reason": "numpy not installed; skipping IS-Net cutout"}
    try:
        session = _create_onnx_session(Path(model_path))
        with Image.open(input_path) as img:
            rgba = img.convert("RGBA")
            w, h = rgba.size
            inp_rgb = rgba.convert("RGB").resize((1024, 1024), Image.Resampling.BILINEAR)
            arr = np.asarray(inp_rgb, dtype=np.float32) / 255.0
            arr = (arr - 0.5) / 1.0
            arr = np.transpose(arr, (2, 0, 1))[None, ...]
            inp_name = session.get_inputs()[0].name
            pred = session.run(None, {inp_name: arr})[0][0, 0]
            pmin, pmax = float(pred.min()), float(pred.max())
            alpha = (pred - pmin) / max(1e-6, pmax - pmin)
            alpha_u8 = np.clip(alpha * 255.0, 0, 255).astype(np.uint8)
            mask_img = Image.fromarray(alpha_u8, mode="L").resize((w, h), Image.Resampling.BILINEAR)
            rgba.putalpha(mask_img)
            Path(output_path).parent.mkdir(parents=True, exist_ok=True)
            rgba.save(output_path, format="PNG")
            return {"applied": True, "path": str(output_path), "model": str(model_path)}
    except Exception as exc:
        return {"applied": False, "reason": f"IS-Net cutout failed ({exc}); keeping original asset"}


# --------------------------------------------------------------------------- object removal / inpaint


def fast_inpaint_image(image: Image.Image, mask: Image.Image, iterations: int = 8) -> Image.Image:
    """Lightweight masked object removal without PyTorch.

    Uses OpenCV TELEA when `cv2` + `numpy` are installed; otherwise uses a fast
    multi-pass PIL Gaussian-pyramid / diffused-fill blend over masked pixels.
    """
    rgb = image.convert("RGB")
    m = mask.convert("L")
    if m.size != rgb.size:
        m = m.resize(rgb.size, Image.Resampling.NEAREST)

    if cv2 is not None and np is not None:
        arr = np.asarray(rgb)
        m_arr = (np.asarray(m) > 127).astype(np.uint8) * 255
        if int(m_arr.sum()) == 0:
            return rgb.copy()
        res = cv2.inpaint(arr, m_arr, inpaintRadius=5, flags=cv2.INPAINT_TELEA)
        return Image.fromarray(res, mode="RGB")

    # Pure-PIL fallback: iteratively replace masked pixels with progressively blurred
    # surrounding pixels while pinning unmasked pixels intact each pass.
    w, h = rgb.size
    m_bin = m.point(lambda p: 255 if p > 127 else 0)
    if m_bin.getbbox() is None:
        return rgb.copy()

    # Seed masked region with mean color of unmasked border so blur doesn't bleed black/object.
    orig_px = list(rgb.get_flattened_data() if hasattr(rgb, "get_flattened_data") else rgb.getdata())
    mask_px = list(m_bin.get_flattened_data() if hasattr(m_bin, "get_flattened_data") else m_bin.getdata())
    sr = sg = sb = cnt = 0
    for (r, g, b), mv in zip(orig_px, mask_px):
        if mv == 0:
            sr += r
            sg += g
            sb += b
            cnt += 1
    fill_rgb = (sr // cnt, sg // cnt, sb // cnt) if cnt > 0 else (128, 128, 128)

    work = Image.new("RGB", (w, h), fill_rgb)
    inv_mask = m_bin.point(lambda p: 255 - p)
    work.paste(rgb, (0, 0), mask=inv_mask)

    max_radius = max(2, min(24, max(w, h) // 32))
    for i in range(max(1, iterations)):
        radius = max(1.0, max_radius * (1.0 - i / max(1, iterations)) + 1.0)
        blurred = work.filter(ImageFilter.GaussianBlur(radius=radius))
        work.paste(blurred, (0, 0), mask=m_bin)
        work.paste(rgb, (0, 0), mask=inv_mask)

    return work


def run_object_removal(
    image_path: Path,
    mask_path: Path,
    output_path: Path,
    mode: str = "auto",
    lama_model_path: Path | None = None,
) -> dict[str, Any]:
    """Remove a masked object using lama_fp32.onnx (zero PyTorch) or fast-inpaint fallback."""
    req_mode = str(mode or "auto").strip().lower()
    if req_mode not in ("auto", "lama-onnx", "fast-inpaint"):
        raise ValueError(f"Unsupported mode '{mode}'. Use 'auto', 'lama-onnx', or 'fast-inpaint'.")

    with Image.open(image_path) as img_open, Image.open(mask_path) as mask_open:
        rgb = img_open.convert("RGB")
        mask = mask_open.convert("L")
        if mask.size != rgb.size:
            mask = mask.resize(rgb.size, Image.Resampling.NEAREST)

        used_engine = "fast-inpaint-cv2" if (cv2 is not None and np is not None) else "fast-inpaint-pil"
        fallback_reason = ""

        if req_mode == "auto":
            # Do not load an optional AI model automatically.
            fallback_reason = "Using lightweight inpaint without AI model inference."

        if req_mode == "lama-onnx":
            model_ok = lama_model_path is not None and Path(lama_model_path).is_file()
            if model_ok and np is not None:
                try:
                    session = _create_onnx_session(Path(lama_model_path))
                    orig_w, orig_h = rgb.size
                    inp_img = rgb.resize((512, 512), Image.Resampling.BILINEAR)
                    inp_mask = mask.resize((512, 512), Image.Resampling.NEAREST)
                    img_arr = (np.asarray(inp_img, dtype=np.float32) / 255.0).transpose(2, 0, 1)[None, ...]
                    mask_arr = ((np.asarray(inp_mask, dtype=np.float32) > 127).astype(np.float32))[None, None, ...]
                    inputs = session.get_inputs()
                    feed = {inputs[0].name: img_arr, inputs[1].name: mask_arr}
                    pred = session.run(None, feed)[0][0].transpose(1, 2, 0)
                    if pred.shape != (512, 512, 3) or not np.isfinite(pred).all():
                        raise ValueError("Invalid LaMa output shape or values")
                    # The pinned fp32 ONNX port returns RGB values in 0..255.
                    pred_u8 = np.clip(pred, 0, 255).astype(np.uint8)
                    fill = Image.fromarray(pred_u8, mode="RGB").resize((orig_w, orig_h), Image.Resampling.BILINEAR)
                    # Never resample or replace pixels outside the requested binary mask.
                    out_img = Image.composite(fill, rgb, mask.point(lambda p: 255 if p > 127 else 0))
                    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
                    out_img.save(output_path, format="PNG")
                    return {
                        "ok": True,
                        "mode_requested": req_mode,
                        "engine_used": "lama-onnx",
                        "model_path": str(lama_model_path),
                        "output_path": str(output_path),
                        "size": [orig_w, orig_h],
                        "fallback_reason": "",
                    }
                except Exception as exc:
                    raise RuntimeError(f"LaMa ONNX inference failed: {exc}") from exc
            else:
                reason = "mobde3/models/lama_fp32.onnx not present locally" if not model_ok else "numpy not installed"
                raise RuntimeError(f"LaMa ONNX unavailable: {reason}")

        out_img = fast_inpaint_image(rgb, mask)
        Path(output_path).parent.mkdir(parents=True, exist_ok=True)
        out_img.save(output_path, format="PNG")
        return {
            "ok": True,
            "mode_requested": req_mode,
            "engine_used": used_engine,
            "model_path": str(lama_model_path) if lama_model_path else "",
            "output_path": str(output_path),
            "size": [out_img.size[0], out_img.size[1]],
            "fallback_reason": fallback_reason,
        }

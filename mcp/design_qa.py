"""Pure domain geometry, RTL fit, safe-zone snap, and checkpoint policies for Design QA.

Clean Architecture boundary:
- Owns immutable DTOs, narrow inward ports (RendererPort, SnapshotPort), and pure decision logic.
- Zero imports from mcp.server, sqlite3, subprocess, socket, requests, urllib, http, or qa_io.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from dataclasses import dataclass, field
from typing import Any, Protocol

ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
ARABIC_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]")
HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")

SAFE_ZONES: dict[str, dict[str, Any]] = {
    "ig_3_4": {"canvas": (1080, 1440), "margins": (0.10, 0.08, 0.12, 0.08)},
    "ig_4_5": {"canvas": (1080, 1350), "margins": (0.10, 0.08, 0.12, 0.08)},
    "reel_9_16": {"canvas": (1080, 1920), "margins": (0.14, 0.14, 0.22, 0.08)},
    "yt_16_9": {
        "canvas": (1280, 720),
        "margins": (0.09, 0.10, 0.18, 0.08),
        "avoid_rect_frac": (0.80, 0.82, 0.20, 0.18),
    },
}

MAX_OVERLAP_LAYERS = 256
MAX_FIT_PROBES = 512
MAX_INSTRUCTIONS_BYTES = 4096

DEFAULT_RULES: tuple[str, ...] = (
    "Run studio_preflight before design mutations or external research.",
    "Preserve 60/30/10 brand palette hierarchy across slides.",
    "Keep critical text and logos inside platform safe zones; avoid yt_16_9 timestamp.",
    "Set Arabic RTL direction='rtl' and language='ar' without reversing logical text.",
    "Call save_checkpoint before multi-step mutations and get_preview after edits.",
    "Prefer non-destructive layers and never play unsupported or fixture .atn files.",
)

DEFAULT_GOTCHAS: tuple[str, ...] = (
    "Never copy reference assets, layouts, or headlines verbatim.",
    "Do not silently substitute missing Arabic fonts.",
    "Edge-touching boxes have zero intersection area and are not overlaps.",
    "Headless one-shot CLI calls do not share live document state across calls.",
)

LayerId = str | int


@dataclass(frozen=True)
class Box:
    x: int
    y: int
    width: int
    height: int

    def to_list(self) -> list[int]:
        return [self.x, self.y, self.width, self.height]

    @property
    def right(self) -> int:
        return self.x + self.width

    @property
    def bottom(self) -> int:
        return self.y + self.height

    @property
    def area(self) -> int:
        return self.width * self.height


@dataclass(frozen=True)
class LayerInfo:
    layer_id: LayerId
    name: str
    visible: bool
    locked: bool
    is_background: bool
    is_group: bool
    bounds: Box | None
    kind: str = "layer"
    text: str = ""
    font: str = ""
    font_size: int = 0
    direction: str = ""
    language: str = ""
    has_effects: bool = False


@dataclass(frozen=True)
class OverlapPair:
    a: LayerId
    b: LayerId
    box: Box
    area: int


@dataclass(frozen=True)
class SnapshotReceipt:
    checkpoint_id: str
    path: str
    bytes: int
    sha256: str
    revision: str
    request_id: str = ""
    layer_fingerprint: str = ""


@dataclass
class EditChainState:
    """Tracks document revision, verified checkpoint binding, and active engine mode."""

    checkpoint_id: str = ""
    checkpoint_revision: str = ""
    checkpoint_fingerprint: str = ""
    engine_mode: str = ""
    applied_edits: int = 0
    verified_checkpoints: dict[str, tuple[str, str]] = field(default_factory=dict)

    def bind_checkpoint(self, receipt: SnapshotReceipt, layer_fingerprint: str, engine_mode: str = "") -> None:
        self.checkpoint_id = receipt.checkpoint_id
        self.checkpoint_revision = receipt.revision
        self.checkpoint_fingerprint = layer_fingerprint
        self.verified_checkpoints = {receipt.checkpoint_id: (receipt.revision, layer_fingerprint)}
        self.applied_edits = 0
        self.engine_mode = engine_mode

    def verify_for_apply(self, checkpoint_id: str, current_revision: str, engine_mode: str = "") -> tuple[bool, str, str]:
        if engine_mode and self.engine_mode and engine_mode != self.engine_mode:
            return False, "UNSUPPORTED", "Engine mode changed mid-chain; aborting mutation to protect state"
        if not checkpoint_id:
            return False, "CHECKPOINT_REQUIRED", "Save a verified checkpoint before applying mutations"
        bound = self.verified_checkpoints.get(checkpoint_id)
        if bound is None:
            return False, "CHECKPOINT_REQUIRED", f"Checkpoint '{checkpoint_id}' is not verified for this document"
        if self.checkpoint_revision != current_revision:
            return False, "CHECKPOINT_REQUIRED", "Document revision changed since checkpoint was saved"
        if engine_mode and not self.engine_mode:
            self.engine_mode = engine_mode
        return True, "", ""

    def record_edit(self, new_revision: str = "") -> None:
        self.applied_edits += 1
        if new_revision:
            self.checkpoint_revision = new_revision


class RendererPort(Protocol):
    """Narrow inward port for engine inspection, isolated measurement, and mutation."""

    def get_document_state(self) -> dict[str, Any]: ...
    def list_layers(self) -> list[LayerInfo]: ...
    def list_available_fonts(self) -> list[str]: ...
    def measure_text_bounds(
        self,
        layer: LayerInfo,
        size_px: int,
        direction: str,
        language: str,
    ) -> Box | None: ...
    def move_layer(self, layer_id: LayerId, dx: int, dy: int) -> dict[str, Any]: ...
    def set_text_size(
        self,
        layer_id: LayerId,
        size_px: int,
        direction: str,
        language: str,
    ) -> dict[str, Any]: ...


class SnapshotPort(Protocol):
    """Narrow inward port for crash-safe checkpoint persistence and restore."""

    def save_snapshot(
        self,
        request_id: str,
        project_slug: str,
        name: str,
        revision: str,
        layer_fingerprint: str,
    ) -> SnapshotReceipt: ...
    def get_verified_checkpoint(self, checkpoint_id: str) -> SnapshotReceipt | None: ...
    def restore_checkpoint(self, checkpoint_id: str) -> dict[str, Any]: ...


def make_domain_error(
    code: str,
    message: str,
    suggested_next_tool: str | None = None,
) -> dict[str, Any]:
    clean = re.sub(r"[\x00-\x1f\x7f]", " ", str(message or "")).strip()[:240]
    return {
        "ok": False,
        "code": code,
        "message": clean,
        "suggested_next_tool": suggested_next_tool,
    }


def is_valid_id(value: Any) -> bool:
    return isinstance(value, str) and bool(ID_RE.match(value))


def is_valid_layer_id(value: Any) -> bool:
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return value > 0
    if isinstance(value, str):
        return bool(ID_RE.match(value))
    return False


def parse_box(raw: Any) -> Box | None:
    if not isinstance(raw, (list, tuple)) or len(raw) != 4:
        return None
    vals: list[int] = []
    for item in raw:
        if isinstance(item, bool) or not isinstance(item, (int, float)):
            return None
        if not math.isfinite(item) or int(item) != item:
            return None
        vals.append(int(item))
    x, y, w, h = vals
    if w <= 0 or h <= 0:
        return None
    return Box(x=x, y=y, width=w, height=h)


def intersect_boxes(a: Box, b: Box) -> Box | None:
    x1 = max(a.x, b.x)
    y1 = max(a.y, b.y)
    x2 = min(a.right, b.right)
    y2 = min(a.bottom, b.bottom)
    w = x2 - x1
    h = y2 - y1
    if w <= 0 or h <= 0:
        return None
    return Box(x=x1, y=y1, width=w, height=h)


def _contains_box(outer: Box, inner: Box) -> bool:
    return (
        inner.x >= outer.x
        and inner.y >= outer.y
        and inner.right <= outer.right
        and inner.bottom <= outer.bottom
    )


def compute_safe_region(zone_name: str, canvas_w: int, canvas_h: int) -> tuple[Box, list[Box]]:
    if zone_name not in SAFE_ZONES:
        raise ValueError(f"Unknown zone '{zone_name}'")
    if canvas_w <= 0 or canvas_h <= 0:
        raise ValueError("Canvas dimensions must be positive")
    zone = SAFE_ZONES[zone_name]
    mt, mr, mb, ml = zone["margins"]
    x = int(round(canvas_w * ml))
    y = int(round(canvas_h * mt))
    w = int(round(canvas_w * (1.0 - ml - mr)))
    h = int(round(canvas_h * (1.0 - mt - mb)))
    canvas_box = Box(0, 0, canvas_w, canvas_h)
    raw_safe = Box(x, y, max(1, w), max(1, h))
    clipped = intersect_boxes(raw_safe, canvas_box)
    if clipped is None or clipped.width < 16 or clipped.height < 16:
        raise ValueError("Safe region is too small for the canvas")
    avoid: list[Box] = []
    if "avoid_rect_frac" in zone:
        fx, fy, fw, fh = zone["avoid_rect_frac"]
        ax = int(round(canvas_w * fx))
        ay = int(round(canvas_h * fy))
        aw = int(round(canvas_w * fw))
        ah = int(round(canvas_h * fh))
        if aw > 0 and ah > 0:
            avoid_box = intersect_boxes(Box(ax, ay, aw, ah), canvas_box)
            if avoid_box is not None:
                avoid.append(avoid_box)
    return clipped, avoid


def has_arabic(text: str) -> bool:
    return bool(ARABIC_RE.search(text or ""))


def chain_fingerprint(renderer: RendererPort, layers: list[LayerInfo]) -> str:
    shared = getattr(renderer, "base_layers", None)
    return compute_layer_fingerprint(shared if shared is not None else layers)


def compute_layer_fingerprint(layers: list[LayerInfo]) -> str:
    """Compute a deterministic SHA-256 fingerprint of layer structure, bounds, and typography."""
    rows = []
    for ly in sorted(layers, key=lambda item: str(item.layer_id)):
        rows.append(
            {
                "id": str(ly.layer_id),
                "name": ly.name,
                "visible": bool(ly.visible),
                "locked": bool(ly.locked),
                "is_background": bool(ly.is_background),
                "is_group": bool(ly.is_group),
                "kind": ly.kind,
                "bounds": ly.bounds.to_list() if ly.bounds is not None else None,
                "text": ly.text,
                "font": ly.font,
                "font_size": int(ly.font_size),
                "direction": ly.direction,
                "language": ly.language,
                "has_effects": bool(ly.has_effects),
            }
        )
    encoded = json.dumps(rows, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _extract_canvas_and_revision(state: dict[str, Any]) -> tuple[int, int, str, str] | None:
    if not isinstance(state, dict) or not state.get("has_document", True):
        return None
    w = state.get("width")
    h = state.get("height")
    if isinstance(w, bool) or isinstance(h, bool) or not isinstance(w, int) or not isinstance(h, int):
        return None
    if w <= 0 or h <= 0:
        return None
    rev = str(state.get("revision") or "rev-0")
    mode = str(state.get("engine_mode") or "")
    return w, h, rev, mode


def _find_layer_unique(layers: list[LayerInfo], layer_id: LayerId) -> tuple[LayerInfo | None, str]:
    matches = [ly for ly in layers if ly.layer_id == layer_id and type(ly.layer_id) is type(layer_id)]
    if not matches:
        # Also allow matching str/int only if uniquely unambiguous when callers serialize IDs
        alt = [ly for ly in layers if str(ly.layer_id) == str(layer_id)]
        if len(alt) == 1:
            return alt[0], ""
        if len(alt) > 1:
            return None, "ambiguous"
        return None, "missing"
    if len(matches) > 1:
        return None, "ambiguous"
    return matches[0], ""


def _overlaps_any(box: Box, exclusions: list[Box]) -> bool:
    for ex in exclusions:
        if intersect_boxes(box, ex) is not None:
            return True
    return False


def studio_get_instructions(
    args: dict[str, Any] | None = None,
    *,
    brand_profiles: dict[str, Any] | None = None,
    lessons_summary: str = "",
    references: list[str] | None = None,
) -> dict[str, Any]:
    """Build a bounded <= 4096 UTF-8 byte studio instruction primer."""
    params = args if isinstance(args, dict) else {}
    profile_key = str(params.get("brand_profile") or "default_dark").strip()
    zone_name = str(params.get("zone") or "ig_4_5").strip()

    if not is_valid_id(profile_key):
        return make_domain_error("INVALID_INPUT", "Invalid brand_profile identifier", None)
    if zone_name not in SAFE_ZONES:
        return make_domain_error("INVALID_INPUT", f"Unknown safe zone '{zone_name}'", None)

    profiles = brand_profiles or {}
    if profiles and profile_key not in profiles:
        return make_domain_error("INVALID_INPUT", f"Unknown brand_profile '{profile_key}'", None)
    prof = profiles.get(profile_key, {}) if isinstance(profiles.get(profile_key), dict) else {}

    palette_raw = [
        prof.get("canvas_background", "#0F172A"),
        prof.get("primary_text", "#F8FAFC"),
        prof.get("secondary_text", "#CBD5E1"),
        prof.get("accent", "#38BDF8"),
    ]
    palette = [str(c).upper() for c in palette_raw if isinstance(c, str) and HEX_RE.match(c.strip())]
    if not palette:
        palette = ["#0F172A", "#F8FAFC", "#CBD5E1", "#38BDF8"]

    fonts_list: list[str] = []
    for fkey in ("arabic_font", "latin_font"):
        fval = str(prof.get(fkey) or "").strip()
        if fval and fval not in fonts_list:
            fonts_list.append(fval)
    if not fonts_list:
        fonts_list = ["IBM Plex Sans Arabic"]

    zone_info = SAFE_ZONES[zone_name]
    cw, ch = zone_info["canvas"]
    rules = list(DEFAULT_RULES) + [f"Active profile '{profile_key}', target zone '{zone_name}' ({cw}x{ch})."]
    gotchas = list(DEFAULT_GOTCHAS)
    if lessons_summary:
        for line in lessons_summary.splitlines():
            clean = line.strip(" -*\t")
            if clean:
                gotchas.append(clean[:180])
                if len(gotchas) >= 12:
                    break

    refs = [str(r)[:180] for r in (references or ["skills/photocraft-studio/SKILL.md", "studio-brain/DESIGNER_AGENT.md"]) if str(r).strip()]

    payload: dict[str, Any] = {
        "ok": True,
        "rules": rules,
        "gotchas": gotchas,
        "palette": palette,
        "fonts": fonts_list,
        "references": refs,
    }

    # Deterministically trim to stay strictly <= 4096 UTF-8 bytes.
    def _size() -> int:
        return len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))

    while _size() > MAX_INSTRUCTIONS_BYTES and len(payload["gotchas"]) > 1:
        payload["gotchas"].pop()
    while _size() > MAX_INSTRUCTIONS_BYTES and len(payload["references"]) > 0:
        payload["references"].pop()
    while _size() > MAX_INSTRUCTIONS_BYTES and len(payload["rules"]) > 1:
        payload["rules"].pop()
    if _size() > MAX_INSTRUCTIONS_BYTES:
        payload["gotchas"] = [g[:80] for g in payload["gotchas"][:1]]
        payload["rules"] = [r[:80] for r in payload["rules"][:1]]
    return payload


def detect_overlaps(args: dict[str, Any] | None, renderer: RendererPort) -> dict[str, Any]:
    """Enumerate positive-area intersections of visible leaf layer bounds including effects."""
    params = args if isinstance(args, dict) else {}
    ignore_raw = params.get("ignore_ids", [])
    if not isinstance(ignore_raw, list) or not all(is_valid_layer_id(item) for item in ignore_raw):
        return make_domain_error("INVALID_INPUT", "ignore_ids must be a list of valid layer IDs", None)
    ignore_set = {str(item) for item in ignore_raw}

    min_area = params.get("min_area", 1)
    if isinstance(min_area, bool) or not isinstance(min_area, int) or min_area < 1:
        return make_domain_error("INVALID_INPUT", "min_area must be an integer >= 1", None)

    state = renderer.get_document_state()
    if _extract_canvas_and_revision(state) is None:
        return make_domain_error("NO_DOCUMENT", "Open a document before detecting overlaps", "open_file")

    all_layers = renderer.list_layers()
    visible_leaves = [
        ly for ly in all_layers
        if ly.visible and not ly.is_group and not ly.is_background and str(ly.layer_id) not in ignore_set
    ]
    if len(visible_leaves) > MAX_OVERLAP_LAYERS:
        return make_domain_error(
            "INVALID_INPUT",
            f"Too many visible layers ({len(visible_leaves)}); maximum supported is {MAX_OVERLAP_LAYERS}",
            None,
        )
    for ly in visible_leaves:
        if ly.bounds is None:
            return make_domain_error("UNSUPPORTED", f"Layer '{ly.layer_id}' is missing bounds", None)

    pairs: list[OverlapPair] = []
    n = len(visible_leaves)
    for i in range(n):
        la = visible_leaves[i]
        assert la.bounds is not None
        for j in range(i + 1, n):
            lb = visible_leaves[j]
            assert lb.bounds is not None
            inter = intersect_boxes(la.bounds, lb.bounds)
            if inter is not None and inter.area >= min_area:
                a_id, b_id = (la.layer_id, lb.layer_id) if str(la.layer_id) <= str(lb.layer_id) else (lb.layer_id, la.layer_id)
                pairs.append(OverlapPair(a=a_id, b=b_id, box=inter, area=inter.area))

    pairs.sort(key=lambda p: (str(p.a), str(p.b)))
    return {
        "ok": True,
        "pairs": [
            {"a": p.a, "b": p.b, "box": p.box.to_list(), "area": p.area}
            for p in pairs
        ],
    }


def _find_best_snap_position(before: Box, safe_box: Box, avoid_boxes: list[Box]) -> tuple[int, int] | None:
    if before.width > safe_box.width or before.height > safe_box.height:
        return None

    def _clamp(x: int, y: int) -> tuple[int, int]:
        cx = min(max(x, safe_box.x), safe_box.right - before.width)
        cy = min(max(y, safe_box.y), safe_box.bottom - before.height)
        return cx, cy

    candidates: set[tuple[int, int]] = set()
    base_x, base_y = _clamp(before.x, before.y)
    candidates.add((base_x, base_y))

    for ex in avoid_boxes:
        candidates.add(_clamp(ex.x - before.width, before.y))
        candidates.add(_clamp(ex.right, before.y))
        candidates.add(_clamp(before.x, ex.y - before.height))
        candidates.add(_clamp(before.x, ex.bottom))
        candidates.add(_clamp(ex.x - before.width, base_y))
        candidates.add(_clamp(base_x, ex.y - before.height))

    # Include safe-box corners as bounded fallbacks.
    candidates.add((safe_box.x, safe_box.y))
    candidates.add((safe_box.right - before.width, safe_box.y))
    candidates.add((safe_box.x, safe_box.bottom - before.height))

    valid: list[tuple[int, int, int]] = []
    for cx, cy in candidates:
        placed = Box(cx, cy, before.width, before.height)
        if _contains_box(safe_box, placed) and not _overlaps_any(placed, avoid_boxes):
            dx = cx - before.x
            dy = cy - before.y
            valid.append((dx * dx + dy * dy, cy, cx))

    if not valid:
        return None
    valid.sort()
    _, best_y, best_x = valid[0]
    return best_x, best_y


def snap_to_safe_area(
    args: dict[str, Any] | None,
    renderer: RendererPort,
    snapshot_port: SnapshotPort | None = None,
    edit_chain: EditChainState | None = None,
) -> dict[str, Any]:
    """Project a layer into a platform safe region while avoiding exclusion rects. Never resizes."""
    params = args if isinstance(args, dict) else {}
    layer_id = params.get("layer_id")
    zone_name = params.get("zone")
    apply_flag = params.get("apply", False)
    checkpoint_id = str(params.get("checkpoint_id") or "")

    if not is_valid_layer_id(layer_id):
        return make_domain_error("INVALID_INPUT", "Invalid layer_id", None)
    if not isinstance(zone_name, str) or zone_name not in SAFE_ZONES:
        return make_domain_error("INVALID_INPUT", f"Unknown safe zone '{zone_name}'", None)
    if not isinstance(apply_flag, bool):
        return make_domain_error("INVALID_INPUT", "apply must be a boolean", None)
    if checkpoint_id and not is_valid_id(checkpoint_id):
        return make_domain_error("INVALID_INPUT", "Invalid checkpoint_id", None)

    state = renderer.get_document_state()
    ctx = _extract_canvas_and_revision(state)
    if ctx is None:
        return make_domain_error("NO_DOCUMENT", "Open a document before snapping layers", "open_file")
    canvas_w, canvas_h, revision, engine_mode = ctx

    try:
        safe_box, avoid_boxes = compute_safe_region(zone_name, canvas_w, canvas_h)
    except ValueError as exc:
        return make_domain_error("INVALID_INPUT", str(exc), None)

    layers = renderer.list_layers()
    target, find_err = _find_layer_unique(layers, layer_id)
    if target is None:
        msg = f"Ambiguous layer_id '{layer_id}'" if find_err == "ambiguous" else f"Layer '{layer_id}' not found"
        return make_domain_error("LAYER_NOT_FOUND", msg, None)
    if target.locked:
        return make_domain_error("DENIED", f"Layer '{layer_id}' is locked", None)
    if target.bounds is None:
        return make_domain_error("UNSUPPORTED", f"Layer '{layer_id}' has no measurable bounds", None)

    before = target.bounds
    best = _find_best_snap_position(before, safe_box, avoid_boxes)
    if best is None:
        return make_domain_error("NO_FIT", f"Layer '{layer_id}' cannot fit inside '{zone_name}' safe region without resizing", None)

    after_x, after_y = best
    dx = after_x - before.x
    dy = after_y - before.y
    after = Box(after_x, after_y, before.width, before.height)

    if not apply_flag:
        return {
            "ok": True,
            "before": before.to_list(),
            "after": after.to_list(),
            "dx": dx,
            "dy": dy,
            "applied": False,
        }

    # Apply requires verified checkpoint and consistent engine mode.
    if engine_mode.startswith("headless"):
        return make_domain_error("UNSUPPORTED", "Headless apply requires an isolated transaction", None)
    if edit_chain is not None:
        if not checkpoint_id or snapshot_port is None or snapshot_port.get_verified_checkpoint(checkpoint_id) is None:
            return make_domain_error("CHECKPOINT_REQUIRED", "Snapshot integrity check failed", "save_checkpoint")
        if chain_fingerprint(renderer, layers) != edit_chain.checkpoint_fingerprint:
            return make_domain_error("CHECKPOINT_REQUIRED", "Layer state changed outside this edit chain", "save_checkpoint")
        ok_chk, err_code, err_msg = edit_chain.verify_for_apply(checkpoint_id, revision, engine_mode)
        if not ok_chk:
            return make_domain_error(err_code, err_msg, "save_checkpoint" if err_code == "CHECKPOINT_REQUIRED" else None)
    else:
        if not checkpoint_id or snapshot_port is None or snapshot_port.get_verified_checkpoint(checkpoint_id) is None:
            return make_domain_error("CHECKPOINT_REQUIRED", "Verified checkpoint is required before apply=true", "save_checkpoint")

    if dx != 0 or dy != 0:
        try:
            res = renderer.move_layer(target.layer_id, dx, dy)
            if not isinstance(res, dict) or res.get("ok") is not True:
                raise RuntimeError(str((res or {}).get("message") or "move_layer failed"))
        except Exception as exc:
            if snapshot_port is not None and checkpoint_id:
                try:
                    restore_res = snapshot_port.restore_checkpoint(checkpoint_id)
                    if not isinstance(restore_res, dict) or not restore_res.get("ok"):
                        return make_domain_error("RESTORE_FAILED", f"Move failed and restore failed: {exc}", None)
                except Exception:
                    return make_domain_error("RESTORE_FAILED", f"Move failed and restore raised: {exc}", None)
            return make_domain_error("INTERNAL", f"Snap failed without partial commit: {exc}", None)

        if edit_chain is not None:
            new_state = renderer.get_document_state()
            edit_chain.record_edit(str(new_state.get("revision") or revision))
            edit_chain.checkpoint_fingerprint = chain_fingerprint(renderer, renderer.list_layers())

    return {
        "ok": True,
        "before": before.to_list(),
        "after": after.to_list(),
        "dx": dx,
        "dy": dy,
        "applied": True,
    }


def _text_fits_target(measured: Box, target: Box, avoid_boxes: list[Box]) -> bool:
    if measured.width > target.width or measured.height > target.height:
        return False
    # If renderer returns placed coordinates inside canvas, verify avoid_boxes too.
    placed = Box(max(target.x, measured.x), max(target.y, measured.y), measured.width, measured.height)
    if _contains_box(target, placed) and _overlaps_any(placed, avoid_boxes):
        return False
    return True


def fit_text_to_box(
    args: dict[str, Any] | None,
    renderer: RendererPort,
    snapshot_port: SnapshotPort | None = None,
    edit_chain: EditChainState | None = None,
) -> dict[str, Any]:
    """Find largest font size fitting shaped text + effects inside box intersected with safe region."""
    params = args if isinstance(args, dict) else {}
    layer_id = params.get("layer_id")
    raw_box = params.get("box")
    zone_name = params.get("zone")
    min_px = params.get("min_px", 8)
    apply_flag = params.get("apply", False)
    checkpoint_id = str(params.get("checkpoint_id") or "")

    if not is_valid_layer_id(layer_id):
        return make_domain_error("INVALID_INPUT", "Invalid layer_id", None)
    req_box = parse_box(raw_box)
    if req_box is None:
        return make_domain_error("INVALID_INPUT", "box must be [x,y,width,height] finite integers with positive dimensions", None)
    if not isinstance(zone_name, str) or zone_name not in SAFE_ZONES:
        return make_domain_error("INVALID_INPUT", f"Unknown safe zone '{zone_name}'", None)
    if isinstance(min_px, bool) or not isinstance(min_px, int) or min_px < 1:
        return make_domain_error("INVALID_INPUT", "min_px must be a positive integer", None)
    if not isinstance(apply_flag, bool):
        return make_domain_error("INVALID_INPUT", "apply must be a boolean", None)
    if checkpoint_id and not is_valid_id(checkpoint_id):
        return make_domain_error("INVALID_INPUT", "Invalid checkpoint_id", None)

    state = renderer.get_document_state()
    ctx = _extract_canvas_and_revision(state)
    if ctx is None:
        return make_domain_error("NO_DOCUMENT", "Open a document before fitting text", "open_file")
    canvas_w, canvas_h, revision, engine_mode = ctx

    try:
        safe_box, avoid_boxes = compute_safe_region(zone_name, canvas_w, canvas_h)
    except ValueError as exc:
        return make_domain_error("INVALID_INPUT", str(exc), None)

    target_box = intersect_boxes(req_box, safe_box)
    if target_box is None:
        return make_domain_error("NO_FIT", f"Requested box does not intersect safe zone '{zone_name}'", None)

    layers = renderer.list_layers()
    target_layer, find_err = _find_layer_unique(layers, layer_id)
    if target_layer is None:
        msg = f"Ambiguous layer_id '{layer_id}'" if find_err == "ambiguous" else f"Layer '{layer_id}' not found"
        return make_domain_error("LAYER_NOT_FOUND", msg, None)
    if target_layer.locked:
        return make_domain_error("DENIED", f"Layer '{layer_id}' is locked", None)

    # No silent font substitution.
    if target_layer.font:
        available_fonts = renderer.list_available_fonts()
        avail_norm = {f.strip().lower() for f in available_fonts if isinstance(f, str)}
        if not avail_norm or target_layer.font.strip().lower() not in avail_norm:
            return make_domain_error(
                "FONT_MISSING",
                f"Required font '{target_layer.font}' is not installed",
                "search_fonts",
            )

    # Preserve logical text; determine RTL/LTR without reordering.
    is_ar = has_arabic(target_layer.text)
    direction = "rtl" if is_ar else (target_layer.direction if target_layer.direction in ("rtl", "ltr") else "ltr")
    language = "ar" if is_ar else (target_layer.language or "en")

    start_px = int(target_layer.font_size)
    if start_px < min_px:
        return make_domain_error("NO_FIT", "Starting font size is smaller than min_px", None)

    best_px: int | None = None
    best_bounds: Box | None = None
    probes = 0

    if (start_px - min_px + 1) <= MAX_FIT_PROBES:
        for size_px in range(start_px, min_px - 1, -1):
            probes += 1
            measured = renderer.measure_text_bounds(target_layer, size_px, direction, language)
            if measured is None:
                return make_domain_error("UNSUPPORTED", "Isolated shaped text measurement is unavailable", None)
            if _text_fits_target(measured, target_box, avoid_boxes):
                best_px = size_px
                best_bounds = measured
                break
    else:
        lo, hi = min_px, start_px
        while lo <= hi and probes < MAX_FIT_PROBES:
            mid = (lo + hi) // 2
            probes += 1
            measured = renderer.measure_text_bounds(target_layer, mid, direction, language)
            if measured is None:
                return make_domain_error("UNSUPPORTED", "Isolated shaped text measurement is unavailable", None)
            if _text_fits_target(measured, target_box, avoid_boxes):
                best_px = mid
                best_bounds = measured
                lo = mid + 1
            else:
                hi = mid - 1

    if best_px is None or best_bounds is None:
        return make_domain_error("NO_FIT", f"Text cannot fit inside box at >= {min_px}px without clipping", None)

    if not apply_flag:
        return {
            "ok": True,
            "size_px": best_px,
            "bounds": best_bounds.to_list(),
            "direction": direction,
            "language": language,
            "applied": False,
        }

    if engine_mode.startswith("headless"):
        return make_domain_error("UNSUPPORTED", "Headless apply requires an isolated transaction", None)
    if edit_chain is not None:
        if not checkpoint_id or snapshot_port is None or snapshot_port.get_verified_checkpoint(checkpoint_id) is None:
            return make_domain_error("CHECKPOINT_REQUIRED", "Snapshot integrity check failed", "save_checkpoint")
        if chain_fingerprint(renderer, layers) != edit_chain.checkpoint_fingerprint:
            return make_domain_error("CHECKPOINT_REQUIRED", "Layer state changed outside this edit chain", "save_checkpoint")
        ok_chk, err_code, err_msg = edit_chain.verify_for_apply(checkpoint_id, revision, engine_mode)
        if not ok_chk:
            return make_domain_error(err_code, err_msg, "save_checkpoint" if err_code == "CHECKPOINT_REQUIRED" else None)
    else:
        if not checkpoint_id or snapshot_port is None or snapshot_port.get_verified_checkpoint(checkpoint_id) is None:
            return make_domain_error("CHECKPOINT_REQUIRED", "Verified checkpoint is required before apply=true", "save_checkpoint")

    try:
        res = renderer.set_text_size(target_layer.layer_id, best_px, direction, language)
        if not isinstance(res, dict) or res.get("ok") is not True:
            raise RuntimeError(str((res or {}).get("message") or "set_text_size failed"))
    except Exception as exc:
        if snapshot_port is not None and checkpoint_id:
            try:
                restore_res = snapshot_port.restore_checkpoint(checkpoint_id)
                if not isinstance(restore_res, dict) or not restore_res.get("ok"):
                    return make_domain_error("RESTORE_FAILED", f"Text fit failed and restore failed: {exc}", None)
            except Exception:
                return make_domain_error("RESTORE_FAILED", f"Text fit failed and restore raised: {exc}", None)
        return make_domain_error("INTERNAL", f"Text fit failed without partial commit: {exc}", None)

    if edit_chain is not None:
        new_state = renderer.get_document_state()
        edit_chain.record_edit(str(new_state.get("revision") or revision))
        edit_chain.checkpoint_fingerprint = chain_fingerprint(renderer, renderer.list_layers())

    return {
        "ok": True,
        "size_px": best_px,
        "bounds": best_bounds.to_list(),
        "direction": direction,
        "language": language,
        "applied": True,
    }


def save_checkpoint(
    args: dict[str, Any] | None,
    renderer: RendererPort,
    snapshot_port: SnapshotPort,
    edit_chain: EditChainState | None = None,
) -> dict[str, Any]:
    """Validate document state and persist a verified crash-safe checkpoint via SnapshotPort."""
    params = args if isinstance(args, dict) else {}
    request_id = params.get("request_id")
    project_slug = params.get("project_slug")
    name = params.get("name")

    if not is_valid_id(request_id):
        return make_domain_error("INVALID_INPUT", "Invalid request_id", None)
    if not is_valid_id(project_slug):
        return make_domain_error("INVALID_INPUT", "Invalid project_slug", None)
    if not is_valid_id(name):
        return make_domain_error("INVALID_INPUT", "Invalid checkpoint name", None)

    state = renderer.get_document_state()
    ctx = _extract_canvas_and_revision(state)
    if ctx is None:
        return make_domain_error("NO_DOCUMENT", "Open a document before saving a checkpoint", "open_file")
    _, _, revision, engine_mode = ctx

    layers = renderer.list_layers()
    fingerprint = compute_layer_fingerprint(layers)

    try:
        receipt = snapshot_port.save_snapshot(
            request_id=request_id,
            project_slug=project_slug,
            name=name,
            revision=revision,
            layer_fingerprint=fingerprint,
        )
    except ValueError as exc:
        msg = str(exc)
        if "CONFLICT" in msg.upper():
            return make_domain_error("CONFLICT", msg, None)
        return make_domain_error("INVALID_INPUT", msg, None)
    except NotImplementedError as exc:
        return make_domain_error("UNSUPPORTED", str(exc) or "Crash-safe checkpoint guarantees unavailable", None)
    except Exception as exc:
        return make_domain_error("INTERNAL", f"Checkpoint save failed: {exc}", None)

    if edit_chain is not None:
        edit_chain.bind_checkpoint(receipt, fingerprint, engine_mode)

    return {
        "ok": True,
        "checkpoint_id": receipt.checkpoint_id,
        "path": receipt.path,
        "bytes": receipt.bytes,
        "sha256": receipt.sha256,
        "revision": receipt.revision,
    }


def restore_verified_checkpoint(
    checkpoint_id: str,
    snapshot_port: SnapshotPort,
    edit_chain: EditChainState | None = None,
) -> dict[str, Any]:
    """Restore a previously verified checkpoint and fail explicitly with RESTORE_FAILED on error."""
    if not is_valid_id(checkpoint_id):
        return make_domain_error("INVALID_INPUT", "Invalid checkpoint_id", None)
    receipt = snapshot_port.get_verified_checkpoint(checkpoint_id)
    if receipt is None:
        return make_domain_error("CHECKPOINT_REQUIRED", f"Verified checkpoint '{checkpoint_id}' not found", "save_checkpoint")
    try:
        res = snapshot_port.restore_checkpoint(checkpoint_id)
        if not isinstance(res, dict) or not res.get("ok"):
            return make_domain_error("RESTORE_FAILED", f"Could not restore checkpoint '{checkpoint_id}'", None)
    except Exception as exc:
        return make_domain_error("RESTORE_FAILED", f"Restore failed: {exc}", None)
    if edit_chain is not None:
        edit_chain.applied_edits = 0
        edit_chain.checkpoint_revision = receipt.revision
    return res


def guard_action_digest(by_file, by_sha, name_key, digest, in_managed_dir):
    """Authorize the content identity and reviewed compatibility of a managed action."""
    row = by_file.get(name_key) if name_key else None
    if row is None:
        row = by_sha.get(digest)

    if in_managed_dir and row is None:
        return make_domain_error(
            "DENIED",
            f"Unlisted managed action '{name_key}' is not in actions/MANIFEST.json",
            "run_action",
        )
    if row is None:
        return None

    expected_sha = str(row.get("sha256", "")).lower()
    if expected_sha != digest:
        return make_domain_error(
            "DENIED",
            f"Managed action '{row.get('file')}' failed SHA-256 integrity verification",
            None,
        )
    status = str(row.get("status", ""))
    if status != "verified-load":
        reason = str(row.get("reason") or f"status={status}")
        return make_domain_error(
            "UNSUPPORTED",
            f"Managed action '{row.get('file')}' cannot be loaded/played ({status}): {reason}",
            None,
        )
    return None


def guard_playback(by_file, action_name, set_name, actions_library):
    """Check managed action aliases before either MCP dispatch path."""
    blocked_stems: dict[str, dict[str, Any]] = {}
    for fn, row in by_file.items():
        if str(row.get("status", "")) != "verified-load":
            stem = fn.rsplit(".", 1)[0].lower()
            blocked_stems[stem] = row
            blocked_stems[stem.replace("-", " ")] = row
            blocked_stems[fn] = row

    candidate_sets: list[str] = []
    if set_name:
        candidate_sets.append(set_name.strip().lower())
    if isinstance(action_name, str) and action_name.strip():
        candidate_sets.append(action_name.strip().lower())

    if isinstance(actions_library, dict) and isinstance(actions_library.get("actions"), list):
        actions_list = actions_library["actions"]
        if isinstance(action_name, int) and 0 <= action_name < len(actions_list):
            entry = actions_list[action_name]
            if isinstance(entry, dict):
                if entry.get("set"):
                    candidate_sets.append(str(entry["set"]).strip().lower())
                if entry.get("name"):
                    candidate_sets.append(str(entry["name"]).strip().lower())
        elif isinstance(action_name, str):
            for entry in actions_list:
                if isinstance(entry, dict) and str(entry.get("name", "")) == action_name:
                    if not set_name or str(entry.get("set", "")) == set_name:
                        if entry.get("set"):
                            candidate_sets.append(str(entry["set"]).strip().lower())

    for cand in candidate_sets:
        if cand in blocked_stems:
            row = blocked_stems[cand]
            return make_domain_error(
                "UNSUPPORTED",
                f"Blocked playback for managed {row.get('status')} action '{row.get('file')}'",
                None,
            )
    return None

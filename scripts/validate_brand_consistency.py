#!/usr/bin/env python3
"""Deterministic 5-rule brand consistency validator CLI.

Validates deck JSON evidence against studio-brain/brand_profiles.json and
mcp/design_qa.py safe zone rules without writing any files.

Exit codes:
  0: Clean deck (no violations)
  1: One or more brand rule violations found
  2: Invalid input, missing evidence, or unknown profile/zone
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
PROFILES_PATH = REPO_ROOT / "studio-brain" / "brand_profiles.json"

MCP_DIR = REPO_ROOT / "mcp"
if str(MCP_DIR) not in sys.path:
    sys.path.insert(0, str(MCP_DIR))

import design_qa  # noqa: E402

HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
ANCHOR_KEYS = ("left", "logo_x", "logo_y", "number_y", "footer_y")
PALETTE_TARGETS = (0.60, 0.30, 0.10)
PALETTE_TOLERANCE = 0.05
ANCHOR_TOLERANCE_PX = 2


def _parse_strict_json(raw: str) -> Any:
    def _no_dup(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for k, v in pairs:
            if k in out:
                raise ValueError(f"Duplicate JSON key: {k!r}")
            out[k] = v
        return out

    def _no_nonfinite(token: str) -> Any:
        raise ValueError(f"Non-finite number not allowed: {token}")

    return json.loads(raw, object_pairs_hook=_no_dup, parse_constant=_no_nonfinite)


def _is_pos_int(val: Any) -> bool:
    return not isinstance(val, bool) and isinstance(val, int) and val > 0


def _is_int(val: Any) -> bool:
    return not isinstance(val, bool) and isinstance(val, int)


def _normalize_font_family(name: str) -> str:
    return re.sub(r"\s+", " ", name.strip()).lower()


def _resolve_root_relative(path_str: str) -> Path:
    if not path_str or "\\" in path_str:
        raise ValueError("Input path must be a non-empty root-relative POSIX path")
    p = Path(path_str)
    if p.is_absolute():
        raise ValueError("Input path must be root-relative, not absolute")
    resolved = (REPO_ROOT / p).resolve()
    try:
        resolved.relative_to(REPO_ROOT.resolve())
    except ValueError as exc:
        raise ValueError("Input path escapes repository root") from exc
    return resolved


def _load_profile_palette(profile_id: str, profiles_path: Path = PROFILES_PATH) -> tuple[str, str, str]:
    raw = json.loads(profiles_path.read_text(encoding="utf-8"))
    profiles = raw.get("profiles") if isinstance(raw, dict) else None
    if not isinstance(profiles, dict) or profile_id not in profiles:
        raise ValueError(f"Unknown brand profile '{profile_id}'")
    prof = profiles[profile_id]
    pal = prof.get("palette_60_30_10") if isinstance(prof.get("palette_60_30_10"), dict) else {}
    p60 = str(pal.get("primary_60") or prof.get("canvas_background") or "").upper()
    s30 = str(pal.get("secondary_30") or prof.get("secondary_text") or "").upper()
    a10 = str(pal.get("accent_10") or prof.get("accent") or "").upper()
    for hx in (p60, s30, a10):
        if not HEX_RE.match(hx):
            raise ValueError(f"Profile '{profile_id}' has invalid HEX palette color '{hx}'")
    return p60, s30, a10


def _validate_deck_evidence(doc: Any) -> tuple[str, list[dict[str, Any]]]:
    if not isinstance(doc, dict):
        raise ValueError("Deck JSON must be an object")
    profile = doc.get("profile")
    if not isinstance(profile, str) or not ID_RE.match(profile):
        raise ValueError("Missing or invalid profile ID")
    slides = doc.get("slides")
    if not isinstance(slides, list) or len(slides) == 0:
        raise ValueError("slides must be a non-empty list")

    ref_dims: tuple[int, int] | None = None
    seen_ids: set[str] = set()
    validated: list[dict[str, Any]] = []

    for idx, sl in enumerate(slides):
        if not isinstance(sl, dict):
            raise ValueError(f"slides[{idx}] must be an object")
        sid = sl.get("id")
        if not isinstance(sid, str) or not ID_RE.match(sid):
            raise ValueError(f"slides[{idx}] missing or invalid id")
        if sid in seen_ids:
            raise ValueError(f"Duplicate slide id '{sid}'")
        seen_ids.add(sid)

        w, h = sl.get("width"), sl.get("height")
        if not _is_pos_int(w) or not _is_pos_int(h):
            raise ValueError(f"Slide '{sid}' requires positive integer width and height")
        if ref_dims is None:
            ref_dims = (w, h)
        elif (w, h) != ref_dims:
            raise ValueError(f"Slide '{sid}' canvas ({w}x{h}) does not match deck canvas ({ref_dims[0]}x{ref_dims[1]})")

        zone = sl.get("zone")
        if not isinstance(zone, str) or zone not in design_qa.SAFE_ZONES:
            raise ValueError(f"Slide '{sid}' has unknown safe zone '{zone}'")

        colors = sl.get("colors")
        if not isinstance(colors, list) or len(colors) == 0:
            raise ValueError(f"Slide '{sid}' missing complete visible color histogram")
        norm_colors: list[tuple[str, int]] = []
        for ci, entry in enumerate(colors):
            if not isinstance(entry, dict):
                raise ValueError(f"Slide '{sid}' colors[{ci}] must be an object")
            hx = entry.get("hex")
            px = entry.get("pixels")
            if not isinstance(hx, str) or not HEX_RE.match(hx):
                raise ValueError(f"Slide '{sid}' colors[{ci}] has invalid hex '{hx}'")
            if not _is_pos_int(px):
                raise ValueError(f"Slide '{sid}' colors[{ci}] pixels must be a positive integer")
            norm_colors.append((hx.upper(), px))

        fonts = sl.get("fonts")
        if not isinstance(fonts, list) or len(fonts) == 0 or not all(isinstance(f, str) and f.strip() for f in fonts):
            raise ValueError(f"Slide '{sid}' fonts must be a non-empty list of font family names")

        grade = sl.get("grade")
        if not isinstance(grade, list) or len(grade) == 0 or not all(isinstance(g, str) and g.strip() for g in grade):
            raise ValueError(f"Slide '{sid}' grade must be a non-empty ordered list of strings")

        anchors = sl.get("anchors")
        if not isinstance(anchors, dict):
            raise ValueError(f"Slide '{sid}' missing anchors object")
        norm_anchors: dict[str, int] = {}
        for ak in ANCHOR_KEYS:
            val = anchors.get(ak)
            if not _is_int(val):
                raise ValueError(f"Slide '{sid}' anchor '{ak}' must be an integer")
            norm_anchors[ak] = val

        critical = sl.get("critical")
        if not isinstance(critical, list) or len(critical) == 0:
            raise ValueError(f"Slide '{sid}' critical regions must be a non-empty list")
        norm_critical: list[design_qa.Box] = []
        for bi, raw_box in enumerate(critical):
            box = design_qa.parse_box(raw_box)
            if box is None:
                raise ValueError(f"Slide '{sid}' critical[{bi}] is not a valid positive Box")
            norm_critical.append(box)

        validated.append(
            {
                "id": sid,
                "width": w,
                "height": h,
                "zone": zone,
                "colors": norm_colors,
                "fonts": [f.strip() for f in fonts],
                "grade": [g.strip() for g in grade],
                "anchors": norm_anchors,
                "critical": norm_critical,
            }
        )

    return profile, validated


def validate_deck(doc: Any, profiles_path: Path = PROFILES_PATH) -> tuple[int, dict[str, Any]]:
    """Run all 5 deterministic brand consistency rules. Returns (exit_code, result_dict)."""
    try:
        profile_id, slides = _validate_deck_evidence(doc)
        p60, s30, a10 = _load_profile_palette(profile_id, profiles_path=profiles_path)
    except ValueError as exc:
        return 2, {
            "ok": False,
            "code": "INVALID_EVIDENCE",
            "message": str(exc),
            "findings": [],
        }

    findings: list[dict[str, str]] = []

    # Rule 1: 60/30/10 exact profile HEX shares within +/- 5 percentage points (unmatched pixels in denominator).
    # Handle profiles where two roles share the same HEX cleanly by summing expected shares per unique HEX.
    expected_shares: dict[str, float] = {}
    for hx, target in zip((p60, s30, a10), PALETTE_TARGETS):
        expected_shares[hx] = expected_shares.get(hx, 0.0) + target

    for sl in slides:
        total_px = sum(px for _, px in sl["colors"])
        actual_by_hex: dict[str, int] = {}
        for hx, px in sl["colors"]:
            actual_by_hex[hx] = actual_by_hex.get(hx, 0) + px
        for hx, target_share in sorted(expected_shares.items()):
            actual_share = actual_by_hex.get(hx, 0) / float(total_px)
            if abs(actual_share - target_share) > PALETTE_TOLERANCE + 1e-12:
                findings.append(
                    {
                        "slide": sl["id"],
                        "rule": "palette",
                        "message": (
                            f"Color {hx} share {actual_share * 100:.1f}% deviates from "
                            f"target {target_share * 100:.1f}% (+/-5.0%)"
                        ),
                    }
                )

    # Rule 2: 1-2 distinct normalized font families across the entire deck.
    deck_families: set[str] = set()
    for sl in slides:
        for fam in sl["fonts"]:
            deck_families.add(_normalize_font_family(fam))
    if len(deck_families) > 2 or len(deck_families) < 1:
        extra_fams = ", ".join(sorted(deck_families))
        for sl in slides:
            findings.append(
                {
                    "slide": sl["id"],
                    "rule": "fonts",
                    "message": f"Deck uses {len(deck_families)} distinct font families (allowed 1-2): {extra_fams}",
                }
            )

    # Rule 3: Ordered grade fingerprint matches first slide.
    ref_grade = slides[0]["grade"]
    for sl in slides[1:]:
        if sl["grade"] != ref_grade:
            findings.append(
                {
                    "slide": sl["id"],
                    "rule": "grade",
                    "message": f"Grade fingerprint {sl['grade']} differs from reference slide '{slides[0]['id']}' {ref_grade}",
                }
            )

    # Rule 4: Grid anchors match first slide within 2 px inclusive tolerance.
    ref_anchors = slides[0]["anchors"]
    for sl in slides[1:]:
        for ak in ANCHOR_KEYS:
            diff = abs(sl["anchors"][ak] - ref_anchors[ak])
            if diff > ANCHOR_TOLERANCE_PX:
                findings.append(
                    {
                        "slide": sl["id"],
                        "rule": "anchors",
                        "message": (
                            f"Anchor '{ak}'={sl['anchors'][ak]} differs from '{slides[0]['id']}' "
                            f"({ref_anchors[ak]}) by {diff}px (>2px)"
                        ),
                    }
                )

    # Rule 5: Each critical box must lie inside safe region and avoid exclusion zones.
    for sl in slides:
        try:
            safe_box, avoid_boxes = design_qa.compute_safe_region(sl["zone"], sl["width"], sl["height"])
        except ValueError as exc:
            return 2, {"ok": False, "code": "INVALID_EVIDENCE", "message": str(exc), "findings": []}
        for idx, cbox in enumerate(sl["critical"]):
            inside = (
                cbox.x >= safe_box.x
                and cbox.y >= safe_box.y
                and cbox.right <= safe_box.right
                and cbox.bottom <= safe_box.bottom
            )
            if not inside:
                findings.append(
                    {
                        "slide": sl["id"],
                        "rule": "safe_zone",
                        "message": (
                            f"critical[{idx}] {cbox.to_list()} extends outside '{sl['zone']}' "
                            f"safe region {safe_box.to_list()}"
                        ),
                    }
                )
            for ex in avoid_boxes:
                if design_qa.intersect_boxes(cbox, ex) is not None:
                    findings.append(
                        {
                            "slide": sl["id"],
                            "rule": "safe_zone",
                            "message": (
                                f"critical[{idx}] {cbox.to_list()} overlaps exclusion zone {ex.to_list()}"
                            ),
                        }
                    )

    findings.sort(key=lambda item: (item["slide"], item["rule"], item["message"]))
    is_clean = len(findings) == 0
    return (0 if is_clean else 1), {"ok": is_clean, "findings": findings}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Validate brand consistency across carousel/deck slides.")
    parser.add_argument("--input", required=True, help="Root-relative JSON evidence path.")
    parser.add_argument("--json", action="store_true", help="Emit JSON output.")
    args = parser.parse_args(argv)

    try:
        input_path = _resolve_root_relative(args.input)
        if not input_path.is_file():
            raise ValueError(f"Evidence file not found: {args.input}")
        raw_text = input_path.read_text(encoding="utf-8")
        doc = _parse_strict_json(raw_text)
    except Exception as exc:
        err_out = {"ok": False, "code": "INVALID_EVIDENCE", "message": str(exc)[:240], "findings": []}
        sys.stdout.write(json.dumps(err_out, indent=2 if not args.json else None) + "\n")
        return 2

    code, result = validate_deck(doc)
    sys.stdout.write(json.dumps(result, ensure_ascii=False, indent=2 if not args.json else None) + "\n")
    return code


if __name__ == "__main__":
    raise SystemExit(main())

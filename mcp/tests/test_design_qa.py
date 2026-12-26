"""Unit tests for pure domain Design QA policies (T020, T023-T026)."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
MCP_DIR = REPO_ROOT / "mcp"
if str(MCP_DIR) not in sys.path:
    sys.path.insert(0, str(MCP_DIR))

import design_qa  # noqa: E402


class FakeRenderer:
    def __init__(
        self,
        *,
        width: int = 1080,
        height: int = 1350,
        has_document: bool = True,
        revision: str = "rev-1",
        engine_mode: str = "live",
        layers: list[design_qa.LayerInfo] | None = None,
        fonts: list[str] | None = None,
        char_width_factor: float = 0.55,
        fail_move: bool = False,
        fail_set_text: bool = False,
        measure_returns_none: bool = False,
    ) -> None:
        self.width = width
        self.height = height
        self.has_document = has_document
        self.revision = revision
        self.engine_mode = engine_mode
        self.layers = list(layers or [])
        self.fonts = list(fonts if fonts is not None else ["IBM Plex Sans Arabic", "Amiri"])
        self.char_width_factor = char_width_factor
        self.fail_move = fail_move
        self.fail_set_text = fail_set_text
        self.measure_returns_none = measure_returns_none
        self.moves: list[tuple[design_qa.LayerId, int, int]] = []
        self.text_updates: list[tuple[design_qa.LayerId, int, str, str]] = []
        self.probe_count = 0

    def get_document_state(self) -> dict[str, Any]:
        return {
            "has_document": self.has_document,
            "width": self.width,
            "height": self.height,
            "revision": self.revision,
            "engine_mode": self.engine_mode,
        }

    def list_layers(self) -> list[design_qa.LayerInfo]:
        return list(self.layers)

    def list_available_fonts(self) -> list[str]:
        return list(self.fonts)

    def measure_text_bounds(
        self,
        layer: design_qa.LayerInfo,
        size_px: int,
        direction: str,
        language: str,
    ) -> design_qa.Box | None:
        self.probe_count += 1
        if self.measure_returns_none:
            return None
        lines = layer.text.splitlines() or [""]
        max_len = max(len(ln) for ln in lines)
        eff_pad = 12 if layer.has_effects else 0
        w = max(1, int(round(max_len * size_px * self.char_width_factor)) + eff_pad)
        h = max(1, int(round(len(lines) * size_px * 1.35)) + eff_pad)
        bx = layer.bounds.x if layer.bounds else 0
        by = layer.bounds.y if layer.bounds else 0
        return design_qa.Box(bx, by, w, h)

    def move_layer(self, layer_id: design_qa.LayerId, dx: int, dy: int) -> dict[str, Any]:
        if self.fail_move:
            raise RuntimeError("simulated move failure")
        self.moves.append((layer_id, dx, dy))
        self.revision = f"{self.revision}-moved"
        return {"ok": True}

    def set_text_size(
        self,
        layer_id: design_qa.LayerId,
        size_px: int,
        direction: str,
        language: str,
    ) -> dict[str, Any]:
        if self.fail_set_text:
            raise RuntimeError("simulated text size failure")
        self.text_updates.append((layer_id, size_px, direction, language))
        self.revision = f"{self.revision}-sized"
        return {"ok": True}


class FakeSnapshotPort:
    def __init__(self) -> None:
        self.receipts: dict[str, design_qa.SnapshotReceipt] = {}
        self.restores: list[str] = []

    def save_snapshot(
        self,
        request_id: str,
        project_slug: str,
        name: str,
        revision: str,
        layer_fingerprint: str,
    ) -> design_qa.SnapshotReceipt:
        cp_id = f"{name}-{request_id}"
        rec = design_qa.SnapshotReceipt(
            checkpoint_id=cp_id,
            path=f"projects/{project_slug}/checkpoints/{cp_id}/document.pcraft",
            bytes=1024,
            sha256="a" * 64,
            revision=revision,
            request_id=request_id,
        )
        self.receipts[cp_id] = rec
        return rec

    def get_verified_checkpoint(self, checkpoint_id: str) -> design_qa.SnapshotReceipt | None:
        return self.receipts.get(checkpoint_id)

    def restore_checkpoint(self, checkpoint_id: str) -> dict[str, Any]:
        self.restores.append(checkpoint_id)
        return {"ok": True, "checkpoint_id": checkpoint_id}


class TestDesignQA(unittest.TestCase):
    def test_studio_get_instructions_defaults_and_4096_byte_cap(self) -> None:
        profiles = json.loads((REPO_ROOT / "studio-brain" / "brand_profiles.json").read_text(encoding="utf-8"))["profiles"]
        res = design_qa.studio_get_instructions(
            {},
            brand_profiles=profiles,
            lessons_summary="\n".join(f"- Lesson {i}: " + ("x" * 160) for i in range(40)),
        )
        self.assertTrue(res["ok"])
        self.assertIn("#0F172A", res["palette"])
        self.assertIn("IBM Plex Sans Arabic", res["fonts"])
        encoded = json.dumps(res, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.assertLessEqual(len(encoded), 4096)

        bad = design_qa.studio_get_instructions({"zone": "invalid_zone"}, brand_profiles=profiles)
        self.assertFalse(bad["ok"])
        self.assertEqual(set(bad.keys()), {"ok", "code", "message", "suggested_next_tool"})
        self.assertEqual(bad["code"], "INVALID_INPUT")

    def test_detect_overlaps_ignores_edge_contact_hidden_bg_groups_and_sorts_pairs(self) -> None:
        layers = [
            design_qa.LayerInfo("bg", "Background", True, True, True, False, design_qa.Box(0, 0, 1080, 1350)),
            design_qa.LayerInfo("grp", "Group", True, False, False, True, design_qa.Box(10, 10, 500, 500)),
            design_qa.LayerInfo("hid", "Hidden", False, False, False, False, design_qa.Box(100, 100, 200, 200)),
            design_qa.LayerInfo("layer_b", "Title", True, False, False, False, design_qa.Box(100, 100, 200, 100)),
            design_qa.LayerInfo("layer_a", "Badge", True, False, False, False, design_qa.Box(250, 150, 100, 100)),
            # Edge-touching only with layer_b (x=300 == 100+200) -> zero overlap area
            design_qa.LayerInfo("layer_c", "Edge", True, False, False, False, design_qa.Box(300, 100, 50, 40)),
        ]
        renderer = FakeRenderer(layers=layers)
        res = design_qa.detect_overlaps({}, renderer)
        self.assertTrue(res["ok"])
        self.assertEqual(len(res["pairs"]), 1)
        pair = res["pairs"][0]
        self.assertEqual((pair["a"], pair["b"]), ("layer_a", "layer_b"))
        self.assertEqual(pair["box"], [250, 150, 50, 50])
        self.assertEqual(pair["area"], 2500)

        # min_area excludes smaller intersection
        self.assertEqual(design_qa.detect_overlaps({"min_area": 2501}, renderer)["pairs"], [])
        # ignore_ids suppresses layer_a
        self.assertEqual(design_qa.detect_overlaps({"ignore_ids": ["layer_a"]}, renderer)["pairs"], [])
        # Missing document returns NO_DOCUMENT with open_file hint
        no_doc = design_qa.detect_overlaps({}, FakeRenderer(has_document=False))
        self.assertEqual(no_doc["code"], "NO_DOCUMENT")
        self.assertEqual(no_doc["suggested_next_tool"], "open_file")

    def test_detect_overlaps_bounds_and_missing_bounds_failures(self) -> None:
        too_many = [
            design_qa.LayerInfo(f"l_{i}", f"L{i}", True, False, False, False, design_qa.Box(0, 0, 10, 10))
            for i in range(257)
        ]
        res = design_qa.detect_overlaps({}, FakeRenderer(layers=too_many))
        self.assertEqual(res["code"], "INVALID_INPUT")

        missing_b = [design_qa.LayerInfo("l1", "NoBounds", True, False, False, False, None)]
        res2 = design_qa.detect_overlaps({}, FakeRenderer(layers=missing_b))
        self.assertEqual(res2["code"], "UNSUPPORTED")

    def test_snap_to_safe_area_avoids_yt_timestamp_and_never_resizes(self) -> None:
        # yt_16_9 safe box: [102, 65, 1050, 526] (right=1152, bottom=591)
        # avoid_rect: [1024, 590, 256, 130] -> overlaps bottom-right inside safe box by 1px vertically
        ly = design_qa.LayerInfo("cta", "CTA", True, False, False, False, design_qa.Box(1050, 540, 100, 51))
        renderer = FakeRenderer(width=1280, height=720, layers=[ly])
        dry = design_qa.snap_to_safe_area({"layer_id": "cta", "zone": "yt_16_9"}, renderer)
        self.assertTrue(dry["ok"])
        self.assertFalse(dry["applied"])
        self.assertEqual(dry["before"], [1050, 540, 100, 51])
        self.assertEqual(dry["after"][2:], [100, 51])  # never resized
        self.assertEqual(renderer.moves, [])

        # Confirm after box avoids [1024, 590, 256, 130]
        after_box = design_qa.Box(*dry["after"])
        safe_box, avoid = design_qa.compute_safe_region("yt_16_9", 1280, 720)
        self.assertGreaterEqual(after_box.x, safe_box.x)
        self.assertLessEqual(after_box.right, safe_box.right)
        self.assertLessEqual(after_box.bottom, safe_box.bottom)
        self.assertIsNone(design_qa.intersect_boxes(after_box, avoid[0]))

        # apply=true without checkpoint fails CHECKPOINT_REQUIRED with no mutation
        chain = design_qa.EditChainState()
        no_cp = design_qa.snap_to_safe_area({"layer_id": "cta", "zone": "yt_16_9", "apply": True}, renderer, edit_chain=chain)
        self.assertEqual(no_cp["code"], "CHECKPOINT_REQUIRED")
        self.assertEqual(no_cp["suggested_next_tool"], "save_checkpoint")
        self.assertEqual(renderer.moves, [])

        # Locked layer & oversized layer fail with zero mutation
        locked = design_qa.LayerInfo("lk", "Locked", True, True, False, False, design_qa.Box(0, 0, 50, 50))
        self.assertEqual(
            design_qa.snap_to_safe_area({"layer_id": "lk", "zone": "ig_4_5"}, FakeRenderer(layers=[locked]))["code"],
            "DENIED",
        )
        huge = design_qa.LayerInfo("hg", "Huge", True, False, False, False, design_qa.Box(0, 0, 1080, 1350))
        self.assertEqual(
            design_qa.snap_to_safe_area({"layer_id": "hg", "zone": "ig_4_5"}, FakeRenderer(layers=[huge]))["code"],
            "NO_FIT",
        )

    def test_fit_text_to_box_mixed_arabic_rtl_effects_and_no_mutation_on_failure(self) -> None:
        text_val = "تصميم احترافي 2026\nBrand X"
        layer = design_qa.LayerInfo(
            layer_id=42,
            name="Headline",
            visible=True,
            locked=False,
            is_background=False,
            is_group=False,
            bounds=design_qa.Box(120, 200, 800, 300),
            kind="text",
            text=text_val,
            font="IBM Plex Sans Arabic",
            font_size=96,
            has_effects=True,
        )
        renderer = FakeRenderer(layers=[layer])
        snap = FakeSnapshotPort()
        chain = design_qa.EditChainState()

        dry = design_qa.fit_text_to_box(
            {"layer_id": 42, "box": [100, 150, 500, 220], "zone": "ig_4_5", "min_px": 8},
            renderer,
            snapshot_port=snap,
            edit_chain=chain,
        )
        self.assertTrue(dry["ok"])
        self.assertEqual(dry["direction"], "rtl")
        self.assertEqual(dry["language"], "ar")
        self.assertFalse(dry["applied"])
        self.assertLessEqual(renderer.probe_count, 512)
        self.assertLessEqual(dry["bounds"][2], 500)
        self.assertLessEqual(dry["bounds"][3], 220)
        self.assertEqual(renderer.text_updates, [])
        # Original logical text untouched
        self.assertEqual(layer.text, text_val)

        # Save checkpoint then apply succeeds
        cp = design_qa.save_checkpoint(
            {"request_id": "req-cp-1", "project_slug": "proj_a", "name": "before_fit"},
            renderer,
            snap,
            edit_chain=chain,
        )
        self.assertTrue(cp["ok"])
        applied = design_qa.fit_text_to_box(
            {"layer_id": 42, "box": [100, 150, 500, 220], "zone": "ig_4_5", "apply": True, "checkpoint_id": cp["checkpoint_id"]},
            renderer,
            snapshot_port=snap,
            edit_chain=chain,
        )
        self.assertTrue(applied["ok"])
        self.assertTrue(applied["applied"])
        self.assertEqual(len(renderer.text_updates), 1)
        self.assertEqual(renderer.text_updates[0][2:], ("rtl", "ar"))

        # Missing font fails FONT_MISSING without substitution
        missing_font = design_qa.fit_text_to_box(
            {"layer_id": 42, "box": [100, 150, 500, 220], "zone": "ig_4_5"},
            FakeRenderer(layers=[layer], fonts=["SomeOtherFont"]),
        )
        self.assertEqual(missing_font["code"], "FONT_MISSING")

        # Impossible box fails NO_FIT without mutation
        no_fit = design_qa.fit_text_to_box(
            {"layer_id": 42, "box": [100, 150, 20, 10], "zone": "ig_4_5", "min_px": 12},
            FakeRenderer(layers=[layer]),
        )
        self.assertEqual(no_fit["code"], "NO_FIT")

        # Tiny canvas rejects invalid safe box
        tiny = design_qa.fit_text_to_box(
            {"layer_id": 42, "box": [0, 0, 10, 10], "zone": "ig_4_5"},
            FakeRenderer(width=10, height=10, layers=[layer]),
        )
        self.assertEqual(tiny["code"], "INVALID_INPUT")

        # Non-overlapping requested box fails NO_FIT
        disjoint = design_qa.fit_text_to_box(
            {"layer_id": 42, "box": [0, 0, 50, 50], "zone": "ig_4_5"},
            FakeRenderer(layers=[layer]),
        )
        self.assertEqual(disjoint["code"], "NO_FIT")


if __name__ == "__main__":
    unittest.main()

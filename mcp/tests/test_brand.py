"""Tests for scripts/validate_brand_consistency.py (T021, T030)."""

from __future__ import annotations

import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
SCRIPTS_DIR = REPO_ROOT / "scripts"
FIXTURE_PATH = Path(__file__).resolve().parent / "fixtures" / "brand-clean.json"

if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import validate_brand_consistency as vbc  # noqa: E402


class TestBrandConsistency(unittest.TestCase):
    def setUp(self) -> None:
        self.clean = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))

    def test_clean_deck_passes_cli_exit_0(self) -> None:
        proc = subprocess.run(
            [sys.executable, "scripts/validate_brand_consistency.py", "--input", "mcp/tests/fixtures/brand-clean.json", "--json"],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        data = json.loads(proc.stdout)
        self.assertTrue(data["ok"])
        self.assertEqual(data["findings"], [])

    def test_palette_rule_violation_counts_unmatched_pixels(self) -> None:
        deck = copy.deepcopy(self.clean)
        # Unmatched pixels dilute the 60/30/10 shares outside +/-5%.
        deck["slides"][1]["colors"].append({"hex": "#FF00AA", "pixels": 300000})
        code, res = vbc.validate_deck(deck)
        self.assertEqual(code, 1)
        self.assertFalse(res["ok"])
        rules = {f["rule"] for f in res["findings"]}
        self.assertIn("palette", rules)
        self.assertTrue(any(f["slide"] == "slide_02" and f["rule"] == "palette" for f in res["findings"]))

    def test_fonts_rule_violation_three_families(self) -> None:
        deck = copy.deepcopy(self.clean)
        deck["slides"][1]["fonts"].append("Cairo")
        code, res = vbc.validate_deck(deck)
        self.assertEqual(code, 1)
        self.assertTrue(any(f["rule"] == "fonts" for f in res["findings"]))

    def test_grade_rule_violation_order_sensitive(self) -> None:
        deck = copy.deepcopy(self.clean)
        deck["slides"][1]["grade"] = list(reversed(deck["slides"][0]["grade"]))
        code, res = vbc.validate_deck(deck)
        self.assertEqual(code, 1)
        self.assertEqual([(f["slide"], f["rule"]) for f in res["findings"]], [("slide_02", "grade")])

    def test_anchors_rule_violation_over_2px(self) -> None:
        deck = copy.deepcopy(self.clean)
        deck["slides"][1]["anchors"]["left"] = deck["slides"][0]["anchors"]["left"] + 3
        code, res = vbc.validate_deck(deck)
        self.assertEqual(code, 1)
        self.assertEqual([(f["slide"], f["rule"]) for f in res["findings"]], [("slide_02", "anchors")])

    def test_safe_zone_rule_violation_and_yt_avoid_zone(self) -> None:
        deck = copy.deepcopy(self.clean)
        deck["slides"][1]["critical"].append([10, 10, 200, 100])
        code, res = vbc.validate_deck(deck)
        self.assertEqual(code, 1)
        self.assertEqual([(f["slide"], f["rule"]) for f in res["findings"]], [("slide_02", "safe_zone")])

        yt_deck = copy.deepcopy(self.clean)
        for sl in yt_deck["slides"]:
            sl["width"] = 1280
            sl["height"] = 720
            sl["zone"] = "yt_16_9"
            sl["critical"] = [[120, 80, 400, 200]]
        # Slide 2 overlaps YouTube bottom-right timestamp avoid zone (1024,590,256,130) by 1px vertically inside safe box.
        yt_deck["slides"][1]["critical"].append([950, 520, 180, 71])
        code2, res2 = vbc.validate_deck(yt_deck)
        self.assertEqual(code2, 1)
        self.assertTrue(any(f["slide"] == "slide_02" and f["rule"] == "safe_zone" for f in res2["findings"]))

    def test_missing_or_invalid_evidence_exits_2(self) -> None:
        bad_cases = [
            {},
            {**copy.deepcopy(self.clean), "slides": []},
            {**copy.deepcopy(self.clean), "profile": "nonexistent_profile"},
        ]
        for bad in bad_cases:
            code, res = vbc.validate_deck(bad)
            self.assertEqual(code, 2)
            self.assertFalse(res["ok"])

        mismatched = copy.deepcopy(self.clean)
        mismatched["slides"][1]["width"] = 1000
        self.assertEqual(vbc.validate_deck(mismatched)[0], 2)

        missing_colors = copy.deepcopy(self.clean)
        missing_colors["slides"][0]["colors"] = []
        self.assertEqual(vbc.validate_deck(missing_colors)[0], 2)

        with tempfile.TemporaryDirectory():
            proc = subprocess.run(
                [sys.executable, "scripts/validate_brand_consistency.py", "--input", "../escape.json", "--json"],
                cwd=str(REPO_ROOT),
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 2)


if __name__ == "__main__":
    unittest.main()

"""Curated .atn corpus inventory, integrity, notice, and manifest v1 compatibility tests (T031, T034a)."""

from __future__ import annotations

import copy
import hashlib
import json
import struct
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
ACTIONS_DIR = REPO_ROOT / "studio-brain" / "actions"
MANIFEST_PATH = ACTIONS_DIR / "MANIFEST.json"
BRAIN_DIR = REPO_ROOT / "studio-brain"

if str(BRAIN_DIR) not in sys.path:
    sys.path.insert(0, str(BRAIN_DIR))

import research_policy  # noqa: E402


class TestActionsManifestAndCorpus(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        cls.files_on_disk = sorted(p for p in ACTIONS_DIR.rglob("*") if p.is_file() and p.suffix.lower() == ".atn")

    def test_exact_16_files_and_838476_total_bytes(self) -> None:
        self.assertEqual(len(self.files_on_disk), 16)
        total = sum(p.stat().st_size for p in self.files_on_disk)
        self.assertEqual(total, 838_476)
        self.assertLess(total, 900_000)

        # All files flattened directly in studio-brain/actions/ with no spaces or case-insensitive collisions.
        seen_lower: set[str] = set()
        for p in self.files_on_disk:
            self.assertEqual(p.parent, ACTIONS_DIR)
            self.assertNotIn(" ", p.name)
            self.assertNotIn(p.name.lower(), seen_lower)
            seen_lower.add(p.name.lower())

    def test_manifest_v1_schema_sorted_hashes_and_notices(self) -> None:
        ok, err = research_policy.validate_manifest_v1(self.manifest)
        self.assertTrue(ok, err)
        self.assertEqual(self.manifest["version"], 1)
        self.assertEqual(self.manifest["total_bytes"], 838_476)

        entries = self.manifest["files"]
        self.assertEqual(len(entries), 16)
        self.assertEqual([e["file"] for e in entries], sorted(e["file"] for e in entries))

        for entry in entries:
            fpath = ACTIONS_DIR / entry["file"]
            self.assertTrue(fpath.is_file(), f"Missing action file: {fpath}")
            data = fpath.read_bytes()
            self.assertEqual(len(data), entry["bytes"])
            self.assertEqual(hashlib.sha256(data).hexdigest(), entry["sha256"])
            # ATN v16 header check
            self.assertEqual(struct.unpack(">I", data[:4])[0], 16)

            notice_path = REPO_ROOT / entry["notice"]
            self.assertTrue(notice_path.is_file(), f"Missing license notice: {notice_path}")
            self.assertGreater(notice_path.stat().st_size, 100)

        # test.atn must be explicitly flagged as fixture.
        by_name = {e["file"]: e for e in entries}
        self.assertEqual(by_name["test.atn"]["status"], "fixture")

        # Action files containing script automation or proprietary cloud AI must be marked unsupported.
        for must_be_unsupported in (
            "BannerActions.atn",
            "Bjango-Scale-Actions.atn",
            "Firefly-Actions.atn",
            "Generative-Upscale-Bypass-4096px-Limit.atn",
            "Generative-Upscale-Bypass-4K-Limit-Topaz.atn",
            "Harmonize-Enhancement.atn",
            "Trimmer.atn",
        ):
            self.assertEqual(
                by_name[must_be_unsupported]["status"],
                "unsupported",
                f"{must_be_unsupported} must be marked unsupported",
            )

    def test_tamper_duplicate_and_unsafe_status_rejected(self) -> None:
        dup = copy.deepcopy(self.manifest)
        dup["files"].append(copy.deepcopy(dup["files"][0]))
        self.assertFalse(research_policy.validate_manifest_v1(dup)[0])

        bad_ver = copy.deepcopy(self.manifest)
        bad_ver["version"] = 2
        self.assertFalse(research_policy.validate_manifest_v1(bad_ver)[0])

        missing_ver = copy.deepcopy(self.manifest)
        missing_ver.pop("version")
        self.assertFalse(research_policy.validate_manifest_v1(missing_ver)[0])

        bad_status = copy.deepcopy(self.manifest)
        bad_status["files"][0]["status"] = "auto-play"
        self.assertFalse(research_policy.validate_manifest_v1(bad_status)[0])

        bad_sha = copy.deepcopy(self.manifest)
        bad_sha["files"][0]["sha256"] = "not-a-sha"
        self.assertFalse(research_policy.validate_manifest_v1(bad_sha)[0])

    def test_v1_forward_compatible_unknown_fields_preserved(self) -> None:
        extended = copy.deepcopy(self.manifest)
        extended["future_root_flag"] = {"enabled": True}
        extended["files"][0]["future_meta"] = "keep-me"
        ok, err = research_policy.validate_manifest_v1(extended)
        self.assertTrue(ok, err)
        merged = research_policy.merge_preserving_unknown(extended, {"version": 1})
        self.assertEqual(merged["future_root_flag"], {"enabled": True})
        self.assertEqual(merged["files"][0]["future_meta"], "keep-me")

    def test_readme_and_attribution_reference_all_16_and_notices(self) -> None:
        readme = (ACTIONS_DIR / "README.md").read_text(encoding="utf-8")
        attrib = (REPO_ROOT / "ATTRIBUTION.md").read_text(encoding="utf-8")
        for entry in self.manifest["files"]:
            self.assertIn(entry["file"], readme)
            notice_name = Path(entry["notice"]).name
            self.assertIn(notice_name, readme)
            self.assertIn(notice_name, attrib)


if __name__ == "__main__":
    unittest.main()

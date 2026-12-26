"""Automated tests for MS PhotoCraft Studio MCP tools & Offline-Safe Hybrid Memory."""

from __future__ import annotations

import base64
import io
import json
import os
import resource
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
MCP_DIR = REPO_ROOT / "mcp"
BRAIN_DIR = REPO_ROOT / "studio-brain"
for p in (str(MCP_DIR), str(BRAIN_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import hybrid_memory  # noqa: E402
import studio_extensions  # noqa: E402


class TestOfflineHybridMemory(unittest.TestCase):
    def test_offline_search_and_visual_match_zero_errors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            db_path = tmp_path / "memory.sqlite"
            models_dir = tmp_path / "empty_models"
            eng = hybrid_memory.HybridMemoryEngine(db_path=db_path, models_dir=models_dir)

            # Upsert English + Arabic entries completely offline.
            r1 = eng.upsert(
                kind="recipe",
                title="social_arabic_card",
                content="Arabic Instagram 3:4 social card with dark emerald background and RTL bold headline",
                tags=["arabic", "instagram", "emerald"],
                key_slug="recipe:social_arabic_card",
                visual_sig=hybrid_memory.hex_palette_to_signature(["#062C22", "#E2E8F0", "#10B981"], aspect_ratio=0.75),
            )
            self.assertTrue(r1["ok"])
            r2 = eng.upsert(
                kind="recipe",
                title="yt_thumbnail_headline",
                content="تصميم صورة مصغرة يوتيوب مع عنوان عربي عريض وتباين عالي",
                tags=["youtube", "عربي", "thumbnail"],
                key_slug="recipe:yt_thumbnail_headline",
                visual_sig=hybrid_memory.hex_palette_to_signature(["#F8FAFC", "#0F172A", "#EF4444"], aspect_ratio=16 / 9),
            )
            self.assertTrue(r2["ok"])

            # Verify offline English search.
            res_en = eng.search("emerald arabic instagram card", top_k=2)
            self.assertTrue(res_en["ok"])
            self.assertGreaterEqual(len(res_en["results"]), 1)
            self.assertEqual(res_en["results"][0]["key_slug"], "recipe:social_arabic_card")

            # Verify offline Arabic search.
            res_ar = eng.search("يوتيوب عنوان عربي", top_k=2)
            self.assertTrue(res_ar["ok"])
            self.assertGreaterEqual(len(res_ar["results"]), 1)
            self.assertEqual(res_ar["results"][0]["key_slug"], "recipe:yt_thumbnail_headline")

            # Verify lightweight visual signature (<20 ms typical, allow generous CI margin).
            img = Image.new("RGB", (300, 400), (6, 44, 34))
            draw = ImageDraw.Draw(img)
            draw.rectangle([40, 60, 260, 120], fill=(16, 185, 129))
            t0 = time.perf_counter()
            sig = hybrid_memory.compute_visual_signature(img)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            self.assertEqual(sig["orientation"], "portrait")
            self.assertEqual(sig["mode"], "dark")
            self.assertLess(elapsed_ms, 200.0)

            buf = io.BytesIO()
            img.save(buf, format="PNG")
            b64 = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
            vis_res = eng.match_visual(b64, top_k=2)
            self.assertTrue(vis_res["ok"])
            self.assertEqual(vis_res["results"][0]["key_slug"], "recipe:social_arabic_card")

            stats = eng.stats()
            self.assertEqual(stats["total_entries"], 2)
            self.assertEqual(stats["visual_signatures"], 2)
            self.assertFalse(stats["fastembed_local_cache"])


class TestStudioExtensions(unittest.TestCase):
    def test_search_free_assets_parsers(self) -> None:
        iconify = {
            "icons": ["mdi:camera", "lucide:palette"],
            "collections": {"mdi": {"license": {"title": "Apache 2.0"}}},
        }
        ic_items = studio_extensions.parse_iconify_payload(iconify, limit=5)
        self.assertEqual(len(ic_items), 2)
        self.assertEqual(ic_items[0]["source"], "iconify")
        self.assertEqual(ic_items[0]["format"], "svg")
        self.assertTrue(ic_items[0]["url"].endswith("mdi/camera.svg"))

        openverse = {
            "results": [
                {
                    "title": "Minimal Desk",
                    "url": "https://example.org/desk.jpg",
                    "thumbnail": "https://example.org/desk_thumb.jpg",
                    "license": "by",
                    "license_version": "4.0",
                    "width": 1920,
                    "height": 1080,
                    "filetype": "jpg",
                    "creator": "Alice",
                }
            ]
        }
        ov_items = studio_extensions.parse_openverse_payload(openverse, limit=5)
        self.assertEqual(len(ov_items), 1)
        self.assertEqual(ov_items[0]["license"], "CC BY 4.0")

        pexels = {
            "photos": [
                {
                    "id": 42,
                    "width": 2000,
                    "height": 3000,
                    "alt": "Dark Neon Studio",
                    "photographer": "Bob",
                    "src": {"large2x": "https://images.pexels.com/42.jpg", "medium": "https://images.pexels.com/42m.jpg"},
                }
            ]
        }
        px_items = studio_extensions.parse_pexels_payload(pexels, limit=5)
        self.assertEqual(len(px_items), 1)
        self.assertEqual(px_items[0]["source"], "pexels")

        pixabay = {
            "hits": [
                {
                    "id": 7,
                    "tags": "abstract, dark, tech",
                    "type": "photo",
                    "imageWidth": 1280,
                    "imageHeight": 720,
                    "largeImageURL": "https://pixabay.com/7.png",
                    "previewURL": "https://pixabay.com/7p.png",
                    "user": "Carol",
                }
            ]
        }
        pb_items = studio_extensions.parse_pixabay_payload(pixabay, limit=5)
        self.assertEqual(len(pb_items), 1)
        self.assertEqual(pb_items[0]["format"], "png")

        # Mock search_free_assets aggregation
        def fake_get(url: str, headers: dict[str, str] | None = None) -> dict[str, object]:
            if "iconify" in url:
                return iconify
            if "openverse" in url:
                return openverse
            raise RuntimeError("unexpected url")

        agg = studio_extensions.search_free_assets("desk", category="all", source="all", limit=10, http_get=fake_get)
        self.assertTrue(agg["ok"])
        self.assertEqual(agg["total"], 3)

    def test_safe_filename_and_traversal_blocked(self) -> None:
        self.assertEqual(studio_extensions.sanitize_asset_filename("../../etc/passwd"), "passwd.png")
        self.assertEqual(studio_extensions.sanitize_asset_filename("CON.jpg"), "asset_CON.jpg")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "root"
            assets = root / "assets_library"
            root.mkdir()
            with self.assertRaises(ValueError):
                studio_extensions.download_or_resolve_asset("../outside.png", assets_dir=assets, root_dir=root)

    def test_fast_inpaint_synthetic_image_and_mask(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            img_path = tmp_path / "src.png"
            mask_path = tmp_path / "mask.png"
            out_path = tmp_path / "out.png"

            # Blue canvas with a bright red square in the center.
            bg = (20, 80, 180)
            img = Image.new("RGB", (128, 128), bg)
            draw = ImageDraw.Draw(img)
            draw.rectangle([48, 48, 80, 80], fill=(240, 20, 20))
            img.save(img_path)

            mask = Image.new("L", (128, 128), 0)
            mdraw = ImageDraw.Draw(mask)
            mdraw.rectangle([46, 46, 82, 82], fill=255)
            mask.save(mask_path)

            res = studio_extensions.run_object_removal(
                image_path=img_path,
                mask_path=mask_path,
                output_path=out_path,
                mode="auto",
                lama_model_path=tmp_path / "missing_lama.onnx",
            )
            self.assertTrue(res["ok"])
            self.assertTrue(res["engine_used"].startswith("fast-inpaint-"))
            self.assertTrue(out_path.is_file())

            with Image.open(out_path) as out_img:
                # Unmasked corner stays exact background.
                self.assertEqual(out_img.getpixel((5, 5)), bg)
                # Center pixel should have moved far away from bright red (240, 20, 20) toward blue.
                cr, cg, cb = out_img.getpixel((64, 64))
                self.assertLess(cr, 80)
                self.assertGreater(cb, 120)


class TestMcpServerE2E(unittest.TestCase):
    def test_auto_mode_mcp_stdio_and_peak_rss(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            # Create synthetic image + mask inside temp PHOTOCRAFT_ROOT.
            img_path = root / "sample.png"
            mask_path = root / "sample_mask.png"
            img = Image.new("RGB", (96, 96), (10, 40, 32))
            ImageDraw.Draw(img).rectangle([32, 32, 64, 64], fill=(255, 0, 0))
            img.save(img_path)
            mask = Image.new("L", (96, 96), 0)
            ImageDraw.Draw(mask).rectangle([30, 30, 66, 66], fill=255)
            mask.save(mask_path)

            # Copy studio-brain JSONs into temp root so tests stay completely isolated.
            tb = root / "studio-brain"
            tb.mkdir()
            for fn in ("learned_recipes.json", "brand_profiles.json", "lessons_log.md"):
                src = BRAIN_DIR / fn
                if src.is_file():
                    (tb / fn).write_text(src.read_text(encoding="utf-8"), encoding="utf-8")

            env = {
                **os.environ,
                "PHOTOCRAFT_ROOT": str(root),
                "PHOTOCRAFT_MODE": "auto",
                "PHOTOCRAFT_CONTROL_PORT": "59999",  # unreachable -> auto selects headless
            }
            requests = [
                {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05"}},
                {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
                {
                    "jsonrpc": "2.0",
                    "id": 3,
                    "method": "tools/call",
                    "params": {"name": "init_design_project", "arguments": {"slug": "demo_deck", "title": "Demo Deck"}},
                },
                {
                    "jsonrpc": "2.0",
                    "id": 4,
                    "method": "tools/call",
                    "params": {
                        "name": "build_carousel_deck",
                        "arguments": {
                            "slug": "demo_deck",
                            "slides": [
                                {"headline": "مرحبا بكم في الاستوديو", "body": "تصميم متناسق", "cta": "اسحب"},
                                {"headline": "Brand Grid Anchors", "body": "60/30/10 palette"},
                            ],
                        },
                    },
                },
                {
                    "jsonrpc": "2.0",
                    "id": 5,
                    "method": "tools/call",
                    "params": {
                        "name": "remove_masked_object",
                        "arguments": {"image_path": str(img_path), "mask_path": str(mask_path), "mode": "auto"},
                    },
                },
                {
                    "jsonrpc": "2.0",
                    "id": 6,
                    "method": "tools/call",
                    "params": {
                        "name": "match_reference_memory",
                        "arguments": {"image_path_or_b64": str(img_path), "top_k": 3},
                    },
                },
                {
                    "jsonrpc": "2.0",
                    "id": 7,
                    "method": "tools/call",
                    "params": {"name": "memory_search_and_learn", "arguments": {"action": "search", "query_or_entry": "arabic card", "top_k": 3}},
                },
            ]
            stdin_data = "\n".join(json.dumps(r) for r in requests) + "\n"
            proc = subprocess.run(
                [sys.executable, str(MCP_DIR / "server.py")],
                input=stdin_data,
                text=True,
                capture_output=True,
                env=env,
                timeout=30,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, msg=proc.stderr)
            replies = {json.loads(line)["id"]: json.loads(line) for line in proc.stdout.strip().splitlines() if line.strip()}
            self.assertEqual(len(replies), 7)

            tools = replies[2]["result"]["tools"]
            tool_names = {t["name"] for t in tools}
            self.assertEqual(len(tools), 27, f"Expected 27 tools, got {len(tools)}: {sorted(tool_names)}")
            self.assertEqual(len(tool_names), 27, "Duplicate tool names detected")
            for expected in (
                "search_free_assets",
                "insert_asset_layer",
                "remove_masked_object",
                "match_reference_memory",
                "build_carousel_deck",
                "init_design_project",
                "studio_get_instructions",
                "detect_overlaps",
                "snap_to_safe_area",
                "fit_text_to_box",
                "save_checkpoint",
            ):
                self.assertIn(expected, tool_names)

            # Verify structured folders created by init_design_project
            init_payload = json.loads(replies[3]["result"]["content"][0]["text"])
            self.assertFalse(replies[3]["result"]["isError"])
            for folder in ("01_Assets_Materials", "02_Reference", "03_Brand_Logo", "04_Exports"):
                self.assertTrue((root / "projects" / "demo_deck" / folder).is_dir())
            self.assertIn("01_Assets_Materials", init_payload["folders"])

            # Verify carousel deck manifest
            carousel = json.loads(replies[4]["result"]["content"][0]["text"])
            self.assertEqual(carousel["slide_count"], 2)
            self.assertEqual(carousel["slides"][0]["direction"], "rtl")
            self.assertEqual(carousel["slides"][1]["direction"], "ltr")

            # Verify remove_masked_object succeeded
            rm = json.loads(replies[5]["result"]["content"][0]["text"])
            self.assertTrue(rm["ok"])
            self.assertTrue(Path(rm["output_path"]).is_file())

            # Verify match_reference_memory & offline memory search
            mm = json.loads(replies[6]["result"]["content"][0]["text"])
            self.assertTrue(mm["ok"])
            self.assertGreaterEqual(len(mm["results"]), 1)

            ms = json.loads(replies[7]["result"]["content"][0]["text"])
            self.assertTrue(ms["ok"])
            self.assertGreaterEqual(len(ms["results"]), 1)

        # Peak RSS check (Linux ru_maxrss is in KB)
        peak_rss_mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0
        self.assertLess(peak_rss_mb, 1200.0, f"Peak RSS exceeded 1.2 GB limit: {peak_rss_mb:.1f} MB")


if __name__ == "__main__":
    unittest.main(verbosity=2)

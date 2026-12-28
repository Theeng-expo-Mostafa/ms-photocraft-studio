"""Regression tests for the 0.24.6 native subject recipes and explicit model mode."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

MCP_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(MCP_DIR))
import server  # noqa: E402
import studio_extensions  # noqa: E402


class TestNativeSubjectRecipes(unittest.TestCase):
    def test_both_recipes_use_native_selection_and_keep_background(self) -> None:
        db = server.load_recipes()["recipes"]
        for name in ("subject_cutout_offline", "separate_subject_and_clean_bg"):
            with self.subTest(recipe=name):
                steps = db[name]["steps"]
                commands = [s["tool"] for s in steps]
                self.assertIn("select.subject", commands)
                self.assertIn("layer.new.layerViaCopy", commands)
                self.assertFalse(any(c.startswith("mobde3.") for c in commands))
                self.assertNotIn("edit.fill", commands)
        clean = db["separate_subject_and_clean_bg"]["steps"]
        fill = next(s for s in clean if s["tool"] == "edit.contentAwareFill")
        self.assertEqual(fill["params"]["output"], "new")

    def test_live_already_deselected_is_not_a_recipe_failure(self) -> None:
        def desktop_request(method, params):
            command = params.get("command")
            if command == "select.subject":
                return {"ok": True, "result": {"selected": True}}
            if command == "select.deselect":
                return {"ok": False, "errorCode": "command_disabled", "reason": "no selection"}
            return {"ok": True, "result": {}}
        with patch.object(server.CLIENT, "call_protocol", side_effect=desktop_request):
            result = server.tool_run_recipe({"recipe_name": "subject_cutout_offline"})
        self.assertTrue(result["ok"])
        self.assertEqual(result["trace"][-1]["skipped"], "already deselected")

    def test_no_subject_stops_before_copying_background(self) -> None:
        def desktop_request(method, params):
            if method == "engine.execute" and params["command"] == "select.subject":
                return {"ok": True, "result": {"selected": False}}
            return {"ok": True, "result": {}}

        with patch.object(server.CLIENT, "call_protocol", side_effect=desktop_request):
            result = server.tool_run_recipe({"recipe_name": "subject_cutout_offline"})
        self.assertFalse(result["ok"])
        self.assertEqual(result["failed_step"], 0)
        self.assertEqual(len(result["trace"]), 1)
        self.assertFalse(result["trace"][0]["ok"])


class TestRemovalModelMode(unittest.TestCase):
    def test_auto_stays_lightweight_even_when_optional_model_is_present(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source, mask, output, model = (root/n for n in ("source.png", "mask.png", "output.png", "model.onnx"))
            Image.new("RGB", (12, 12), "#123456").save(source)
            Image.new("L", (12, 12), 0).save(mask)
            model.write_bytes(b"not needed in auto mode")
            outcome = studio_extensions.run_object_removal(source, mask, output, mode="auto", lama_model_path=model)
            self.assertTrue(outcome["engine_used"].startswith("fast-inpaint-"))
            self.assertTrue(output.is_file())
            self.assertIn("without AI model inference", outcome["fallback_reason"])

    def test_explicit_lama_missing_does_not_silently_use_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source, mask, output = root/"source.png", root/"mask.png", root/"output.png"
            Image.new("RGB", (12, 12), "#123456").save(source)
            Image.new("L", (12, 12), 255).save(mask)
            with self.assertRaisesRegex(RuntimeError, "LaMa"):
                studio_extensions.run_object_removal(
                    source, mask, output, mode="lama-onnx", lama_model_path=root/"missing.onnx"
                )
            self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()

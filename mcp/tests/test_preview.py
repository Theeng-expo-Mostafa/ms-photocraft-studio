"""Regression tests for live canvas preview through the scoped Rust export API."""
from __future__ import annotations

import base64
import hashlib
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

MCP_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(MCP_DIR))
import server  # noqa: E402


class TestLiveCanvasPreview(unittest.TestCase):
    def setUp(self) -> None:
        mode = patch.object(server, "PHOTOCRAFT_MODE", "live")
        mode.start()
        self.addCleanup(mode.stop)
        target_dir = tempfile.TemporaryDirectory(dir=server.ROOT)
        self.addCleanup(target_dir.cleanup)
        self.directory = Path(target_dir.name)
        self.output = self.directory / "preview.png"

    def test_live_preview_uses_supported_scoped_export_and_returns_pixels(self) -> None:
        # Simulate the current desktop's control boundary, not the preview implementation.
        def desktop_request(method, params):
            if method != "app.save":
                return {"ok": False, "error": "unknown command"}
            path = Path(params["path"])
            Image.new("RGB", (3, 2), "#124578").save(path)
            return {"ok": True, "result": {"path": str(path), "warnings": []}}

        self.output.write_bytes(b"previous-preview")
        with patch.object(server.CLIENT, "call_protocol", side_effect=desktop_request):
            preview = server.tool_get_preview({
                "output_path": str(self.output), "include_base64": True,
            })
        with Image.open(self.output) as image:
            self.assertEqual(image.size, (3, 2))
            self.assertEqual(image.getpixel((0, 0)), (18, 69, 120))
        png = self.output.read_bytes()
        self.assertEqual(preview["source"], "composite")
        self.assertEqual((preview["width"], preview["height"]), (3, 2))
        self.assertEqual(preview["bytes"], len(png))
        self.assertEqual(preview["sha256"], hashlib.sha256(png).hexdigest())
        self.assertEqual(base64.b64decode(preview["base64_png"]), png)
        self.assertEqual(list(self.directory.iterdir()), [self.output])

    def test_export_failure_preserves_prior_preview_and_cleans_partial_file(self) -> None:
        def failed_export(method, params):
            if method == "app.save":
                Path(params["path"]).write_bytes(b"partial")
            return {"ok": False, "error": "export failed"}

        previous = b"previous-preview"
        self.output.write_bytes(previous)
        with patch.object(server.CLIENT, "call_protocol", side_effect=failed_export):
            with self.assertRaisesRegex(RuntimeError, "export failed"):
                server.tool_get_preview({"output_path": str(self.output)})
        self.assertEqual(self.output.read_bytes(), previous)
        self.assertEqual(list(self.directory.iterdir()), [self.output])

    def test_malformed_export_does_not_replace_previous_preview(self) -> None:
        def malformed_export(method, params):
            if method != "app.save":
                return {"ok": False, "error": "unknown command"}
            Path(params["path"]).write_bytes(b"not a PNG")
            return {"ok": True, "result": {}}

        previous = b"previous-preview"
        self.output.write_bytes(previous)
        with patch.object(server.CLIENT, "call_protocol", side_effect=malformed_export):
            with self.assertRaises(OSError):
                server.tool_get_preview({"output_path": str(self.output)})
        self.assertEqual(self.output.read_bytes(), previous)
        self.assertEqual(list(self.directory.iterdir()), [self.output])


if __name__ == "__main__":
    unittest.main()

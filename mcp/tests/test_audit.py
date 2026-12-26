"""Regression tests exercising production boundaries missed by isolated port tests."""
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "mcp"))
import server
import design_qa
import qa_io
from test_design_qa import FakeRenderer


class BoundaryTests(unittest.TestCase):
    def test_project_recipe_uses_shared_lock_and_requires_scope(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with patch.multiple(server, BRAIN_DIR=root, RECIPES_FILE=root / "learned_recipes.json"), patch.object(
                server, "_memory_upsert_entry", return_value={"ok": True}
            ):
                args = dict(name="demo", project_slug="one", steps=[{"tool": "get_state"}])
                self.assertTrue(server.tool_save_learned_recipe(args)["saved"])
                self.assertTrue((root / ".research_writer.lock").exists())
                self.assertEqual(server.tool_run_recipe({"recipe_name": "demo"})["code"], "DENIED")
                self.assertEqual(server.tool_save_learned_recipe(dict(args, project_slug="two"))["code"], "DENIED")

    def test_renderer_font_and_snapshot_ports(self):
        with patch.object(server.CLIENT, "execute", return_value={"ok": True, "result": {"families": ["Amiri"]}}), patch.object(
            server, "list_local_font_files", return_value=[{"path": "custom/Local.ttf"}]
        ):
            self.assertEqual(server._QA_RENDERER.list_available_fonts(), ["Amiri", "Local"])
        self.assertIs(server._get_snapshot_adapter(), server._get_snapshot_adapter())

    def test_corrupt_receipt_cannot_be_replayed(self):
        with tempfile.TemporaryDirectory() as tmp:
            adapter = qa_io.FileSnapshotAdapter(Path(tmp), write_copy_fn=lambda p: p.write_bytes(b"sample"),
                                                reopen_verify_fn=lambda *args: True)
            args = ("request", "demo", "before", "revision", "layers")
            receipt = adapter.save_snapshot(*args)
            Path(receipt.path).write_bytes(b"bad")
            with self.assertRaises(ValueError):
                adapter.save_snapshot(*args)

    def test_chain_rejects_unrelated_revision_after_edit(self):
        chain = design_qa.EditChainState()
        chain.bind_checkpoint(design_qa.SnapshotReceipt("cp", "path", 1, "hash", "a"), "fp", "live")
        chain.record_edit("b")
        self.assertFalse(chain.verify_for_apply("cp", "unrelated", "live")[0])

    def test_fit_never_enlarges_small_text(self):
        layer = design_qa.LayerInfo(1, "label", True, False, False, False, design_qa.Box(120, 200, 100, 40),
                                    kind="text", text="Label", font="Amiri", font_size=6)
        out = design_qa.fit_text_to_box(dict(layer_id=1, box=[100, 150, 500, 220], zone="ig_4_5", min_px=8),
                                        FakeRenderer(layers=[layer]))
        self.assertEqual(out.get("code"), "NO_FIT")

    def test_manifest_matches_independent_research_pins(self):
        research = (ROOT / "specs/002-research-scout-qa-atn/research.md").read_text(encoding="utf8")
        folder = ROOT / "studio-brain/actions"
        manifest = json.loads((folder / "MANIFEST.json").read_text())
        for row in manifest["files"]:
            data = (folder / row["file"]).read_bytes()
            self.assertIn("|".join([row["repo"].split("/")[0], row["path"], str(len(data)),
                                    hashlib.sha256(data).hexdigest()]), research)
            self.assertIn(row["repo"] + "/tree/" + row["commit"], research)
        manifest["total_bytes"] += 1
        self.assertFalse(server.research_policy.validate_manifest_v1(manifest)[0])

    def test_failed_action_listing_is_not_success(self):
        with patch.object(server.CLIENT, "execute", return_value={"ok": False, "error": "offline"}):
            self.assertFalse(server.tool_run_action({"list_only": True})["ok"])

    def test_nested_action_dispatch_cannot_play_fixture(self):
        import base64
        data = base64.b64encode((server.ACTIONS_DIR / "test.atn").read_bytes()).decode()
        with patch.object(server.CLIENT, "call_protocol") as send:
            result = server.tool_photocraft_call({"method": "engine.execute", "params": {
                "command": "actions.load", "params": {"data": data}}})
            self.assertEqual(result["code"], "UNSUPPORTED")
            send.assert_not_called()

    def test_live_control_does_not_retry_ambiguous_mutation(self):
        client = server.ControlClient("localhost", 1)
        with patch.object(server, "_use_headless", return_value=False), patch.object(
            client, "_connect_and_auth"
        ), patch.object(client, "_send_raw", side_effect=ConnectionError()) as send:
            with self.assertRaises(RuntimeError):
                client.execute("layer.translate", {"dx": 1})
            send.assert_called_once()

    def test_rust_adapter_uses_explicit_layer_and_point_units(self):
        renderer = server._TextProbe(7)
        rows = {"ok": True, "result": {"layers": [{"id": 1, "visible": False, "children": [
            {"id": 7, "name": "title", "kind": "text", "bounds": [10, 20, 160, 70]}]}]}}
        info = {"ok": True, "result": {"text": "Title", "pxPerPt": 2,
                "runs": [{"style": {"font": "Amiri", "size": 20}}]}}
        with patch.object(server.CLIENT, "execute", side_effect=[rows, info, {"ok": True}, {"ok": True}]) as execute, patch.object(
            server.CLIENT, "get_commands", return_value=[{"id": "layer.translate"}, {"id": "type.setStyle"}]
        ):
            layers = renderer.list_layers()
            self.assertFalse(layers[1].visible)
            self.assertEqual(layers[1].font_size, 40)
            renderer.move_layer(7, 3, 5)
            execute.assert_called_with("layer.translate", {"layer": 7, "dx": 3, "dy": 5})
            renderer.set_text_size(7, 24, "rtl", "ar")
            execute.assert_called_with("type.setStyle", {"layer": 7, "size": 12, "direction": "rtl", "language": "ar"})

    def test_real_lock_and_cross_process_cache_invalidation(self):
        import sqlite3
        import time
        import research_store
        from test_research_store import _skill_payload
        with tempfile.TemporaryDirectory() as tmp:
            brain = Path(tmp)
            engine = research_store._default_memory_engine(brain)
            self.assertEqual(engine.db_path.name, server.VECTOR_MEMORY_DB.name)
            payload = _skill_payload()
            query = dict(query="editorial", project_slug=payload["project"])
            self.assertFalse(engine.search(**query)["results"])
            blocker = engine.connect()
            try:
                blocker.execute("BEGIN IMMEDIATE")
                start = time.monotonic()
                with self.assertRaises(sqlite3.OperationalError):
                    engine.upsert(kind="skill", content="blocked", title="blocked", key_slug="skill:blocked")
                self.assertLess(time.monotonic() - start, 2)
                self.assertEqual(engine.get_metrics()["retry_count"], 2)
            finally:
                blocker.rollback()
                blocker.close()
            for _ in range(2):
                self.assertTrue(research_store.promote_record(payload, brain_dir=brain)["ok"])
            self.assertEqual(len(engine.search(**query)["results"]), 1)
            with sqlite3.connect(engine.db_path) as db:
                self.assertEqual(db.execute("SELECT count(*) FROM memories_fts").fetchone()[0], 1)
            foreign = dict(payload, project="another")
            self.assertEqual(research_store.promote_record(foreign, brain_dir=brain)["code"], "CONFLICT")

    def test_all_safe_zones_repeat_and_brand_boundaries(self):
        sys.path.insert(0, str(ROOT / "scripts"))
        import validate_brand_consistency as brand
        for zone in design_qa.SAFE_ZONES:
            layer = design_qa.LayerInfo(7, "Title", True, False, False, False, design_qa.Box(0, 0, 40, 40))
            renderer = FakeRenderer(layers=[layer])
            args = {"layer_id": 7, "zone": zone}
            result = design_qa.snap_to_safe_area(args, renderer)
            from dataclasses import replace
            renderer.layers = [replace(layer, bounds=design_qa.Box(*result["after"]))]
            repeated = design_qa.snap_to_safe_area(args, renderer)
            self.assertEqual((repeated["dx"], repeated["dy"]), (0, 0))
        deck = json.loads((ROOT / "mcp/tests/fixtures/brand-clean.json").read_text())
        slide = deck["slides"][1]
        slide["colors"][0]["pixels"] = 550000
        slide["colors"][1]["pixels"] = 350000
        slide["colors"][2]["pixels"] = 100000
        slide["anchors"]["left"] = deck["slides"][0]["anchors"]["left"] + 2
        self.assertEqual(brand.validate_deck(deck)[0], 0)
        slide["colors"][0]["pixels"] -= 1
        slide["anchors"]["left"] += 1
        self.assertGreaterEqual(len(brand.validate_deck(deck)[1]["findings"]), 2)

    def test_memory_scope_and_invalid_metadata(self):
        import research_store
        with tempfile.TemporaryDirectory() as tmp:
            mem = research_store._default_memory_engine(Path(tmp))
            fields = dict(kind="skill", title="private", content="private", key_slug="skill:private")
            mem.upsert(**fields, metadata={"project": "alpha"})
            self.assertFalse(mem._row_visible_for_project("{", "", False))
            with self.assertRaises(PermissionError):
                mem.upsert(**fields, metadata={"project": "beta"})
            self.assertEqual(mem.delete("skill:private", "beta")["deleted"], 0)
            self.assertEqual(mem.delete("skill:private", "alpha")["deleted"], 1)

    def test_process_loss_at_publication_boundaries(self):
        import subprocess
        code = """
import os, sys, qa_io
from pathlib import Path
def crash_or_sync(fd):
    if sys.argv[2] == "flush":
        os._exit(73)
    os.fsync(fd)
def publish(src, dest):
    if sys.argv[2] == "rename":
        os._exit(73)
    os.rename(src, dest)
    os._exit(73)
store = qa_io.FileSnapshotAdapter(Path(sys.argv[1]), write_copy_fn=lambda p: p.write_bytes(b"snapshot"),
    reopen_verify_fn=lambda *args: True, fsync_fn=crash_or_sync, rename_dir_fn=publish)
store.save_snapshot("r", "demo", "label", "rev", "fp")
"""
        for point in ("flush", "rename", "ack"):
            with self.subTest(point=point), tempfile.TemporaryDirectory() as tmp:
                child = subprocess.run([sys.executable, "-c", code, tmp, point], cwd=ROOT / "mcp", timeout=10)
                self.assertEqual(child.returncode, 73)
                copies = []
                store = qa_io.FileSnapshotAdapter(Path(tmp), write_copy_fn=lambda p: (
                    copies.append(p), p.write_bytes(b"snapshot")), reopen_verify_fn=lambda *args: True)
                report = store.recover_on_restart("demo")
                self.assertEqual(report["valid_receipts"], int(point == "ack"))
                self.assertFalse(report["corrupt_dirs"])
                receipt = store.save_snapshot("r", "demo", "label", "rev", "fp")
                self.assertEqual(len(copies), int(point != "ack"))
                self.assertEqual(Path(receipt.path).read_bytes(), b"snapshot")

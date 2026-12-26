"""Crash-safe checkpoint, isolation, corruption, engine-change, and restore tests (T022, T024a)."""

from __future__ import annotations

import hashlib
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
MCP_DIR = REPO_ROOT / "mcp"
if str(MCP_DIR) not in sys.path:
    sys.path.insert(0, str(MCP_DIR))

import design_qa  # noqa: E402
import qa_io  # noqa: E402


class TestCrashSafeCheckpoints(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.projects_dir = Path(self.tmp.name) / "projects"
        self.projects_dir.mkdir(parents=True, exist_ok=True)
        self.payload = b"PCRAFT-TEST-SNAPSHOT-BYTES-V1"

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def _adapter(self, **kwargs: Any) -> qa_io.FileSnapshotAdapter:
        def default_copy(dst: Path) -> None:
            dst.write_bytes(self.payload)

        return qa_io.FileSnapshotAdapter(
            self.projects_dir,
            write_copy_fn=kwargs.pop("write_copy_fn", default_copy),
            reopen_verify_fn=kwargs.pop("reopen_verify_fn", lambda p, rev, fp: p.read_bytes() == self.payload),
            **kwargs,
        )

    def test_atomic_publication_receipt_replay_and_conflict(self) -> None:
        adapter = self._adapter()
        rec1 = adapter.save_snapshot("req-01", "demo", "pre_edit", "rev-1", "fp-aaa")
        self.assertEqual(rec1.bytes, len(self.payload))
        self.assertEqual(rec1.sha256, hashlib.sha256(self.payload).hexdigest())
        self.assertTrue(Path(rec1.path).is_file())

        # Identical request_id + digest replays committed receipt without overwriting.
        rec_replay = adapter.save_snapshot("req-01", "demo", "pre_edit", "rev-1", "fp-aaa")
        self.assertEqual(rec_replay.checkpoint_id, rec1.checkpoint_id)
        self.assertEqual(rec_replay.path, rec1.path)

        # Reusing request_id with different inputs raises CONFLICT.
        with self.assertRaises(ValueError) as ctx:
            adapter.save_snapshot("req-01", "demo", "pre_edit", "rev-2", "fp-bbb")
        self.assertIn("CONFLICT", str(ctx.exception))

        # No staging dirs remain after successful publish.
        cp_root = self.projects_dir / "demo" / "checkpoints"
        staging = [p for p in cp_root.iterdir() if p.name.startswith(qa_io.STAGING_PREFIX)]
        self.assertEqual(staging, [])

    def test_fsync_failure_and_process_loss_before_rename_leave_no_partial_pair(self) -> None:
        def fail_fsync(fd: int) -> None:
            raise OSError("simulated fsync disk failure")

        adapter = self._adapter(fsync_fn=fail_fsync)
        with self.assertRaises(OSError):
            adapter.save_snapshot("req-fail-1", "demo", "cp1", "rev-1", "fp-1")

        cp_root = self.projects_dir / "demo" / "checkpoints"
        self.assertEqual(list(cp_root.iterdir()), [])

        # Simulate crash before rename: orphaned staging dir left on disk; published dir stays intact.
        good = self._adapter().save_snapshot("req-good", "demo", "good_cp", "rev-1", "fp-1")
        orphan = cp_root / f"{qa_io.STAGING_PREFIX}crash-deadbeef"
        orphan.mkdir(parents=True)
        (orphan / qa_io.DOCUMENT_FILENAME).write_bytes(b"partial")

        fresh_adapter = self._adapter()
        rec = fresh_adapter.recover_on_restart("demo")
        self.assertEqual(rec["removed_staging"], [orphan.name])
        self.assertEqual(rec["valid_receipts"], 1)
        self.assertFalse(orphan.exists())
        # Lost acknowledgment recovered by request_id after restart!
        recovered = fresh_adapter.save_snapshot("req-good", "demo", "good_cp", "rev-1", "fp-1")
        self.assertEqual(recovered.checkpoint_id, good.checkpoint_id)

    def test_unsupported_durability_fails_explicitly(self) -> None:
        def unsupported_dir_sync(path: Path) -> None:
            raise NotImplementedError("dir fsync unsupported")

        adapter = self._adapter(fsync_dir_fn=unsupported_dir_sync)
        with self.assertRaises(NotImplementedError):
            adapter.save_snapshot("req-unsup", "demo", "cp1", "rev-1", "fp-1")

    def test_corruption_detected_and_working_copy_restore_preserves_snapshot(self) -> None:
        restored_copies: list[Path] = []

        def fake_restore(working_copy: Path, receipt: design_qa.SnapshotReceipt) -> dict[str, Any]:
            restored_copies.append(working_copy)
            self.assertNotEqual(str(working_copy), receipt.path)
            self.assertEqual(working_copy.read_bytes(), self.payload)
            return {"ok": True}

        adapter = self._adapter(restore_fn=fake_restore)
        receipt = adapter.save_snapshot("req-r1", "demo", "snap", "rev-5", "fp-5")
        out = adapter.restore_checkpoint(receipt.checkpoint_id)
        self.assertTrue(out["ok"])
        self.assertEqual(len(restored_copies), 1)
        self.assertTrue(Path(receipt.path).is_file())

        # Corrupt the published file -> verification & restore must refuse.
        Path(receipt.path).write_bytes(b"CORRUPTED")
        self.assertIsNone(adapter.get_verified_checkpoint(receipt.checkpoint_id))
        bad_restore = adapter.restore_checkpoint(receipt.checkpoint_id)
        self.assertFalse(bad_restore["ok"])

    def test_engine_switch_mid_chain_and_second_step_failure_restore(self) -> None:
        from test_design_qa import FakeRenderer

        layer = design_qa.LayerInfo("btn", "Button", True, False, False, False, design_qa.Box(0, 0, 120, 60))
        renderer = FakeRenderer(layers=[layer], engine_mode="live", revision="rev-10")
        adapter = self._adapter(restore_fn=lambda wc, r: {"ok": True})
        chain = design_qa.EditChainState()

        cp = design_qa.save_checkpoint(
            {"request_id": "req-chain-1", "project_slug": "demo", "name": "chain"},
            renderer,
            adapter,
            edit_chain=chain,
        )
        self.assertTrue(cp["ok"])

        # Switch engine mode mid-chain -> UNSUPPORTED
        renderer.engine_mode = "headless"
        switched = design_qa.snap_to_safe_area(
            {"layer_id": "btn", "zone": "ig_4_5", "apply": True, "checkpoint_id": cp["checkpoint_id"]},
            renderer,
            snapshot_port=adapter,
            edit_chain=chain,
        )
        self.assertEqual(switched["code"], "UNSUPPORTED")

        # Back to live, simulate move failure -> triggers restore cleanly
        renderer.engine_mode = "live"
        renderer.fail_move = True
        failed = design_qa.snap_to_safe_area(
            {"layer_id": "btn", "zone": "ig_4_5", "apply": True, "checkpoint_id": cp["checkpoint_id"]},
            renderer,
            snapshot_port=adapter,
            edit_chain=chain,
        )
        self.assertFalse(failed["ok"])
        self.assertEqual(failed["code"], "INTERNAL")
        self.assertTrue(Path(cp["path"]).is_file())


if __name__ == "__main__":
    unittest.main()

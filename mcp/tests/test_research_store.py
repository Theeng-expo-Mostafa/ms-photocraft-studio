"""Tests for research_store, hybrid_memory project isolation, v1 compatibility, and generation recovery (T012, T019a, T019c)."""

from __future__ import annotations

import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
BRAIN_DIR = REPO_ROOT / "studio-brain"
if str(BRAIN_DIR) not in sys.path:
    sys.path.insert(0, str(BRAIN_DIR))

import hybrid_memory  # noqa: E402
import research_policy  # noqa: E402
import research_store  # noqa: E402


def _skill_payload(
    *,
    rec_id: str = "skill_abc123",
    req_id: str = "req-1",
    project: str = "proj_alpha",
    tag: str = "editorial-layout",
    summary: str = "Balanced editorial layout grid adapted to brand palette.",
    generation: int | None = None,
    input_digest: str | None = None,
) -> dict:
    payload = {
        "id": rec_id,
        "request_id": req_id,
        "project": project,
        "tag": tag,
        "source_url": "https://github.com/adobe/skills",
        "commit": "0" * 40,
        "license": "Apache-2.0",
        "content_sha256": "b" * 64,
        "reviewed_at": "2026-12-26T05:00:00Z",
        "preview_sha256": "c" * 64,
        "revision": "rev-1",
        "kind": "skill",
        "summary": summary,
    }
    payload["input_digest"] = input_digest or research_policy.compute_digest(
        {"project": project, "tag": tag, "summary": summary}
    )
    if generation is not None:
        payload["generation"] = generation
    return payload


class TestResearchStoreAndMemory(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.brain = Path(self.tmp.name) / "studio-brain"
        self.brain.mkdir(parents=True, exist_ok=True)
        (self.brain / "learned_recipes.json").write_text(
            json.dumps({"schema_version": 2, "recipes": {"existing_global": {"description": "Keep me", "steps": [{"tool": "get_state", "params": {}}]}}}),
            encoding="utf-8",
        )
        self.mem = hybrid_memory.HybridMemoryEngine(
            db_path=self.brain / "vector-memory" / "memory.sqlite3",
            models_dir=self.brain / "vector-memory" / "models",
        )

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_promote_skill_idempotent_replay_and_conflict(self) -> None:
        p1 = _skill_payload()
        r1 = research_store.promote_record(p1, brain_dir=self.brain, memory_engine=self.mem)
        self.assertTrue(r1["ok"], r1)
        self.assertEqual(r1["action"], "written")
        self.assertEqual(r1["key_slug"], "skill:skill_abc123")
        self.assertTrue(r1["memory_indexed"])
        self.assertEqual(self.mem.pending_keys(), [])

        # Identical replay skips rewrite and keeps single record/key.
        r2 = research_store.promote_record(p1, brain_dir=self.brain, memory_engine=self.mem)
        self.assertTrue(r2["ok"])
        self.assertEqual(r2["action"], "skipped_identical")

        # Same request_id with different input_digest fails CONFLICT.
        conflict = _skill_payload(summary="Tampered summary with same request_id")
        rc = research_store.promote_record(conflict, brain_dir=self.brain, memory_engine=self.mem)
        self.assertFalse(rc["ok"])
        self.assertEqual(rc["code"], "CONFLICT")

        # Stale generation rejected.
        stale = _skill_payload(req_id="req-old", summary="Old gen", generation=1)
        rs = research_store.promote_record(stale, brain_dir=self.brain, memory_engine=self.mem)
        self.assertFalse(rs["ok"])
        self.assertEqual(rs["code"], "STALE_GENERATION")

    def test_v1_unknown_field_retention_and_incompatible_version_refusal(self) -> None:
        p1 = _skill_payload(rec_id="v1_compat", req_id="req-v1")
        r1 = research_store.promote_record(p1, brain_dir=self.brain, memory_engine=self.mem)
        self.assertTrue(r1["ok"])

        skill_path = self.brain / "imported_skills" / "v1_compat.json"
        doc = json.loads(skill_path.read_text(encoding="utf-8"))
        doc["future_meta"] = {"nested_unknown": [1, 2, 3]}
        skill_path.write_text(json.dumps(doc), encoding="utf-8")

        # Update with generation 2 preserves unknown nested fields.
        p2 = _skill_payload(
            rec_id="v1_compat",
            req_id="req-v2",
            summary="Updated generation 2 editorial layout guidance.",
            generation=2,
        )
        r2 = research_store.promote_record(p2, brain_dir=self.brain, memory_engine=self.mem)
        self.assertTrue(r2["ok"], r2)
        updated = json.loads(skill_path.read_text(encoding="utf-8"))
        self.assertEqual(updated["version"], 1)
        self.assertEqual(updated["generation"], 2)
        self.assertEqual(updated["future_meta"], {"nested_unknown": [1, 2, 3]})

        # Incompatible version refuses without writing.
        updated["version"] = 99
        skill_path.write_text(json.dumps(updated), encoding="utf-8")
        p3 = _skill_payload(rec_id="v1_compat", req_id="req-v3", summary="Should fail", generation=3)
        r3 = research_store.promote_record(p3, brain_dir=self.brain, memory_engine=self.mem)
        self.assertFalse(r3["ok"])
        self.assertEqual(r3["code"], "INVALID_SCHEMA")
        self.assertEqual(json.loads(skill_path.read_text(encoding="utf-8"))["version"], 99)

    def test_recipe_promotion_writes_v2_scout_prefix_and_rejects_unsafe_steps(self) -> None:
        unsafe = {
            **_skill_payload(rec_id="bad_rec", req_id="req-bad"),
            "kind": "recipe",
            "steps": [{"tool": "run_action", "params": {"atn_file": "evil.atn"}}],
        }
        res_bad = research_store.promote_record(unsafe, brain_dir=self.brain, memory_engine=self.mem)
        self.assertFalse(res_bad["ok"])
        self.assertEqual(res_bad["code"], "INVALID_INPUT")

        good_recipe = {
            **_skill_payload(rec_id="clean_fit", req_id="req-rec-1"),
            "kind": "recipe",
            "description": "Snap and preview safe layout",
            "steps": [{"tool": "snap_to_safe_area", "params": {"layer_id": "headline", "zone": "ig_4_5"}}],
        }
        good_recipe["input_digest"] = research_policy.compute_digest(good_recipe["steps"])
        res_ok = research_store.promote_record(good_recipe, brain_dir=self.brain, memory_engine=self.mem)
        self.assertTrue(res_ok["ok"], res_ok)
        self.assertEqual(res_ok["key_slug"], "recipe:scout_clean_fit")

        db = json.loads((self.brain / "learned_recipes.json").read_text(encoding="utf-8"))
        self.assertEqual(db["schema_version"], 2)
        self.assertIn("existing_global", db["recipes"])
        self.assertIn("scout_clean_fit", db["recipes"])

    def test_project_scoped_filtering_before_ranking(self) -> None:
        self.mem.upsert(
            kind="recipe",
            title="global_card",
            content="arabic editorial card safe zone",
            tags=["editorial"],
            metadata={},
            key_slug="recipe:global_card",
        )
        pa = _skill_payload(rec_id="alpha_only", req_id="req-a", project="proj_alpha", summary="unique alpha arabic editorial technique")
        pb = _skill_payload(rec_id="beta_only", req_id="req-b", project="proj_beta", summary="unique beta arabic editorial technique")
        research_store.promote_record(pa, brain_dir=self.brain, memory_engine=self.mem)
        research_store.promote_record(pb, brain_dir=self.brain, memory_engine=self.mem)

        hits_a = self.mem.search("arabic editorial technique", top_k=10, project_slug="proj_alpha")["results"]
        slugs_a = {r["key_slug"] for r in hits_a}
        self.assertIn("recipe:global_card", slugs_a)
        self.assertIn("skill:alpha_only", slugs_a)
        self.assertNotIn("skill:beta_only", slugs_a)

        hits_global = self.mem.search("arabic editorial technique", top_k=10)["results"]
        slugs_g = {r["key_slug"] for r in hits_global}
        self.assertIn("recipe:global_card", slugs_g)
        self.assertNotIn("skill:alpha_only", slugs_g)
        self.assertNotIn("skill:beta_only", slugs_g)

    def test_interrupted_indexing_retains_pending_bypasses_cache_and_reconciles(self) -> None:
        # Warm cache for proj_alpha
        self.mem.search("editorial layout", top_k=5, project_slug="proj_alpha")
        self.assertEqual(self.mem.get_metrics()["cache_entries"], 1)

        p = _skill_payload(rec_id="pending_skill", req_id="req-pend", project="proj_alpha")
        with mock.patch.object(
            self.mem,
            "upsert",
            side_effect=sqlite3.OperationalError("database is locked"),
        ):
            res = research_store.promote_record(p, brain_dir=self.brain, memory_engine=self.mem)
        self.assertTrue(res["ok"])
        self.assertFalse(res["memory_indexed"])
        self.assertTrue(res["pending"])
        self.assertIn("skill:pending_skill", self.mem.pending_keys("proj_alpha"))

        # Searching while pending must bypass cache.
        bypasses_before = self.mem.get_metrics()["cache_bypasses"]
        self.mem.search("editorial layout", top_k=5, project_slug="proj_alpha")
        self.assertGreater(self.mem.get_metrics()["cache_bypasses"], bypasses_before)

        # Reconcile from authoritative JSON clears pending key and indexes entry.
        rec = research_store.reconcile_pending(brain_dir=self.brain, memory_engine=self.mem)
        self.assertTrue(rec["ok"], rec)
        self.assertEqual(rec["pending"], [])
        self.assertEqual(self.mem.pending_keys(), [])
        hits = self.mem.search("editorial layout", top_k=5, project_slug="proj_alpha")["results"]
        self.assertTrue(any(h["key_slug"] == "skill:pending_skill" for h in hits))

        metrics = self.mem.get_metrics()
        self.assertIn("write_latency_p95_ms", metrics)
        self.assertIn("write_latency_p99_ms", metrics)

    def test_busy_retry_budget_max_two_retries(self) -> None:
        attempts = {"n": 0}
        orig_connect = self.mem.connect

        def flaky_connect(*, busy_timeout_ms: int = 250, isolation_level: str | None = "") -> sqlite3.Connection:
            attempts["n"] += 1
            if attempts["n"] <= 2:
                raise sqlite3.OperationalError("database is locked")
            return orig_connect(busy_timeout_ms=busy_timeout_ms, isolation_level=isolation_level)

        with mock.patch.object(self.mem, "connect", side_effect=flaky_connect):
            res = self.mem.upsert(
                kind="skill",
                title="retry_ok",
                content="retried cleanly",
                key_slug="skill:retry_ok",
                generation=1,
            )
        self.assertTrue(res["ok"])
        self.assertEqual(self.mem.get_metrics()["retry_count"], 2)

    def test_stale_generation_rejected_in_hybrid_memory(self) -> None:
        self.mem.upsert(
            kind="skill",
            title="gen_test",
            content="generation 3 content",
            key_slug="skill:gen_test",
            generation=3,
            content_hash="3" * 64,
        )
        stale = self.mem.upsert(
            kind="skill",
            title="gen_test",
            content="generation 2 content",
            key_slug="skill:gen_test",
            generation=2,
            content_hash="2" * 64,
        )
        self.assertTrue(stale.get("skipped"))
        self.assertEqual(stale.get("reason"), "stale_generation")
        self.assertEqual(self.mem.get_metrics()["stale_rejected_count"], 1)

    def test_stdin_cli_rejects_duplicate_json_keys(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(BRAIN_DIR / "research_store.py")],
            input='{"id":"a","id":"b"}',
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 1)
        out = json.loads(proc.stdout)
        self.assertFalse(out["ok"])
        self.assertEqual(out["code"], "INVALID_INPUT")


if __name__ == "__main__":
    unittest.main()

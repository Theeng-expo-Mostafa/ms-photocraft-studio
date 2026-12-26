"""Durable storage adapter and validated stdin promotion CLI for Research Store.

Clean Architecture boundary:
- Depends inward on research_policy (pure DTOs & validation) and hybrid_memory (SQLite adapter).
- Shares one interprocess writer lock file with mcp/server.py save_learned_recipe.
- Approved JSON files (imported_skills/<id>.json v1, learned_recipes.json v2) are authoritative.
- Pending journal entries are recovery hints reconciled idempotently into HybridMemoryEngine.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import hybrid_memory  # noqa: E402
import research_policy  # noqa: E402

MAX_STDIN_BYTES = 65_536
DEFAULT_LOCK_TIMEOUT_S = 5.0


def _fsync_dir(directory: Path) -> None:
    """Best-effort fsync of directory metadata (strict on POSIX)."""
    try:
        fd = os.open(str(directory), os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    except OSError:
        if os.name != "nt":
            raise


def atomic_write_json_durable(path: Path, data: Any) -> None:
    """Write JSON atomically via sibling temp file + flush + fsync + os.replace + dir fsync."""
    path.parent.mkdir(parents=True, exist_ok=True)
    encoded = (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(encoded)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(str(tmp_path), str(path))
        _fsync_dir(path.parent)
    except Exception:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except OSError:
            pass
        raise


def _ensure_under(target: Path, base_dir: Path) -> Path:
    resolved_base = base_dir.resolve()
    resolved_target = target.resolve()
    resolved_target.relative_to(resolved_base)
    return resolved_target


@contextmanager
def writer_lock(lock_path: Path, timeout_s: float = DEFAULT_LOCK_TIMEOUT_S) -> Iterator[None]:
    """Shared interprocess advisory file lock for research_store and save_learned_recipe."""
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic() + max(0.05, timeout_s)
    handle = open(lock_path, "a+b")
    locked = False
    try:
        if os.name == "nt":
            import msvcrt  # type: ignore

            while True:
                try:
                    handle.seek(0)
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                    locked = True
                    break
                except OSError:
                    if time.monotonic() >= deadline:
                        raise TimeoutError("Timed out acquiring shared research writer lock")
                    time.sleep(0.02)
        else:
            import fcntl

            while True:
                try:
                    fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                    locked = True
                    break
                except BlockingIOError:
                    if time.monotonic() >= deadline:
                        raise TimeoutError("Timed out acquiring shared research writer lock")
                    time.sleep(0.02)
        yield
    finally:
        if locked:
            try:
                if os.name == "nt":
                    import msvcrt  # type: ignore

                    handle.seek(0)
                    msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    import fcntl

                    fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
            except OSError:
                pass
        handle.close()


def _lock_file(brain_dir: Path) -> Path:
    return brain_dir / ".research_writer.lock"


def _pending_file(brain_dir: Path) -> Path:
    return brain_dir / ".research_pending.json"


def _skills_dir(brain_dir: Path) -> Path:
    return brain_dir / "imported_skills"


def _recipes_file(brain_dir: Path) -> Path:
    return brain_dir / "learned_recipes.json"


def _default_memory_engine(brain_dir: Path) -> hybrid_memory.HybridMemoryEngine:
    vm_dir = brain_dir / "vector-memory"
    return hybrid_memory.HybridMemoryEngine(
        db_path=vm_dir / "memory.sqlite",
        models_dir=vm_dir / "models",
    )


def _read_pending_journal(brain_dir: Path) -> dict[str, dict[str, Any]]:
    path = _pending_file(brain_dir)
    if not path.is_file():
        return {}
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, dict) and isinstance(raw.get("pending"), dict):
        return {str(k): dict(v) for k, v in raw["pending"].items() if isinstance(v, dict)}
    return {}


def _write_pending_journal(brain_dir: Path, pending: dict[str, dict[str, Any]]) -> None:
    atomic_write_json_durable(
        _pending_file(brain_dir),
        {"version": 1, "pending": pending},
    )


def _load_existing_skill(path: Path) -> dict[str, Any] | None:
    if not path.is_file():
        return None
    doc = research_policy.parse_strict_json(path.read_text(encoding="utf-8"))
    ok, err = research_policy.validate_v1_document(doc, kind="imported_skill")
    if not ok:
        raise ValueError(err)
    return doc


def _load_recipes_db(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {"schema_version": 2, "recipes": {}}
    doc = research_policy.parse_strict_json(path.read_text(encoding="utf-8"))
    if not isinstance(doc, dict):
        raise ValueError("learned_recipes.json must be a JSON object")
    ver = doc.get("schema_version")
    if isinstance(ver, bool) or not isinstance(ver, int) or ver not in (1, 2):
        raise ValueError(f"Unsupported learned_recipes.json schema_version: {ver}")
    recipes = doc.get("recipes")
    if not isinstance(recipes, dict):
        raise ValueError("learned_recipes.json missing recipes object")
    return doc


def _index_single_record(
    memory_engine: hybrid_memory.HybridMemoryEngine,
    record: dict[str, Any],
) -> dict[str, Any]:
    kind = str(record["kind"])
    rec_id = str(record["id"])
    key_slug = research_policy.record_key_slug(rec_id, kind)
    if kind == "skill":
        title = str(record.get("tag") or rec_id)
        content = str(record.get("summary") or "").strip()
        tags = ["skill", "scout", str(record.get("tag") or "")]
    else:
        rname = research_policy.recipe_name_for_id(rec_id)
        title = rname
        desc = str(record.get("description") or "").strip()
        steps_txt = json.dumps(record.get("steps") or [], ensure_ascii=False)
        content = f"{rname}\n{desc}\nSteps: {steps_txt}".strip()
        tags = ["recipe", "scout", str(record.get("tag") or "")]
    meta = {
        "project": str(record.get("project") or ""),
        "tag": str(record.get("tag") or ""),
        "request_id": str(record.get("request_id") or ""),
        "input_digest": str(record.get("input_digest") or ""),
        "content_sha256": str(record.get("content_sha256") or ""),
        "generation": int(record.get("generation", 1)),
        "source_url": str(record.get("source_url") or ""),
        "commit": str(record.get("commit") or ""),
        "license": str(record.get("license") or ""),
        "preview_sha256": str(record.get("preview_sha256") or ""),
        "revision": str(record.get("revision") or ""),
        "reviewed_at": str(record.get("reviewed_at") or ""),
    }
    return memory_engine.upsert(
        kind=kind,
        title=title,
        content=content,
        tags=[t for t in tags if t],
        metadata=meta,
        key_slug=key_slug,
        generation=meta["generation"],
        content_hash=meta["input_digest"] or meta["content_sha256"],
    )


def load_approved_records(brain_dir: Path) -> list[dict[str, Any]]:
    """Load all authoritative approved v1 skills and v2 scout_* recipes from disk."""
    records: list[dict[str, Any]] = []
    sdir = _skills_dir(brain_dir)
    if sdir.is_dir():
        for sp in sorted(sdir.glob("*.json")):
            doc = _load_existing_skill(sp)
            if doc is not None:
                records.append(doc)
    rpath = _recipes_file(brain_dir)
    if rpath.is_file():
        db = _load_recipes_db(rpath)
        for rname, rec in sorted((db.get("recipes") or {}).items()):
            if isinstance(rname, str) and rname.startswith("scout_") and isinstance(rec, dict):
                if rec.get("id") and rec.get("kind") == "recipe":
                    records.append(rec)
    return records


def promote_record(
    payload: Any,
    brain_dir: Path | None = None,
    memory_engine: hybrid_memory.HybridMemoryEngine | None = None,
    lock_timeout_s: float = DEFAULT_LOCK_TIMEOUT_S,
) -> dict[str, Any]:
    """Validate and atomically promote one reviewed research record under the shared writer lock."""
    ok, err = research_policy.validate_promotion_payload(payload)
    if not ok:
        return {"ok": False, "code": "INVALID_INPUT", "message": err}

    target_brain = Path(brain_dir) if brain_dir is not None else SCRIPT_DIR
    mem = memory_engine if memory_engine is not None else _default_memory_engine(target_brain)
    rec_id = str(payload["id"])
    kind = str(payload["kind"])
    key_slug = research_policy.record_key_slug(rec_id, kind)
    req_id = str(payload["request_id"])
    input_digest = str(payload["input_digest"])
    project = str(payload["project"])

    try:
        with writer_lock(_lock_file(target_brain), timeout_s=lock_timeout_s):
            if kind == "skill":
                sdir = _skills_dir(target_brain)
                sdir.mkdir(parents=True, exist_ok=True)
                target_path = _ensure_under(sdir / f"{rec_id}.json", sdir)
                existing_doc = _load_existing_skill(target_path)
                existing_entry = existing_doc
                recipes_db: dict[str, Any] | None = None
            else:
                target_path = _ensure_under(_recipes_file(target_brain), target_brain)
                recipes_db = _load_recipes_db(target_path)
                rname = research_policy.recipe_name_for_id(rec_id)
                raw_entry = recipes_db.get("recipes", {}).get(rname)
                existing_entry = raw_entry if isinstance(raw_entry, dict) else None
                existing_doc = recipes_db

            if existing_entry and (existing_entry.get("project") != project or existing_entry.get("id") != rec_id):
                return {"ok": False, "code": "CONFLICT", "message": "Record ownership mismatch"}
            existing_gen = int(existing_entry.get("generation", 0)) if isinstance(existing_entry, dict) else 0
            requested_gen = payload.get("generation")
            incoming_gen = int(requested_gen) if isinstance(requested_gen, int) and not isinstance(requested_gen, bool) else (existing_gen + 1)

            decision = research_policy.decide_replay_action(
                existing=existing_entry,
                incoming_request_id=req_id,
                incoming_digest=input_digest,
                incoming_generation=incoming_gen,
            )

            if decision == "reject_conflict":
                return {
                    "ok": False,
                    "code": "CONFLICT",
                    "message": f"request_id '{req_id}' was already used with a different input_digest",
                }
            if decision == "reject_stale":
                return {
                    "ok": False,
                    "code": "STALE_GENERATION",
                    "message": f"Incoming generation {incoming_gen} is not newer than existing generation {existing_gen}",
                }

            pending = _read_pending_journal(target_brain)

            if decision == "skip_identical":
                # Keep durable file untouched; reconcile memory only if pending hint exists.
                memory_indexed = True
                mem_warning = ""
                if key_slug in pending and existing_entry is not None:
                    mem.mark_pending(key_slug, int(existing_entry.get("generation", existing_gen or 1)), project)
                    try:
                        _index_single_record(mem, existing_entry)
                        pending.pop(key_slug, None)
                        _write_pending_journal(target_brain, pending)
                        mem.clear_pending(key_slug)
                    except Exception as exc:
                        memory_indexed = False
                        mem_warning = str(exc)[:200]
                out: dict[str, Any] = {
                    "ok": True,
                    "action": "skipped_identical",
                    "id": rec_id,
                    "key_slug": key_slug,
                    "generation": int(existing_entry.get("generation", existing_gen)) if existing_entry else incoming_gen,
                    "request_id": req_id,
                    "path": str(target_path),
                    "memory_indexed": memory_indexed,
                }
                if not memory_indexed:
                    out["pending"] = True
                    out["memory_warning"] = mem_warning
                return out

            # Build canonical record preserving unknown nested fields on update.
            base_fields: dict[str, Any] = {
                "id": rec_id,
                "request_id": req_id,
                "input_digest": input_digest,
                "generation": incoming_gen,
                "project": project,
                "tag": str(payload["tag"]),
                "source_url": str(payload["source_url"]),
                "commit": str(payload["commit"]),
                "license": str(payload["license"]),
                "content_sha256": str(payload["content_sha256"]),
                "reviewed_at": str(payload["reviewed_at"]),
                "preview_sha256": str(payload["preview_sha256"]),
                "revision": str(payload["revision"]),
                "kind": kind,
            }
            if kind == "skill":
                base_fields["version"] = 1
                base_fields["summary"] = str(payload["summary"]).strip()
                to_write = research_policy.merge_preserving_unknown(existing_doc, base_fields)
                record_for_index = to_write
            else:
                rname = research_policy.recipe_name_for_id(rec_id)
                base_fields["description"] = str(payload.get("description") or f"Scout-learned workflow for {payload['tag']}")
                base_fields["notes"] = str(payload.get("notes") or "")
                base_fields["defaults"] = dict(payload.get("defaults") or {}) if isinstance(payload.get("defaults"), dict) else {}
                base_fields["steps"] = list(payload["steps"])
                merged_recipe = research_policy.merge_preserving_unknown(existing_entry, base_fields)
                assert recipes_db is not None
                to_write = dict(recipes_db)
                to_write["schema_version"] = 2
                next_recipes = dict(to_write.get("recipes") or {})
                next_recipes[rname] = merged_recipe
                to_write["recipes"] = next_recipes
                record_for_index = merged_recipe

            # Record pending hint BEFORE durable file write so crash recovery sees it.
            ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            pending[key_slug] = {
                "id": rec_id,
                "request_id": req_id,
                "generation": incoming_gen,
                "project": project,
                "kind": kind,
                "path": str(target_path),
                "enqueued_at": ts,
            }
            _write_pending_journal(target_brain, pending)
            mem.mark_pending(key_slug, incoming_gen, project)

            # Atomic durable file write (authoritative).
            atomic_write_json_durable(target_path, to_write)

            # Index into HybridMemoryEngine; retain pending hint on failure/exhaustion.
            memory_indexed = False
            mem_warning = ""
            try:
                _index_single_record(mem, record_for_index)
                memory_indexed = True
                pending.pop(key_slug, None)
                _write_pending_journal(target_brain, pending)
                mem.clear_pending(key_slug)
            except Exception as exc:
                memory_indexed = False
                mem_warning = str(exc)[:200]
                pending[key_slug]["last_error"] = mem_warning
                _write_pending_journal(target_brain, pending)

            out = {
                "ok": True,
                "action": "written",
                "id": rec_id,
                "key_slug": key_slug,
                "generation": incoming_gen,
                "request_id": req_id,
                "path": str(target_path),
                "memory_indexed": memory_indexed,
            }
            if not memory_indexed:
                out["pending"] = True
                out["memory_warning"] = mem_warning
            return out
    except TimeoutError as exc:
        return {"ok": False, "code": "LOCK_TIMEOUT", "message": str(exc)[:200]}
    except ValueError as exc:
        return {"ok": False, "code": "INVALID_SCHEMA", "message": str(exc)[:200]}


def reconcile_pending(
    brain_dir: Path | None = None,
    memory_engine: hybrid_memory.HybridMemoryEngine | None = None,
    lock_timeout_s: float = DEFAULT_LOCK_TIMEOUT_S,
) -> dict[str, Any]:
    """Reconcile HybridMemoryEngine SQLite + FTS from authoritative approved JSON files."""
    target_brain = Path(brain_dir) if brain_dir is not None else SCRIPT_DIR
    mem = memory_engine if memory_engine is not None else _default_memory_engine(target_brain)
    try:
        with writer_lock(_lock_file(target_brain), timeout_s=lock_timeout_s):
            pending = _read_pending_journal(target_brain)
            approved = load_approved_records(target_brain)
            res = mem.reconcile_from_approved(approved)
            approved_slugs = {
                research_policy.record_key_slug(str(r["id"]), str(r["kind"]))
                for r in approved
                if r.get("id") and r.get("kind") in ("skill", "recipe")
            }
            if res.get("ok"):
                for slug in list(pending.keys()):
                    if slug in approved_slugs:
                        pending.pop(slug, None)
                        mem.clear_pending(slug)
                _write_pending_journal(target_brain, pending)
            return {
                "ok": bool(res.get("ok")),
                "reconciled": int(res.get("reconciled", 0)),
                "skipped": int(res.get("skipped", 0)),
                "pending": sorted(pending.keys()),
                "errors": list(res.get("errors") or []),
            }
    except Exception as exc:
        return {"ok": False, "code": "INTERNAL", "message": str(exc)[:200], "pending": []}


def main() -> int:
    raw_bytes = sys.stdin.buffer.read(MAX_STDIN_BYTES + 1)
    if len(raw_bytes) > MAX_STDIN_BYTES:
        sys.stdout.write(json.dumps({"ok": False, "code": "INVALID_INPUT", "message": "stdin payload exceeds 64 KiB"}) + "\n")
        return 1
    try:
        text = raw_bytes.decode("utf-8")
        payload = research_policy.parse_strict_json(text)
    except Exception as exc:
        sys.stdout.write(json.dumps({"ok": False, "code": "INVALID_INPUT", "message": str(exc)[:200]}) + "\n")
        return 1
    result = promote_record(payload)
    sys.stdout.write(json.dumps(result, ensure_ascii=False) + "\n")
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())

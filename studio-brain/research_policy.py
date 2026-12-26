"""Pure domain policies, immutable DTOs, and schema v1 evolution rules for Research Store.

Clean Architecture boundary:
- Zero imports from sqlite3, subprocess, requests, mcp, or filesystem writers.
- Used by studio-brain/research_store.py and studio-brain/hybrid_memory.py adapters.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from typing import Any

ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
RFC3339_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$")

SUPPORTED_SCHEMA_VERSION = 1

SAFE_LOCAL_STEP_TOOLS: frozenset[str] = frozenset(
    {
        "add_styled_text_layer",
        "snap_to_safe_area",
        "fit_text_to_box",
        "detect_overlaps",
        "get_state",
        "get_preview",
        "photocraft_call",
    }
)

FORBIDDEN_STEP_COMMANDS: frozenset[str] = frozenset(
    {
        "actions.load",
        "actions.play",
        "app.open",
        "app.save",
        "run_action",
        "run_recipe",
        "open_file",
        "save_document",
    }
)


@dataclass(frozen=True)
class SourceEvidence:
    repo: str
    commit: str
    path: str
    content_sha256: str


@dataclass(frozen=True)
class PromotionRecord:
    id: str
    request_id: str
    input_digest: str
    generation: int
    project: str
    tag: str
    source_url: str
    commit: str
    license: str
    content_sha256: str
    reviewed_at: str
    preview_sha256: str
    revision: str
    kind: str  # "skill" | "recipe"
    summary: str = ""
    steps: tuple[dict[str, Any], ...] = ()
    extra: tuple[tuple[str, Any], ...] = ()


def canonical_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def compute_digest(obj: Any) -> str:
    return hashlib.sha256(canonical_json(obj).encode("utf-8")).hexdigest()


def is_valid_id(value: Any) -> bool:
    return isinstance(value, str) and bool(ID_RE.match(value))


def validate_v1_document(doc: Any, *, kind: str) -> tuple[bool, str]:
    """Validate integer version == 1 at root while preserving unknown nested fields."""
    if not isinstance(doc, dict):
        return False, f"{kind} must be a JSON object"
    version = doc.get("version")
    if isinstance(version, bool) or not isinstance(version, int):
        return False, f"{kind} missing integer version"
    if version != SUPPORTED_SCHEMA_VERSION:
        return False, f"Unsupported {kind} version: {version} (expected {SUPPORTED_SCHEMA_VERSION})"
    return True, ""


def validate_local_steps(steps: Any) -> tuple[bool, str]:
    if not isinstance(steps, list) or len(steps) == 0 or len(steps) > 32:
        return False, "steps must be a non-empty list (max 32)"
    for idx, step in enumerate(steps):
        if not isinstance(step, dict):
            return False, f"step[{idx}] must be an object"
        tool = step.get("tool")
        params = step.get("params", {})
        if not isinstance(tool, str) or tool not in SAFE_LOCAL_STEP_TOOLS:
            return False, f"step[{idx}] tool '{tool}' is not in the safe local allowlist"
        if not isinstance(params, dict):
            return False, f"step[{idx}] params must be an object"
        if tool == "photocraft_call":
            cmd = str(params.get("command", ""))
            if not cmd or cmd in FORBIDDEN_STEP_COMMANDS or cmd.startswith("actions.") or cmd.startswith("app."):
                return False, f"step[{idx}] forbidden photocraft_call command '{cmd}'"
        # Reject file paths or script fields in params
        for k, v in params.items():
            if k in {"path", "file", "file_path", "atn_file", "script", "shell", "command_line"}:
                return False, f"step[{idx}] disallowed parameter '{k}'"
            if isinstance(v, str) and ("../" in v or "..\\" in v):
                return False, f"step[{idx}] path traversal pattern in parameter '{k}'"
    return True, ""


def validate_promotion_payload(payload: Any) -> tuple[bool, str]:
    if not isinstance(payload, dict):
        return False, "Promotion payload must be a JSON object"
    required_ids = ("id", "request_id", "project", "tag")
    for field in required_ids:
        if not is_valid_id(payload.get(field)):
            return False, f"Invalid or missing '{field}'"
    if not SHA256_RE.match(str(payload.get("input_digest", ""))):
        return False, "Invalid input_digest (expected 64-hex SHA-256)"
    if not SHA256_RE.match(str(payload.get("content_sha256", ""))):
        return False, "Invalid content_sha256 (expected 64-hex SHA-256)"
    if not SHA256_RE.match(str(payload.get("preview_sha256", ""))):
        return False, "Invalid preview_sha256 (expected 64-hex SHA-256)"
    if not COMMIT_RE.match(str(payload.get("commit", ""))):
        return False, "Invalid commit (expected 40-hex SHA-1)"
    if not RFC3339_RE.match(str(payload.get("reviewed_at", ""))):
        return False, "Invalid reviewed_at (expected UTC RFC3339)"
    if not isinstance(payload.get("revision"), str) or not payload["revision"].strip():
        return False, "Missing revision"
    if not isinstance(payload.get("license"), str) or not payload["license"].strip():
        return False, "Missing license"
    source_url = str(payload.get("source_url", ""))
    if not source_url.startswith("https://"):
        return False, "source_url must use https://"
    kind = payload.get("kind")
    if kind not in ("skill", "recipe"):
        return False, "kind must be 'skill' or 'recipe'"
    if kind == "skill":
        summary = payload.get("summary")
        if not isinstance(summary, str) or not summary.strip() or len(summary) > 2000:
            return False, "skill promotion requires bounded non-empty summary"
    else:
        ok_steps, err_steps = validate_local_steps(payload.get("steps"))
        if not ok_steps:
            return False, err_steps
    if "generation" in payload and payload["generation"] is not None:
        gen = payload["generation"]
        if isinstance(gen, bool) or not isinstance(gen, int) or gen < 1:
            return False, "generation must be a positive integer"
    return True, ""


def parse_strict_json(raw: str) -> Any:
    """Parse JSON while rejecting duplicate keys and non-finite constants (NaN/Infinity)."""
    if not isinstance(raw, str):
        raise ValueError("JSON input must be text")

    def _reject_duplicates(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        obj: dict[str, Any] = {}
        for k, v in pairs:
            if k in obj:
                raise ValueError(f"Duplicate JSON key: {k!r}")
            obj[k] = v
        return obj

    def _reject_nonfinite(token: str) -> Any:
        raise ValueError(f"Non-finite JSON number not allowed: {token}")

    return json.loads(raw, object_pairs_hook=_reject_duplicates, parse_constant=_reject_nonfinite)


def record_key_slug(record_id: str, kind: str) -> str:
    """Return canonical Hybrid Memory key_slug for an approved research record."""
    if kind == "skill":
        return f"skill:{record_id}"
    if kind == "recipe":
        recipe_name = record_id if record_id.startswith("scout_") else f"scout_{record_id}"
        return f"recipe:{recipe_name}"
    raise ValueError(f"Unsupported record kind: {kind!r}")


def recipe_name_for_id(record_id: str) -> str:
    """Return canonical learned_recipes.json key for a scout recipe."""
    return record_id if record_id.startswith("scout_") else f"scout_{record_id}"


def merge_preserving_unknown(existing: dict[str, Any] | None, updates: dict[str, Any]) -> dict[str, Any]:
    """Recursively merge known updates onto an existing v1/v2 dict without dropping unknown fields."""
    if not isinstance(existing, dict):
        return dict(updates)
    merged: dict[str, Any] = dict(existing)
    for key, val in updates.items():
        if isinstance(val, dict) and isinstance(merged.get(key), dict):
            merged[key] = merge_preserving_unknown(merged[key], val)
        else:
            merged[key] = val
    return merged


def decide_replay_action(
    existing: dict[str, Any] | None,
    incoming_request_id: str,
    incoming_digest: str,
    incoming_generation: int,
) -> str:
    """Pure idempotency & generation conflict policy.

    Returns one of: 'write', 'skip_identical', 'reject_conflict', 'reject_stale'.
    """
    if existing is None:
        return "write"
    existing_req = existing.get("request_id")
    existing_digest = existing.get("input_digest")
    existing_gen = int(existing.get("generation", 0))

    if existing_req == incoming_request_id:
        if existing_digest == incoming_digest:
            return "skip_identical"
        return "reject_conflict"
    if existing_digest == incoming_digest:
        return "skip_identical"
    if incoming_generation <= existing_gen:
        return "reject_stale"
    return "write"


def validate_manifest_v1(doc: Any) -> tuple[bool, str]:
    """Validate studio-brain/actions/MANIFEST.json root schema version 1 and entry shape."""
    ok, err = validate_v1_document(doc, kind="actions manifest")
    if not ok:
        return False, err
    total_bytes = doc.get("total_bytes")
    if isinstance(total_bytes, bool) or not isinstance(total_bytes, int) or total_bytes < 0:
        return False, "manifest total_bytes must be a non-negative integer"
    files = doc.get("files")
    if not isinstance(files, list):
        return False, "manifest files must be a list"
    required_str = ("file", "repo", "commit", "path", "source_url", "license", "notice", "sha256", "status", "reason")
    valid_statuses = {"verified-load", "unsupported", "fixture"}
    seen: set[str] = set()
    for idx, entry in enumerate(files):
        if not isinstance(entry, dict):
            return False, f"manifest files[{idx}] must be an object"
        for field in required_str:
            val = entry.get(field)
            if not isinstance(val, str) or not val:
                return False, f"manifest files[{idx}] missing string field '{field}'"
        b = entry.get("bytes")
        if isinstance(b, bool) or not isinstance(b, int) or b < 0:
            return False, f"manifest files[{idx}] bytes must be a non-negative integer"
        if not COMMIT_RE.match(entry["commit"]):
            return False, f"manifest files[{idx}] commit must be 40-hex"
        if not SHA256_RE.match(entry["sha256"]):
            return False, f"manifest files[{idx}] sha256 must be 64-hex"
        if entry["status"] not in valid_statuses:
            return False, f"manifest files[{idx}] invalid status '{entry['status']}'"
        low = entry["file"].lower()
        if low in seen:
            return False, f"manifest duplicate file '{entry['file']}'"
        if not re.fullmatch(r"[a-z0-9_-]+\.atn", low):
            return False, "Invalid managed action basename"
        seen.add(low)
    if not 0 < total_bytes < 900_000 or sum(row["bytes"] for row in files) != total_bytes:
        return False, "Invalid manifest byte total"
    return True, ""

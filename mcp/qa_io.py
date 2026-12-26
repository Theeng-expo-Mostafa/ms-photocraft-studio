"""Crash-safe checkpoint snapshot I/O adapter implementing design_qa.SnapshotPort.

Clean Architecture boundary:
- Humble Object adapter for filesystem durability, atomic directory publication, and replay recovery.
- Depends inward on design_qa DTOs only.
- MUST NOT import server, sqlite3, requests, torch, tensorflow, or jax.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Callable

import design_qa

STAGING_PREFIX = ".staging-"
RECEIPT_FILENAME = "receipt.json"
DOCUMENT_FILENAME = "document.pcraft"
CHECKPOINT_ID_SAFE_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")

CopyFn = Callable[[Path], None]
VerifyReopenFn = Callable[[Path, str, str], bool]
RestoreFn = Callable[[Path, design_qa.SnapshotReceipt], dict[str, Any]]
FsyncFn = Callable[[int], None]
FsyncDirFn = Callable[[Path], None]
RenameDirFn = Callable[[Path, Path], None]


def _default_fsync(fd: int) -> None:
    os.fsync(fd)


def _default_fsync_dir(directory: Path) -> None:
    if os.name == "nt":
        # Windows does not support POSIX O_RDONLY directory fsync reliably.
        raise NotImplementedError("Directory metadata fsync durability guarantee unavailable on this platform without verified equivalent")
    fd = os.open(str(directory), os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _default_noreplace_rename(src: Path, dst: Path) -> None:
    if dst.exists():
        raise FileExistsError(f"Refusing to overwrite existing checkpoint directory: {dst}")
    os.rename(str(src), str(dst))


def _sha256_file(path: Path) -> tuple[int, str]:
    h = hashlib.sha256()
    total = 0
    with open(path, "rb") as handle:
        while True:
            chunk = handle.read(65_536)
            if not chunk:
                break
            total += len(chunk)
            h.update(chunk)
    return total, h.hexdigest()


def _input_digest(project_slug: str, name: str, revision: str, layer_fingerprint: str) -> str:
    canonical = json.dumps(
        {
            "layer_fingerprint": layer_fingerprint,
            "name": name,
            "project_slug": project_slug,
            "revision": revision,
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")
    return hashlib.sha256(canonical).hexdigest()


class FileSnapshotAdapter:
    """Crash-safe filesystem SnapshotPort with staging, fsync, verification, and receipt replay."""

    def __init__(
        self,
        projects_dir: Path,
        *,
        write_copy_fn: CopyFn | None = None,
        reopen_verify_fn: VerifyReopenFn | None = None,
        restore_fn: RestoreFn | None = None,
        fsync_fn: FsyncFn | None = None,
        fsync_dir_fn: FsyncDirFn | None = None,
        rename_dir_fn: RenameDirFn | None = None,
    ) -> None:
        self.projects_dir = Path(projects_dir).resolve()
        self._write_copy_fn = write_copy_fn
        self._reopen_verify_fn = reopen_verify_fn
        self._restore_fn = restore_fn
        self._fsync_fn: FsyncFn = fsync_fn or _default_fsync
        self._fsync_dir_fn: FsyncDirFn = fsync_dir_fn or _default_fsync_dir
        self._rename_dir_fn: RenameDirFn = rename_dir_fn or _default_noreplace_rename
        self._lock = threading.Lock()
        self._by_id: dict[str, tuple[design_qa.SnapshotReceipt, str, dict[str, Any]]] = {}
        self._by_request: dict[tuple[str, str], tuple[design_qa.SnapshotReceipt, str]] = {}

    def _checkpoints_dir(self, project_slug: str) -> Path:
        if not CHECKPOINT_ID_SAFE_RE.match(project_slug):
            raise ValueError(f"Invalid project_slug '{project_slug}'")
        base = (self.projects_dir / project_slug / "checkpoints").resolve()
        base.relative_to(self.projects_dir)
        return base

    def _validate_receipt_pair(self, cp_dir: Path) -> tuple[design_qa.SnapshotReceipt, str, dict[str, Any]] | None:
        doc_path = cp_dir / DOCUMENT_FILENAME
        rec_path = cp_dir / RECEIPT_FILENAME
        if not doc_path.is_file() or not rec_path.is_file():
            return None
        try:
            raw = json.loads(rec_path.read_text(encoding="utf-8"))
        except Exception:
            return None
        if not isinstance(raw, dict) or raw.get("version") != 1:
            return None
        cp_id = str(raw.get("checkpoint_id") or "")
        req_id = str(raw.get("request_id") or "")
        digest = str(raw.get("input_digest") or "")
        expected_sha = str(raw.get("sha256") or "")
        expected_bytes = raw.get("bytes")
        revision = str(raw.get("revision") or "")
        if not cp_id or not req_id or not digest or not expected_sha or not isinstance(expected_bytes, int):
            return None
        actual_bytes, actual_sha = _sha256_file(doc_path)
        if actual_bytes <= 0 or actual_bytes != expected_bytes or actual_sha != expected_sha:
            return None
        receipt = design_qa.SnapshotReceipt(
            checkpoint_id=cp_id,
            path=str(doc_path),
            bytes=actual_bytes,
            sha256=actual_sha,
            revision=revision,
            request_id=req_id,
        )
        return receipt, digest, raw

    def recover_on_restart(self, project_slug: str | None = None) -> dict[str, Any]:
        """Discard incomplete staging artifacts and index valid published checkpoint receipts."""
        removed_staging: list[str] = []
        valid_receipts = 0
        corrupt_dirs: list[str] = []

        with self._lock:
            if not self.projects_dir.is_dir():
                return {"removed_staging": [], "valid_receipts": 0, "corrupt_dirs": []}
            project_dirs = (
                [self.projects_dir / project_slug]
                if project_slug
                else [p for p in sorted(self.projects_dir.iterdir()) if p.is_dir()]
            )
            for pdir in project_dirs:
                cp_root = pdir / "checkpoints"
                if not cp_root.is_dir():
                    continue
                for entry in sorted(cp_root.iterdir()):
                    if not entry.is_dir():
                        continue
                    if entry.name.startswith(STAGING_PREFIX):
                        shutil.rmtree(entry, ignore_errors=True)
                        removed_staging.append(entry.name)
                        continue
                    validated = self._validate_receipt_pair(entry)
                    if validated is None:
                        corrupt_dirs.append(entry.name)
                        continue
                    receipt, digest, raw = validated
                    proj = str(raw.get("project_slug") or pdir.name)
                    self._by_id[receipt.checkpoint_id] = (receipt, digest, raw)
                    self._by_request[(proj, receipt.request_id)] = (receipt, digest)
                    valid_receipts += 1

        return {
            "removed_staging": removed_staging,
            "valid_receipts": valid_receipts,
            "corrupt_dirs": corrupt_dirs,
        }

    def save_snapshot(
        self,
        request_id: str,
        project_slug: str,
        name: str,
        revision: str,
        layer_fingerprint: str,
    ) -> design_qa.SnapshotReceipt:
        if not CHECKPOINT_ID_SAFE_RE.match(request_id):
            raise ValueError("Invalid request_id")
        if not CHECKPOINT_ID_SAFE_RE.match(project_slug):
            raise ValueError("Invalid project_slug")
        if not CHECKPOINT_ID_SAFE_RE.match(name):
            raise ValueError("Invalid checkpoint name")
        if self._write_copy_fn is None:
            raise NotImplementedError("Snapshot write_copy_fn port is not configured")

        digest = _input_digest(project_slug, name, revision, layer_fingerprint)

        with self._lock:
            # Ensure published receipts on disk are indexed before checking replay.
            cp_root = self._checkpoints_dir(project_slug)
            if cp_root.is_dir():
                for entry in sorted(cp_root.iterdir()):
                    if entry.is_dir() and not entry.name.startswith(STAGING_PREFIX):
                        validated = self._validate_receipt_pair(entry)
                        if validated is not None:
                            rec, rec_digest, raw = validated
                            self._by_id[rec.checkpoint_id] = (rec, rec_digest, raw)
                            self._by_request[(project_slug, rec.request_id)] = (rec, rec_digest)

            existing = self._by_request.get((project_slug, request_id))
            if existing is not None:
                existing_rec, existing_digest = existing
                if existing_digest == digest:
                    return existing_rec
                raise ValueError(f"CONFLICT: request_id '{request_id}' reused with different snapshot inputs")

            cp_root.mkdir(parents=True, exist_ok=True)
            short_hash = digest[:12]
            raw_id = f"{name}-{short_hash}"
            cp_id = raw_id[:80]
            final_dir = (cp_root / cp_id).resolve()
            final_dir.relative_to(cp_root)
            if final_dir.exists():
                # Never overwrite an existing checkpoint directory; allocate unique suffix.
                cp_id = f"{name[:55]}-{short_hash}-{uuid.uuid4().hex[:8]}"
                final_dir = (cp_root / cp_id).resolve()
                final_dir.relative_to(cp_root)

            staging_dir = (cp_root / f"{STAGING_PREFIX}{cp_id}-{uuid.uuid4().hex[:8]}").resolve()
            staging_dir.relative_to(cp_root)
            staging_dir.mkdir(parents=False, exist_ok=False)

            staged_doc = staging_dir / DOCUMENT_FILENAME
            staged_receipt = staging_dir / RECEIPT_FILENAME
            try:
                # 1. Stage snapshot copy (never rebinds or overwrites active original).
                self._write_copy_fn(staged_doc)
                if not staged_doc.is_file():
                    raise RuntimeError("Snapshot copy did not produce document.pcraft")

                # 2. Flush & fsync document file.
                with open(staged_doc, "r+b") as df:
                    df.flush()
                    self._fsync_fn(df.fileno())

                # 3. Verify nonzero size and digest.
                doc_bytes, doc_sha = _sha256_file(staged_doc)
                if doc_bytes <= 0:
                    raise RuntimeError("Snapshot document.pcraft is empty (0 bytes)")

                # 4. Isolated reopen + revision + layer fingerprint check.
                if self._reopen_verify_fn is not None:
                    if not self._reopen_verify_fn(staged_doc, revision, layer_fingerprint):
                        raise RuntimeError("Isolated reopen verification failed for staged checkpoint")

                # 5. Stage receipt JSON pointing to final published location.
                final_doc_path = final_dir / DOCUMENT_FILENAME
                receipt_data = {
                    "version": 1,
                    "checkpoint_id": cp_id,
                    "request_id": request_id,
                    "input_digest": digest,
                    "project_slug": project_slug,
                    "name": name,
                    "path": str(final_doc_path),
                    "bytes": doc_bytes,
                    "sha256": doc_sha,
                    "revision": revision,
                    "layer_fingerprint": layer_fingerprint,
                    "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                }
                encoded = (json.dumps(receipt_data, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
                with open(staged_receipt, "wb") as rf:
                    rf.write(encoded)
                    rf.flush()
                    self._fsync_fn(rf.fileno())

                # 6. Sync staging directory metadata before publishing.
                self._fsync_dir_fn(staging_dir)

                # 7. Publish whole directory atomically without replacing existing targets.
                self._rename_dir_fn(staging_dir, final_dir)

                # 8. Sync parent directory metadata before acknowledging.
                self._fsync_dir_fn(cp_root)

                receipt = design_qa.SnapshotReceipt(
                    checkpoint_id=cp_id,
                    path=str(final_doc_path),
                    bytes=doc_bytes,
                    sha256=doc_sha,
                    revision=revision,
                    request_id=request_id,
                )
                self._by_id[cp_id] = (receipt, digest, receipt_data)
                self._by_request[(project_slug, request_id)] = (receipt, digest)
                return receipt
            except Exception:
                # Discard incomplete staging dir only; never touch published checkpoints.
                if staging_dir.exists():
                    shutil.rmtree(staging_dir, ignore_errors=True)
                raise

    def get_verified_checkpoint(self, checkpoint_id: str) -> design_qa.SnapshotReceipt | None:
        if not CHECKPOINT_ID_SAFE_RE.match(checkpoint_id):
            return None
        with self._lock:
            cached = self._by_id.get(checkpoint_id)
            if cached is not None:
                receipt, _, raw = cached
                proj = str(raw.get("project_slug") or "")
                cp_dir = self._checkpoints_dir(proj) / checkpoint_id if proj else None
                if cp_dir is not None and cp_dir.is_dir():
                    validated = self._validate_receipt_pair(cp_dir)
                    if validated is not None:
                        return validated[0]
                    return None
        # Fallback scan after restart.
        self.recover_on_restart()
        with self._lock:
            cached = self._by_id.get(checkpoint_id)
            return cached[0] if cached is not None else None

    def restore_checkpoint(self, checkpoint_id: str) -> dict[str, Any]:
        receipt = self.get_verified_checkpoint(checkpoint_id)
        if receipt is None:
            return {"ok": False, "code": "CHECKPOINT_REQUIRED", "message": f"Verified checkpoint '{checkpoint_id}' missing"}
        src_doc = Path(receipt.path)
        if not src_doc.is_file():
            return {"ok": False, "code": "RESTORE_FAILED", "message": "Checkpoint file missing"}
        actual_bytes, actual_sha = _sha256_file(src_doc)
        if actual_bytes != receipt.bytes or actual_sha != receipt.sha256:
            return {"ok": False, "code": "RESTORE_FAILED", "message": "Checkpoint digest verification failed"}

        # Always restore into a separate working copy so the snapshot remains immutable.
        working_dir = src_doc.parent.parent / f".restore-{checkpoint_id}-{uuid.uuid4().hex[:6]}"
        working_dir.mkdir(parents=True, exist_ok=True)
        working_copy = working_dir / DOCUMENT_FILENAME
        shutil.copy2(str(src_doc), str(working_copy))

        if self._restore_fn is None:
            return {
                "ok": True,
                "checkpoint_id": receipt.checkpoint_id,
                "working_copy": str(working_copy),
                "revision": receipt.revision,
                "sha256": receipt.sha256,
            }
        res = self._restore_fn(working_copy, receipt)
        if not isinstance(res, dict) or not res.get("ok"):
            return {"ok": False, "code": "RESTORE_FAILED", "message": "Engine failed to open restored working copy"}
        return {
            "ok": True,
            "checkpoint_id": receipt.checkpoint_id,
            "working_copy": str(working_copy),
            "revision": receipt.revision,
            "sha256": receipt.sha256,
        }

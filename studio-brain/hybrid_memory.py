"""Offline-Safe Hybrid Memory Engine for MS PhotoCraft Studio.

Design guarantees:
- Zero torch / tensorflow / jax imports.
- Uses `fastembed` ONLY when the model is already present in the local cache directory;
  never triggers network downloads and never crashes offline or on HTTP 403.
- Always works offline using SQLite FTS5 (BM25) + pure-Python TF-IDF cosine fallback.
- Computes a lightweight visual signature (<20 ms) using PIL (and numpy if available)
  capturing aspect ratio, quantized RGB/luminance histogram, and 3-zone dominant palette.
"""

from __future__ import annotations

import base64
import io
import json
import math
import os
import random
import re
import sqlite3
import threading
import time
from collections import Counter, deque
from pathlib import Path
from typing import Any

from PIL import Image

BUSY_TIMEOUT_MS = 250
MAX_BUSY_RETRIES = 2
WRITE_BUDGET_SECONDS = 2.0
SEARCH_CACHE_TTL_SECONDS = 60.0
SEARCH_CACHE_MAX_ENTRIES = 32

try:
    import numpy as np  # type: ignore
except ImportError:  # pragma: no cover - optional lightweight dependency
    np = None  # type: ignore

DEFAULT_EMBED_MODEL = os.environ.get(
    "PHOTOCRAFT_EMBED_MODEL",
    "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
)

# Arabic + Latin word tokenizer (preserves Arabic letters and digits).
TOKEN_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\w]+", re.UNICODE)

# Minimal stop words (English + Arabic common connectors).
STOP_WORDS = {
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
    "into", "your", "have", "has", "not", "but", "can", "will", "use", "using",
    "في", "من", "على", "إلى", "الى", "عن", "مع", "هذا", "هذه", "التي", "الذي",
    "و", "أو", "او", "أن", "ان", "لا", "ما", "هو", "هي", "تم", "كل",
}


def tokenize_text(text: str) -> list[str]:
    """Tokenize Arabic + English text into lowercase normalized terms."""
    tokens = [t.lower() for t in TOKEN_RE.findall(str(text or ""))]
    return [t for t in tokens if len(t) > 1 and t not in STOP_WORDS]


def _fts_query(query: str) -> str:
    """Build a safe SQLite FTS5 OR query from user tokens."""
    tokens = tokenize_text(query)
    if not tokens:
        return ""
    escaped = [f'"{t.replace(chr(34), "")}"*' for t in tokens[:16]]
    return " OR ".join(escaped)


def _has_local_fastembed_cache(models_dir: Path, model_name: str) -> bool:
    """Check strictly locally whether fastembed model files already exist on disk."""
    if not models_dir.is_dir():
        return False
    slug_parts = [p.lower() for p in re.split(r"[/\\_-]+", model_name) if len(p) >= 4]
    try:
        entries = list(models_dir.rglob("*.onnx"))
    except OSError:
        return False
    if not entries:
        return False
    for p in entries:
        p_str = str(p).lower()
        if not slug_parts or any(part in p_str for part in slug_parts):
            return True
    return False


def _rgb_to_hex(rgb: tuple[int, int, int]) -> str:
    r, g, b = (max(0, min(255, int(c))) for c in rgb)
    return f"#{r:02X}{g:02X}{b:02X}"


def compute_visual_signature(image_input: str | Path | bytes | Image.Image) -> dict[str, Any]:
    """Compute a compact visual signature (<20 ms, PIL-only / optional numpy).

    Accepts a file path, raw image bytes, base64 string (with or without data URL prefix),
    or an already-open PIL Image.
    """
    t0 = time.perf_counter()
    if isinstance(image_input, Image.Image):
        img = image_input
    elif isinstance(image_input, Path):
        with Image.open(image_input) as opened:
            img = opened.copy()
    elif isinstance(image_input, (bytes, bytearray)):
        with Image.open(io.BytesIO(bytes(image_input))) as opened:
            img = opened.copy()
    elif isinstance(image_input, str):
        s = image_input.strip()
        p = Path(s)
        if len(s) < 512 and p.is_file():
            with Image.open(p) as opened:
                img = opened.copy()
        else:
            if "," in s and s.lower().startswith("data:image/"):
                s = s.split(",", 1)[1]
            raw = base64.b64decode(s)
            with Image.open(io.BytesIO(raw)) as opened:
                img = opened.copy()
    else:
        raise ValueError("Unsupported image input type for visual signature")

    orig_w, orig_h = img.size
    aspect = round(float(orig_w) / max(1.0, float(orig_h)), 4)

    thumb = img.convert("RGB").resize((64, 64), Image.Resampling.BILINEAR)
    pixels = list(thumb.get_flattened_data() if hasattr(thumb, "get_flattened_data") else thumb.getdata())
    n = len(pixels) or 1

    # 8-bin per channel coarse RGB histogram (24 floats, L2-normalized)
    r_bins = [0.0] * 8
    g_bins = [0.0] * 8
    b_bins = [0.0] * 8
    luma_bins = [0.0] * 8
    sat_sum = 0.0
    luma_sum = 0.0

    # Quantized palette buckets (16-step per channel)
    buckets: Counter[tuple[int, int, int]] = Counter()
    for r, g, b in pixels:
        r_bins[r >> 5] += 1.0
        g_bins[g >> 5] += 1.0
        b_bins[b >> 5] += 1.0
        luma = int(0.299 * r + 0.587 * g + 0.114 * b)
        luma_bins[min(7, luma >> 5)] += 1.0
        luma_sum += luma / 255.0
        mx = max(r, g, b)
        mn = min(r, g, b)
        sat_sum += (mx - mn) / max(1.0, float(mx))
        buckets[(r >> 4) * 16 + 8, (g >> 4) * 16 + 8, (b >> 4) * 16 + 8] += 1

    vec_raw = r_bins + g_bins + b_bins + luma_bins
    norm = math.sqrt(sum(v * v for v in vec_raw)) or 1.0
    hist_vec = [round(v / norm, 5) for v in vec_raw]

    top_colors = [
        {"hex": _rgb_to_hex(rgb), "ratio": round(cnt / n, 4)}
        for rgb, cnt in buckets.most_common(5)
    ]

    mean_luma = round(luma_sum / n, 4)
    mean_sat = round(sat_sum / n, 4)
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    return {
        "width": orig_w,
        "height": orig_h,
        "aspect_ratio": aspect,
        "orientation": "landscape" if aspect > 1.08 else ("portrait" if aspect < 0.92 else "square"),
        "mean_luminance": mean_luma,
        "mean_saturation": mean_sat,
        "mode": "light" if mean_luma >= 0.55 else "dark",
        "dominant_colors": top_colors,
        "hist_vec": hist_vec,
        "elapsed_ms": elapsed_ms,
    }


def visual_similarity(sig_a: dict[str, Any], sig_b: dict[str, Any]) -> float:
    """Compute similarity in [0, 1] between two visual signatures."""
    va = sig_a.get("hist_vec") or []
    vb = sig_b.get("hist_vec") or []
    if len(va) == len(vb) and va:
        dot = sum(float(a) * float(b) for a, b in zip(va, vb))
        na = math.sqrt(sum(float(a) * float(a) for a in va)) or 1.0
        nb = math.sqrt(sum(float(b) * float(b) for b in vb)) or 1.0
        hist_sim = max(0.0, min(1.0, dot / (na * nb)))
    else:
        hist_sim = 0.0

    # Aspect ratio similarity
    aa = float(sig_a.get("aspect_ratio") or 1.0)
    ab = float(sig_b.get("aspect_ratio") or 1.0)
    aspect_sim = max(0.0, min(1.0, min(aa, ab) / max(aa, ab, 1e-6)))

    # Luminance & saturation closeness
    luma_sim = 1.0 - abs(float(sig_a.get("mean_luminance", 0.5)) - float(sig_b.get("mean_luminance", 0.5)))
    sat_sim = 1.0 - abs(float(sig_a.get("mean_saturation", 0.5)) - float(sig_b.get("mean_saturation", 0.5)))

    score = 0.62 * hist_sim + 0.18 * aspect_sim + 0.12 * luma_sim + 0.08 * sat_sim
    return round(max(0.0, min(1.0, score)), 4)


def hex_palette_to_signature(hex_colors: list[str], aspect_ratio: float = 0.75) -> dict[str, Any]:
    """Synthesize a lightweight visual signature from a 60/30/10 brand HEX palette."""
    rgbs: list[tuple[int, int, int]] = []
    for hx in hex_colors:
        h = str(hx or "").strip().lstrip("#")
        if len(h) == 6:
            try:
                rgbs.append((int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)))
            except ValueError:
                pass
    if not rgbs:
        rgbs = [(16, 20, 24), (200, 210, 220), (56, 189, 248)]

    weights = [0.6, 0.3, 0.1][: len(rgbs)]
    if len(rgbs) > 3:
        extra = (0.1 / max(1, len(rgbs) - 3))
        weights = [0.55, 0.25, 0.1] + [extra] * (len(rgbs) - 3)
    wsum = sum(weights) or 1.0
    weights = [w / wsum for w in weights]

    r_bins = [0.0] * 8
    g_bins = [0.0] * 8
    b_bins = [0.0] * 8
    luma_bins = [0.0] * 8
    luma_sum = 0.0
    sat_sum = 0.0
    dom = []
    for (r, g, b), w in zip(rgbs, weights):
        r_bins[r >> 5] += w
        g_bins[g >> 5] += w
        b_bins[b >> 5] += w
        luma = int(0.299 * r + 0.587 * g + 0.114 * b)
        luma_bins[min(7, luma >> 5)] += w
        luma_sum += (luma / 255.0) * w
        mx = max(r, g, b)
        mn = min(r, g, b)
        sat_sum += ((mx - mn) / max(1.0, float(mx))) * w
        dom.append({"hex": _rgb_to_hex((r, g, b)), "ratio": round(w, 4)})

    vec_raw = r_bins + g_bins + b_bins + luma_bins
    norm = math.sqrt(sum(v * v for v in vec_raw)) or 1.0
    hist_vec = [round(v / norm, 5) for v in vec_raw]
    return {
        "width": 0,
        "height": 0,
        "aspect_ratio": round(float(aspect_ratio), 4),
        "orientation": "landscape" if aspect_ratio > 1.08 else ("portrait" if aspect_ratio < 0.92 else "square"),
        "mean_luminance": round(luma_sum, 4),
        "mean_saturation": round(sat_sum, 4),
        "mode": "light" if luma_sum >= 0.55 else "dark",
        "dominant_colors": dom,
        "hist_vec": hist_vec,
        "elapsed_ms": 0.0,
    }


def _tfidf_scores(query: str, docs: list[str]) -> list[float]:
    """Pure-Python BM25/TF-IDF cosine-like lexical relevance scores in [0, 1]."""
    q_tokens = tokenize_text(query)
    if not q_tokens or not docs:
        return [0.0] * len(docs)
    n_docs = len(docs)
    doc_tfs: list[Counter[str]] = []
    df: Counter[str] = Counter()
    for d in docs:
        toks = tokenize_text(d)
        c = Counter(toks)
        doc_tfs.append(c)
        for term in c:
            df[term] += 1

    q_tf = Counter(q_tokens)
    q_weights: dict[str, float] = {}
    for term, cnt in q_tf.items():
        idf = math.log((n_docs + 1.0) / (df.get(term, 0) + 1.0)) + 1.0
        q_weights[term] = (1.0 + math.log(cnt)) * idf
    q_norm = math.sqrt(sum(w * w for w in q_weights.values())) or 1.0

    scores: list[float] = []
    for c in doc_tfs:
        if not c:
            scores.append(0.0)
            continue
        dot = 0.0
        d_sq = 0.0
        for term, cnt in c.items():
            idf = math.log((n_docs + 1.0) / (df.get(term, 0) + 1.0)) + 1.0
            dw = (1.0 + math.log(cnt)) * idf
            d_sq += dw * dw
            if term in q_weights:
                dot += dw * q_weights[term]
        d_norm = math.sqrt(d_sq) or 1.0
        scores.append(max(0.0, min(1.0, dot / (q_norm * d_norm))))
    return scores


class HybridMemoryEngine:
    """Offline-safe hybrid memory backed by SQLite (memories + FTS5 + visual signatures)."""

    def __init__(
        self,
        db_path: Path,
        models_dir: Path,
        embed_model_name: str = DEFAULT_EMBED_MODEL,
        logger: Any = None,
    ) -> None:
        self.db_path = Path(db_path)
        self.models_dir = Path(models_dir)
        self.embed_model_name = embed_model_name
        self._logger = logger
        self._embed_lock = threading.Lock()
        self._db_lock = threading.Lock()
        self._embed_model: Any = None
        self._embed_unavailable = False
        self._fts_available: bool | None = None
        self._schema_ready = False
        self._cache_lock = threading.Lock()
        self._search_cache: dict[tuple[str, str, int, str], tuple[float, dict[str, Any]]] = {}
        self._pending: dict[str, dict[str, Any]] = {}
        self._metrics_lock = threading.Lock()
        self._retry_count = 0
        self._busy_exhausted_count = 0
        self._stale_rejected_count = 0
        self._cache_hits = 0
        self._cache_misses = 0
        self._cache_bypasses = 0
        self._write_latencies_ms: deque[float] = deque(maxlen=256)

    def _log(self, msg: str) -> None:
        if callable(self._logger):
            self._logger(msg)

    def mark_pending(self, key_slug: str, generation: int, project: str = "") -> None:
        """Record an in-flight/pending generation so readers bypass stale cache."""
        now_mono = time.monotonic()
        with self._cache_lock:
            self._pending[key_slug] = {
                "key_slug": key_slug,
                "generation": int(generation),
                "project": str(project or ""),
                "started_monotonic": now_mono,
            }
            self._invalidate_cache_locked(project)

    def clear_pending(self, key_slug: str) -> None:
        with self._cache_lock:
            entry = self._pending.pop(key_slug, None)
            if entry is not None:
                self._invalidate_cache_locked(entry.get("project", ""))

    def pending_keys(self, project: str | None = None) -> list[str]:
        with self._cache_lock:
            if project is None:
                return sorted(self._pending.keys())
            return sorted(
                k for k, v in self._pending.items()
                if not v.get("project") or v.get("project") == project
            )

    def _invalidate_cache_locked(self, project: str = "") -> None:
        if not project:
            self._search_cache.clear()
            return
        keys_to_drop = [k for k in self._search_cache if k[0] == project or k[0] == ""]
        for k in keys_to_drop:
            self._search_cache.pop(k, None)

    def invalidate_cache(self, project: str = "") -> None:
        with self._cache_lock:
            self._invalidate_cache_locked(project)

    def _record_write_latency(self, elapsed_ms: float) -> None:
        with self._metrics_lock:
            self._write_latencies_ms.append(round(max(0.0, elapsed_ms), 3))

    def get_metrics(self) -> dict[str, Any]:
        """Return operational retry/lag/cache/latency metrics without briefs or queries."""
        with self._metrics_lock:
            samples = sorted(self._write_latencies_ms)
            retries = self._retry_count
            exhausted = self._busy_exhausted_count
            stale = self._stale_rejected_count
            hits = self._cache_hits
            misses = self._cache_misses
            bypasses = self._cache_bypasses
        with self._cache_lock:
            now_mono = time.monotonic()
            pending_count = len(self._pending)
            max_age_ms = (
                round(max((now_mono - v["started_monotonic"]) * 1000.0 for v in self._pending.values()), 2)
                if self._pending else 0.0
            )
            cache_entries = len(self._search_cache)

        def _pct(vals: list[float], pct: float) -> float:
            if not vals:
                return 0.0
            idx = min(len(vals) - 1, max(0, int(math.ceil((pct / 100.0) * len(vals))) - 1))
            return vals[idx]

        return {
            "retry_count": retries,
            "busy_exhausted_count": exhausted,
            "stale_rejected_count": stale,
            "cache_hits": hits,
            "cache_misses": misses,
            "cache_bypasses": bypasses,
            "cache_entries": cache_entries,
            "pending_count": pending_count,
            "max_pending_age_ms": max_age_ms,
            "write_latency_p95_ms": _pct(samples, 95.0),
            "write_latency_p99_ms": _pct(samples, 99.0),
            "write_samples": len(samples),
        }

    @staticmethod
    def _is_busy_error(exc: sqlite3.OperationalError) -> bool:
        msg = str(exc).lower()
        return "locked" in msg or "busy" in msg

    @staticmethod
    def _row_visible_for_project(meta_json: str, project_slug: str, include_all_projects: bool) -> bool:
        if include_all_projects:
            return True
        try:
            meta = json.loads(meta_json or "{}")
        except (TypeError, ValueError):
            return False
        if not isinstance(meta, dict):
            return False
        rec_project = str(meta.get("project") or "").strip() if isinstance(meta, dict) else ""
        if not rec_project:
            return True
        return bool(project_slug) and rec_project == project_slug

    def _try_get_local_embed_model(self) -> Any:
        """Load fastembed ONLY if cached locally. Never downloads; never raises."""
        if self._embed_model is not None:
            return self._embed_model
        if self._embed_unavailable:
            return None
        with self._embed_lock:
            if self._embed_model is not None:
                return self._embed_model
            if self._embed_unavailable:
                return None
            if not _has_local_fastembed_cache(self.models_dir, self.embed_model_name):
                self._embed_unavailable = True
                return None
            try:
                os.environ.setdefault("FASTEMBED_CACHE_PATH", str(self.models_dir))
                os.environ.setdefault("HF_HUB_OFFLINE", "1")
                from fastembed import TextEmbedding  # type: ignore

                self._log(f"loading locally cached fastembed model: {self.embed_model_name}")
                self._embed_model = TextEmbedding(
                    model_name=self.embed_model_name,
                    cache_dir=str(self.models_dir),
                    local_files_only=True,
                )
                return self._embed_model
            except Exception as exc:
                self._log(f"fastembed local-only load skipped ({exc}); using offline FTS5/TF-IDF")
                self._embed_unavailable = True
                return None

    def _embed_texts(self, texts: list[str]) -> tuple[list[bytes], int, str]:
        """Return (embedding_blobs, dim, model_tag). Falls back to empty blobs offline."""
        model = self._try_get_local_embed_model()
        if model is None or np is None:
            return [b"" for _ in texts], 0, "offline-hybrid-fts-tfidf"
        try:
            raw_vecs = list(model.embed(texts))
            mat = np.asarray(raw_vecs, dtype=np.float32)
            norms = np.linalg.norm(mat, axis=1, keepdims=True)
            norms = np.where(norms == 0.0, 1.0, norms)
            normed = mat / norms
            return [normed[i].tobytes() for i in range(normed.shape[0])], int(normed.shape[1]), self.embed_model_name
        except Exception as exc:
            self._log(f"fastembed embed failed ({exc}); falling back to offline FTS5/TF-IDF")
            self._embed_unavailable = True
            return [b"" for _ in texts], 0, "offline-hybrid-fts-tfidf"

    @property
    def active_backend(self) -> str:
        if self._embed_model is not None:
            return f"hybrid({self.embed_model_name}+fts5+tfidf)"
        if _has_local_fastembed_cache(self.models_dir, self.embed_model_name) and not self._embed_unavailable:
            return f"hybrid-ready({self.embed_model_name}+fts5+tfidf)"
        return "offline-hybrid(fts5+tfidf+visual)"

    def connect(self, *, busy_timeout_ms: int = BUSY_TIMEOUT_MS, isolation_level: str | None = "") -> sqlite3.Connection:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        timeout_sec = max(0.05, busy_timeout_ms / 1000.0)
        conn = sqlite3.connect(str(self.db_path), timeout=timeout_sec, isolation_level=isolation_level)
        conn.row_factory = sqlite3.Row
        conn.execute(f"PRAGMA busy_timeout = {int(busy_timeout_ms)}")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS memories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL DEFAULT 'note',
                title TEXT NOT NULL DEFAULT '',
                key_slug TEXT UNIQUE,
                content TEXT NOT NULL,
                tags_json TEXT NOT NULL DEFAULT '[]',
                metadata_json TEXT NOT NULL DEFAULT '{}',
                model_name TEXT NOT NULL DEFAULT 'offline-hybrid-fts-tfidf',
                dim INTEGER NOT NULL DEFAULT 0,
                embedding BLOB NOT NULL DEFAULT X'',
                visual_sig_json TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        # Forward-migrate older DBs created before visual_sig_json existed.
        cols = {str(r["name"]) for r in conn.execute("PRAGMA table_info(memories)").fetchall()}
        if "visual_sig_json" not in cols:
            conn.execute("ALTER TABLE memories ADD COLUMN visual_sig_json TEXT NOT NULL DEFAULT ''")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_memories_kind ON memories(kind)")

        if self._fts_available is None:
            try:
                conn.execute(
                    """
                    CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
                        title,
                        content,
                        tags_text,
                        key_slug,
                        content_rowid='id'
                    )
                    """
                )
                self._fts_available = True
            except sqlite3.OperationalError:
                self._fts_available = False
        elif self._fts_available:
            conn.execute(
                """
                CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
                    title,
                    content,
                    tags_text,
                    key_slug,
                    content_rowid='id'
                )
                """
            )
        if isolation_level is not None:
            conn.commit()
        self._schema_ready = True
        return conn

    def _sync_fts_row(
        self,
        conn: sqlite3.Connection,
        entry_id: int,
        title: str,
        content: str,
        tags: list[str],
        key_slug: str | None,
    ) -> None:
        if not self._fts_available:
            return
        conn.execute("DELETE FROM memories_fts WHERE rowid = ?", (entry_id,))
        conn.execute(
            "INSERT INTO memories_fts(rowid, title, content, tags_text, key_slug) VALUES (?, ?, ?, ?, ?)",
            (entry_id, title, content, " ".join(tags), key_slug or ""),
        )

    def _execute_write_with_retry(self, fn: Any) -> Any:
        """Run a SQLite write transaction with busy_timeout=250ms, max 2 retries + jitter inside 2s budget."""
        deadline = time.monotonic() + WRITE_BUDGET_SECONDS
        t_start = time.monotonic()
        attempt = 0
        while True:
            conn: sqlite3.Connection | None = None
            try:
                conn = self.connect(busy_timeout_ms=BUSY_TIMEOUT_MS, isolation_level=None)
                conn.execute("BEGIN IMMEDIATE")
                result = fn(conn)
                conn.execute("COMMIT")
                self._record_write_latency((time.monotonic() - t_start) * 1000.0)
                return result
            except sqlite3.OperationalError as exc:
                if conn is not None:
                    try:
                        conn.execute("ROLLBACK")
                    except sqlite3.Error:
                        pass
                if not self._is_busy_error(exc):
                    raise
                if attempt >= MAX_BUSY_RETRIES or time.monotonic() >= deadline:
                    with self._metrics_lock:
                        self._busy_exhausted_count += 1
                    raise
                attempt += 1
                with self._metrics_lock:
                    self._retry_count += 1
                remaining = deadline - time.monotonic()
                sleep_s = min(max(0.0, remaining - 0.01), random.uniform(0.05, 0.20))
                if sleep_s > 0:
                    time.sleep(sleep_s)
                if time.monotonic() >= deadline:
                    with self._metrics_lock:
                        self._busy_exhausted_count += 1
                    raise
            except Exception:
                if conn is not None:
                    try:
                        conn.execute("ROLLBACK")
                    except sqlite3.Error:
                        pass
                raise
            finally:
                if conn is not None:
                    conn.close()

    def upsert(
        self,
        kind: str,
        title: str,
        content: str,
        tags: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
        key_slug: str | None = None,
        visual_sig: dict[str, Any] | None = None,
        generation: int | None = None,
        content_hash: str | None = None,
    ) -> dict[str, Any]:
        clean_content = str(content or "").strip()
        if not clean_content:
            raise ValueError("content must be non-empty")
        clean_tags = [str(t) for t in (tags or [])]
        clean_meta = dict(metadata or {})
        if generation is not None:
            clean_meta["generation"] = int(generation)
        if content_hash is not None:
            clean_meta["content_sha256"] = str(content_hash)
        incoming_gen = clean_meta.get("generation")
        incoming_hash = str(clean_meta.get("content_sha256") or clean_meta.get("input_digest") or "")
        proj = str(clean_meta.get("project") or "").strip()
        slug_val = str(key_slug).strip() or None if key_slug else None
        sig_json = json.dumps(visual_sig, ensure_ascii=False) if visual_sig else ""
        blobs, dim, model_tag = self._embed_texts([f"{title}\n{clean_content}".strip() if title else clean_content])
        blob = blobs[0]
        ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        tags_json = json.dumps(clean_tags, ensure_ascii=False)
        meta_json = json.dumps(clean_meta, ensure_ascii=False)

        def _do_upsert(conn: sqlite3.Connection) -> tuple[int, int, str]:
            if slug_val:
                existing = conn.execute(
                    "SELECT id, metadata_json FROM memories WHERE key_slug = ?",
                    (slug_val,),
                ).fetchone()
                if existing is not None and not self._row_visible_for_project(existing["metadata_json"], proj, False):
                    raise PermissionError("Cannot replace another project's memory")
                if existing is not None and (incoming_gen is not None or incoming_hash):
                    try:
                        ex_meta = json.loads(existing["metadata_json"] or "{}")
                    except (TypeError, ValueError):
                        ex_meta = {}
                    ex_gen = ex_meta.get("generation") if isinstance(ex_meta, dict) else None
                    ex_hash = str(
                        (ex_meta.get("content_sha256") or ex_meta.get("input_digest") or "")
                        if isinstance(ex_meta, dict) else ""
                    )
                    if incoming_gen is not None and ex_gen is not None:
                        if int(incoming_gen) < int(ex_gen):
                            with self._metrics_lock:
                                self._stale_rejected_count += 1
                            total_now = int(conn.execute("SELECT COUNT(*) FROM memories").fetchone()[0])
                            return int(existing["id"]), total_now, "stale_generation"
                        if int(incoming_gen) == int(ex_gen) and incoming_hash and incoming_hash == ex_hash:
                            total_now = int(conn.execute("SELECT COUNT(*) FROM memories").fetchone()[0])
                            return int(existing["id"]), total_now, "identical_hash"
                    elif incoming_hash and incoming_hash == ex_hash and incoming_gen is None:
                        total_now = int(conn.execute("SELECT COUNT(*) FROM memories").fetchone()[0])
                        return int(existing["id"]), total_now, "identical_hash"

                conn.execute(
                    """
                    INSERT INTO memories (kind, title, key_slug, content, tags_json, metadata_json, model_name, dim, embedding, visual_sig_json, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(key_slug) DO UPDATE SET
                        kind=excluded.kind,
                        title=excluded.title,
                        content=excluded.content,
                        tags_json=excluded.tags_json,
                        metadata_json=excluded.metadata_json,
                        model_name=excluded.model_name,
                        dim=excluded.dim,
                        embedding=excluded.embedding,
                        visual_sig_json=CASE WHEN excluded.visual_sig_json != '' THEN excluded.visual_sig_json ELSE memories.visual_sig_json END,
                        updated_at=excluded.updated_at
                    """,
                    (kind, title, slug_val, clean_content, tags_json, meta_json, model_tag, dim, blob, sig_json, ts, ts),
                )
                row = conn.execute("SELECT id FROM memories WHERE key_slug = ?", (slug_val,)).fetchone()
                entry_id = int(row["id"]) if row else 0
            else:
                cur = conn.execute(
                    """
                    INSERT INTO memories (kind, title, key_slug, content, tags_json, metadata_json, model_name, dim, embedding, visual_sig_json, created_at, updated_at)
                    VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (kind, title, clean_content, tags_json, meta_json, model_tag, dim, blob, sig_json, ts, ts),
                )
                entry_id = int(cur.lastrowid or 0)
            self._sync_fts_row(conn, entry_id, title, clean_content, clean_tags, slug_val)
            total_now = int(conn.execute("SELECT COUNT(*) FROM memories").fetchone()[0])
            return entry_id, total_now, "upserted"

        with self._db_lock:
            entry_id, total, status = self._execute_write_with_retry(_do_upsert)

        if status == "upserted":
            self.invalidate_cache(proj)

        out: dict[str, Any] = {
            "ok": True,
            "id": entry_id,
            "key_slug": slug_val,
            "kind": kind,
            "title": title,
            "model": model_tag,
            "backend": self.active_backend,
            "dim": dim,
            "db_path": str(self.db_path),
            "total_entries": total,
            "updated_at": ts,
            "status": status,
        }
        if status != "upserted":
            out["skipped"] = True
            out["reason"] = status
        return out

    def bulk_upsert(
        self,
        items: list[tuple[str, str, str, str, list[str], dict[str, Any], dict[str, Any] | None]],
    ) -> dict[str, Any]:
        """Bulk upsert (kind, title, key_slug, content, tags, metadata, visual_sig)."""
        if not items:
            return {"ok": True, "indexed": 0, "db_path": str(self.db_path), "backend": self.active_backend}

        blobs, dim, model_tag = self._embed_texts([f"{t}\n{c}" for _, t, _, c, _, _, _ in items])
        ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

        def _do_bulk(conn: sqlite3.Connection) -> tuple[int, int, int]:
            indexed = 0
            skipped = 0
            for (kind, title, slug_val, content, tags, meta, vis_sig), blob in zip(items, blobs):
                clean_meta = dict(meta or {})
                in_gen = clean_meta.get("generation")
                in_hash = str(clean_meta.get("content_sha256") or clean_meta.get("input_digest") or "")
                if slug_val and (in_gen is not None or in_hash):
                    existing = conn.execute(
                        "SELECT metadata_json FROM memories WHERE key_slug = ?",
                        (slug_val,),
                    ).fetchone()
                    if existing is not None:
                        try:
                            ex_meta = json.loads(existing["metadata_json"] or "{}")
                        except (TypeError, ValueError):
                            ex_meta = {}
                        ex_gen = ex_meta.get("generation") if isinstance(ex_meta, dict) else None
                        ex_hash = str(
                            (ex_meta.get("content_sha256") or ex_meta.get("input_digest") or "")
                            if isinstance(ex_meta, dict) else ""
                        )
                        if in_gen is not None and ex_gen is not None and int(in_gen) < int(ex_gen):
                            skipped += 1
                            with self._metrics_lock:
                                self._stale_rejected_count += 1
                            continue
                        if in_gen == ex_gen and in_hash and in_hash == ex_hash:
                            skipped += 1
                            continue
                sig_json = json.dumps(vis_sig, ensure_ascii=False) if vis_sig else ""
                conn.execute(
                    """
                    INSERT INTO memories (kind, title, key_slug, content, tags_json, metadata_json, model_name, dim, embedding, visual_sig_json, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(key_slug) DO UPDATE SET
                        kind=excluded.kind,
                        title=excluded.title,
                        content=excluded.content,
                        tags_json=excluded.tags_json,
                        metadata_json=excluded.metadata_json,
                        model_name=excluded.model_name,
                        dim=excluded.dim,
                        embedding=excluded.embedding,
                        visual_sig_json=CASE WHEN excluded.visual_sig_json != '' THEN excluded.visual_sig_json ELSE memories.visual_sig_json END,
                        updated_at=excluded.updated_at
                    """,
                    (
                        kind,
                        title,
                        slug_val,
                        content,
                        json.dumps(tags, ensure_ascii=False),
                        json.dumps(clean_meta, ensure_ascii=False),
                        model_tag,
                        dim,
                        blob,
                        sig_json,
                        ts,
                        ts,
                    ),
                )
                row = conn.execute("SELECT id FROM memories WHERE key_slug = ?", (slug_val,)).fetchone()
                if row:
                    self._sync_fts_row(conn, int(row["id"]), title, content, tags, slug_val)
                indexed += 1
            total_now = int(conn.execute("SELECT COUNT(*) FROM memories").fetchone()[0])
            return indexed, skipped, total_now

        with self._db_lock:
            indexed, skipped, total = self._execute_write_with_retry(_do_bulk)
        self.invalidate_cache("")
        return {
            "ok": True,
            "indexed": indexed,
            "skipped": skipped,
            "total_entries": total,
            "model": model_tag,
            "backend": self.active_backend,
            "db_path": str(self.db_path),
        }

    def reconcile_from_approved(self, records: list[dict[str, Any]]) -> dict[str, Any]:
        """Idempotently derive SQLite + FTS entries from authoritative approved JSON records."""
        reconciled = 0
        skipped = 0
        errors: list[str] = []
        for rec in records:
            try:
                rec_id = str(rec.get("id") or "").strip()
                kind = str(rec.get("kind") or "").strip()
                if not rec_id or kind not in ("skill", "recipe"):
                    errors.append(f"invalid record id/kind: {rec_id!r}/{kind!r}")
                    continue
                if kind == "skill":
                    key_slug = f"skill:{rec_id}"
                    title = str(rec.get("tag") or rec_id)
                    content = str(rec.get("summary") or rec.get("notes") or title).strip()
                    tags = ["skill", "scout", str(rec.get("tag") or "")]
                else:
                    rname = rec_id if rec_id.startswith("scout_") else f"scout_{rec_id}"
                    key_slug = f"recipe:{rname}"
                    title = rname
                    desc = str(rec.get("description") or "").strip()
                    steps_txt = json.dumps(rec.get("steps") or [], ensure_ascii=False)
                    content = f"{title}\n{desc}\nSteps: {steps_txt}".strip()
                    tags = ["recipe", "scout", str(rec.get("tag") or "")]
                meta = {
                    "project": str(rec.get("project") or ""),
                    "tag": str(rec.get("tag") or ""),
                    "request_id": str(rec.get("request_id") or ""),
                    "input_digest": str(rec.get("input_digest") or ""),
                    "content_sha256": str(rec.get("content_sha256") or ""),
                    "generation": int(rec.get("generation", 1)),
                    "source_url": str(rec.get("source_url") or ""),
                    "commit": str(rec.get("commit") or ""),
                    "license": str(rec.get("license") or ""),
                    "preview_sha256": str(rec.get("preview_sha256") or ""),
                    "revision": str(rec.get("revision") or ""),
                    "reviewed_at": str(rec.get("reviewed_at") or ""),
                }
                res = self.upsert(
                    kind=kind,
                    title=title,
                    content=content,
                    tags=[t for t in tags if t],
                    metadata=meta,
                    key_slug=key_slug,
                    generation=meta["generation"],
                    content_hash=meta["input_digest"] or meta["content_sha256"],
                )
                if res.get("skipped"):
                    skipped += 1
                else:
                    reconciled += 1
                    self.clear_pending(key_slug)
            except Exception as exc:
                errors.append(str(exc)[:180])
        return {"ok": len(errors) == 0, "reconciled": reconciled, "skipped": skipped, "errors": errors}

    def search(
        self,
        query: str,
        top_k: int = 5,
        kind_filter: str = "",
        project_slug: str = "",
        include_all_projects: bool = False,
    ) -> dict[str, Any]:
        """Hybrid search combining local fastembed (when cached), SQLite FTS5, and TF-IDF.

        Filters by project scope BEFORE ranking. Global records remain visible across projects.
        Bypasses cache while a generation is pending for the project (or globally).
        """
        q = str(query or "").strip()
        if not q:
            raise ValueError("query must be non-empty")
        proj = str(project_slug or "").strip()
        # A promotion writer may commit from another process, including via WAL.
        def stamp(path: Path) -> tuple[int, int]:
            try:
                info = path.stat()
                return info.st_mtime_ns, info.st_size
            except FileNotFoundError:
                return 0, 0

        generation = (stamp(self.db_path), stamp(Path(str(self.db_path) + "-wal")))
        cache_key = (proj, kind_filter, int(top_k), repr((generation, q.lower())))
        bypass_cache = include_all_projects or bool(self.pending_keys(proj if proj else None))
        if bypass_cache:
            with self._metrics_lock:
                self._cache_bypasses += 1
        else:
            now_mono = time.monotonic()
            with self._cache_lock:
                cached = self._search_cache.get(cache_key)
                if cached is not None and (now_mono - cached[0]) < SEARCH_CACHE_TTL_SECONDS:
                    with self._metrics_lock:
                        self._cache_hits += 1
                    return dict(cached[1])
            with self._metrics_lock:
                self._cache_misses += 1

        blobs, q_dim, model_tag = self._embed_texts([q])
        q_vec = None
        if q_dim > 0 and blobs[0] and np is not None:
            q_vec = np.frombuffer(blobs[0], dtype=np.float32)

        with self._db_lock:
            conn = self.connect()
            try:
                if kind_filter:
                    all_rows = conn.execute(
                        "SELECT id, kind, title, key_slug, content, tags_json, metadata_json, dim, embedding, visual_sig_json, updated_at FROM memories WHERE kind = ?",
                        (kind_filter,),
                    ).fetchall()
                else:
                    all_rows = conn.execute(
                        "SELECT id, kind, title, key_slug, content, tags_json, metadata_json, dim, embedding, visual_sig_json, updated_at FROM memories"
                    ).fetchall()

                # Filter project scope BEFORE ranking so foreign-project items never affect IDF/TF-IDF or top_k.
                rows = [
                    r for r in all_rows
                    if self._row_visible_for_project(r["metadata_json"], proj, include_all_projects)
                ]
                allowed_ids = {int(r["id"]) for r in rows}

                fts_scores: dict[int, float] = {}
                if self._fts_available and allowed_ids:
                    fq = _fts_query(q)
                    if fq:
                        try:
                            fts_rows = conn.execute(
                                "SELECT rowid, bm25(memories_fts) AS rank FROM memories_fts WHERE memories_fts MATCH ? ORDER BY rank LIMIT 100",
                                (fq,),
                            ).fetchall()
                            for fr in fts_rows:
                                rid = int(fr["rowid"])
                                if rid not in allowed_ids:
                                    continue
                                raw_bm = float(fr["rank"])
                                norm_bm = 1.0 / (1.0 + max(0.0, raw_bm + 5.0)) if raw_bm < 0 else 1.0 / (1.0 + raw_bm + 5.0)
                                fts_scores[rid] = min(1.0, max(0.0, norm_bm))
                        except sqlite3.OperationalError:
                            pass
            finally:
                conn.close()

        if not rows:
            empty_out = {
                "ok": True,
                "action": "search",
                "query": q,
                "model": model_tag,
                "backend": self.active_backend,
                "db_path": str(self.db_path),
                "singleton_loaded": self._embed_model is not None,
                "results": [],
            }
            if not bypass_cache:
                self._store_cache(cache_key, empty_out)
            return empty_out

        docs = [f"{r['title']} {r['content']} {r['tags_json']}" for r in rows]
        tfidf = _tfidf_scores(q, docs)

        scored: list[tuple[float, sqlite3.Row, dict[str, float]]] = []
        for idx, r in enumerate(rows):
            rid = int(r["id"])
            s_tfidf = tfidf[idx]
            s_fts = fts_scores.get(rid, 0.0)
            s_vec = 0.0
            if q_vec is not None and int(r["dim"] or 0) == q_dim and r["embedding"] and np is not None:
                rv = np.frombuffer(r["embedding"], dtype=np.float32)
                s_vec = max(0.0, min(1.0, float(np.dot(rv, q_vec))))
                total_score = 0.55 * s_vec + 0.25 * s_fts + 0.20 * s_tfidf
            else:
                total_score = 0.50 * s_fts + 0.50 * s_tfidf
            scored.append((
                total_score,
                r,
                {"vec": round(s_vec, 4), "fts5": round(s_fts, 4), "tfidf": round(s_tfidf, 4)},
            ))

        scored.sort(key=lambda item: item[0], reverse=True)
        results = []
        for score, r, breakdown in scored[:top_k]:
            results.append({
                "id": int(r["id"]),
                "score": round(float(score), 4),
                "score_breakdown": breakdown,
                "kind": r["kind"],
                "title": r["title"],
                "key_slug": r["key_slug"],
                "content": r["content"][:500],
                "tags": json.loads(r["tags_json"] or "[]"),
                "metadata": json.loads(r["metadata_json"] or "{}"),
                "updated_at": r["updated_at"],
            })

        out = {
            "ok": True,
            "action": "search",
            "query": q,
            "model": model_tag,
            "backend": self.active_backend,
            "db_path": str(self.db_path),
            "singleton_loaded": self._embed_model is not None,
            "results": results,
        }
        if not bypass_cache:
            self._store_cache(cache_key, out)
        return out

    def _store_cache(self, key: tuple[str, str, int, str], value: dict[str, Any]) -> None:
        with self._cache_lock:
            if len(self._search_cache) >= SEARCH_CACHE_MAX_ENTRIES:
                oldest_key = min(self._search_cache, key=lambda k: self._search_cache[k][0])
                self._search_cache.pop(oldest_key, None)
            self._search_cache[key] = (time.monotonic(), dict(value))

    def match_visual(
        self,
        image_input: str | Path | bytes | Image.Image,
        top_k: int = 3,
        kind_filter: str = "",
        project_slug: str = "",
        include_all_projects: bool = False,
    ) -> dict[str, Any]:
        """Match an image against stored visual signatures (fast PIL-only)."""
        sig = compute_visual_signature(image_input)
        proj = str(project_slug or "").strip()
        with self._db_lock:
            conn = self.connect()
            try:
                if kind_filter:
                    all_rows = conn.execute(
                        "SELECT id, kind, title, key_slug, content, tags_json, metadata_json, visual_sig_json, updated_at FROM memories WHERE kind = ? AND visual_sig_json != ''",
                        (kind_filter,),
                    ).fetchall()
                else:
                    all_rows = conn.execute(
                        "SELECT id, kind, title, key_slug, content, tags_json, metadata_json, visual_sig_json, updated_at FROM memories WHERE visual_sig_json != ''"
                    ).fetchall()
            finally:
                conn.close()

        rows = [
            r for r in all_rows
            if self._row_visible_for_project(r["metadata_json"], proj, include_all_projects)
        ]
        matches: list[tuple[float, sqlite3.Row, dict[str, Any]]] = []
        for r in rows:
            try:
                stored_sig = json.loads(r["visual_sig_json"])
            except (TypeError, ValueError):
                continue
            sim = visual_similarity(sig, stored_sig)
            matches.append((sim, r, stored_sig))

        matches.sort(key=lambda item: item[0], reverse=True)
        out_sig = {k: v for k, v in sig.items() if k != "hist_vec"}
        return {
            "ok": True,
            "query_signature": out_sig,
            "backend": self.active_backend,
            "results": [
                {
                    "id": int(r["id"]),
                    "score": round(float(sim), 4),
                    "kind": r["kind"],
                    "title": r["title"],
                    "key_slug": r["key_slug"],
                    "content": r["content"][:400],
                    "tags": json.loads(r["tags_json"] or "[]"),
                    "metadata": json.loads(r["metadata_json"] or "{}"),
                    "dominant_colors": stored_sig.get("dominant_colors", []),
                    "orientation": stored_sig.get("orientation", ""),
                    "mode": stored_sig.get("mode", ""),
                    "updated_at": r["updated_at"],
                }
                for sim, r, stored_sig in matches[:top_k]
            ],
        }

    def list_entries(
        self,
        top_k: int = 10,
        kind_filter: str = "",
        project_slug: str = "",
        include_all_projects: bool = False,
    ) -> dict[str, Any]:
        proj = str(project_slug or "").strip()
        with self._db_lock:
            conn = self.connect()
            try:
                if kind_filter:
                    all_rows = conn.execute(
                        "SELECT id, kind, title, key_slug, content, tags_json, metadata_json, updated_at FROM memories WHERE kind = ? ORDER BY updated_at DESC",
                        (kind_filter,),
                    ).fetchall()
                else:
                    all_rows = conn.execute(
                        "SELECT id, kind, title, key_slug, content, tags_json, metadata_json, updated_at FROM memories ORDER BY updated_at DESC"
                    ).fetchall()
            finally:
                conn.close()
        rows = [
            r for r in all_rows
            if self._row_visible_for_project(r["metadata_json"], proj, include_all_projects)
        ][:top_k]
        return {
            "ok": True,
            "action": "list",
            "db_path": str(self.db_path),
            "backend": self.active_backend,
            "results": [
                {
                    "id": int(r["id"]),
                    "kind": r["kind"],
                    "title": r["title"],
                    "key_slug": r["key_slug"],
                    "content": r["content"][:500],
                    "tags": json.loads(r["tags_json"] or "[]"),
                    "metadata": json.loads(r["metadata_json"] or "{}"),
                    "updated_at": r["updated_at"],
                }
                for r in rows
            ],
        }

    def delete(self, target: str, project_slug: str = "") -> dict[str, Any]:
        clean = str(target or "").strip()
        if not clean:
            raise ValueError("query_or_entry (id or key_slug) is required for delete")

        def remove(conn):
            field = "id" if clean.isdigit() else "key_slug"
            row = conn.execute(f"SELECT id, metadata_json FROM memories WHERE {field} = ?", (clean,)).fetchone()
            if not row or not self._row_visible_for_project(row["metadata_json"], project_slug, False):
                return 0
            conn.execute("DELETE FROM memories WHERE id = ?", (row["id"],))
            if self._fts_available:
                conn.execute("DELETE FROM memories_fts WHERE rowid = ?", (row["id"],))
            return 1

        with self._db_lock:
            deleted = self._execute_write_with_retry(remove)
        if deleted:
            self.invalidate_cache()
        return {"ok": True, "action": "delete", "deleted": deleted, "target": clean}

    def stats(self) -> dict[str, Any]:
        with self._db_lock:
            conn = self.connect()
            try:
                total = int(conn.execute("SELECT COUNT(*) FROM memories").fetchone()[0])
                by_kind = {
                    str(r["kind"]): int(r["cnt"])
                    for r in conn.execute("SELECT kind, COUNT(*) AS cnt FROM memories GROUP BY kind").fetchall()
                }
                with_visual = int(
                    conn.execute("SELECT COUNT(*) FROM memories WHERE visual_sig_json != ''").fetchone()[0]
                )
            finally:
                conn.close()
        return {
            "ok": True,
            "action": "stats",
            "db_path": str(self.db_path),
            "model": self.embed_model_name if self._embed_model is not None else "offline-hybrid-fts-tfidf",
            "backend": self.active_backend,
            "fts5_enabled": bool(self._fts_available),
            "fastembed_local_cache": _has_local_fastembed_cache(self.models_dir, self.embed_model_name),
            "singleton_loaded": self._embed_model is not None,
            "total_entries": total,
            "visual_signatures": with_visual,
            "by_kind": by_kind,
        }

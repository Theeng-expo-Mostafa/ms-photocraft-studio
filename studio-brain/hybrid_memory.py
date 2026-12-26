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
import re
import sqlite3
import threading
import time
from collections import Counter
from pathlib import Path
from typing import Any

from PIL import Image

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

    def _log(self, msg: str) -> None:
        if callable(self._logger):
            self._logger(msg)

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

    def connect(self) -> sqlite3.Connection:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=15)
        conn.row_factory = sqlite3.Row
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
        conn.commit()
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

    def upsert(
        self,
        kind: str,
        title: str,
        content: str,
        tags: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
        key_slug: str | None = None,
        visual_sig: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        clean_content = str(content or "").strip()
        if not clean_content:
            raise ValueError("content must be non-empty")
        clean_tags = [str(t) for t in (tags or [])]
        clean_meta = dict(metadata or {})
        slug_val = str(key_slug).strip() or None if key_slug else None
        sig_json = json.dumps(visual_sig, ensure_ascii=False) if visual_sig else ""
        blobs, dim, model_tag = self._embed_texts([f"{title}\n{clean_content}".strip() if title else clean_content])
        blob = blobs[0]
        ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        tags_json = json.dumps(clean_tags, ensure_ascii=False)
        meta_json = json.dumps(clean_meta, ensure_ascii=False)

        with self._db_lock:
            conn = self.connect()
            try:
                if slug_val:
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
                conn.commit()
                total = int(conn.execute("SELECT COUNT(*) FROM memories").fetchone()[0])
            finally:
                conn.close()

        return {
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
        }

    def bulk_upsert(
        self,
        items: list[tuple[str, str, str, str, list[str], dict[str, Any], dict[str, Any] | None]],
    ) -> dict[str, Any]:
        """Bulk upsert (kind, title, key_slug, content, tags, metadata, visual_sig)."""
        if not items:
            return {"ok": True, "indexed": 0, "db_path": str(self.db_path), "backend": self.active_backend}

        blobs, dim, model_tag = self._embed_texts([f"{t}\n{c}" for _, t, _, c, _, _, _ in items])
        ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

        with self._db_lock:
            conn = self.connect()
            try:
                for (kind, title, slug_val, content, tags, meta, vis_sig), blob in zip(items, blobs):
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
                            json.dumps(meta, ensure_ascii=False),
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
                conn.commit()
                total = int(conn.execute("SELECT COUNT(*) FROM memories").fetchone()[0])
            finally:
                conn.close()
        return {
            "ok": True,
            "indexed": len(items),
            "total_entries": total,
            "model": model_tag,
            "backend": self.active_backend,
            "db_path": str(self.db_path),
        }

    def search(self, query: str, top_k: int = 5, kind_filter: str = "") -> dict[str, Any]:
        """Hybrid search combining local fastembed (when cached), SQLite FTS5, and TF-IDF."""
        q = str(query or "").strip()
        if not q:
            raise ValueError("query must be non-empty")

        blobs, q_dim, model_tag = self._embed_texts([q])
        q_vec = None
        if q_dim > 0 and blobs[0] and np is not None:
            q_vec = np.frombuffer(blobs[0], dtype=np.float32)

        with self._db_lock:
            conn = self.connect()
            try:
                if kind_filter:
                    rows = conn.execute(
                        "SELECT id, kind, title, key_slug, content, tags_json, metadata_json, dim, embedding, visual_sig_json, updated_at FROM memories WHERE kind = ?",
                        (kind_filter,),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        "SELECT id, kind, title, key_slug, content, tags_json, metadata_json, dim, embedding, visual_sig_json, updated_at FROM memories"
                    ).fetchall()

                fts_scores: dict[int, float] = {}
                if self._fts_available:
                    fq = _fts_query(q)
                    if fq:
                        try:
                            fts_rows = conn.execute(
                                "SELECT rowid, bm25(memories_fts) AS rank FROM memories_fts WHERE memories_fts MATCH ? ORDER BY rank LIMIT 50",
                                (fq,),
                            ).fetchall()
                            for fr in fts_rows:
                                # SQLite bm25 returns negative numbers where more negative = better.
                                raw_bm = float(fr["rank"])
                                norm_bm = 1.0 / (1.0 + max(0.0, raw_bm + 5.0)) if raw_bm < 0 else 1.0 / (1.0 + raw_bm + 5.0)
                                fts_scores[int(fr["rowid"])] = min(1.0, max(0.0, norm_bm))
                        except sqlite3.OperationalError:
                            pass
            finally:
                conn.close()

        if not rows:
            return {
                "ok": True,
                "action": "search",
                "query": q,
                "model": model_tag,
                "backend": self.active_backend,
                "db_path": str(self.db_path),
                "singleton_loaded": self._embed_model is not None,
                "results": [],
            }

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

        return {
            "ok": True,
            "action": "search",
            "query": q,
            "model": model_tag,
            "backend": self.active_backend,
            "db_path": str(self.db_path),
            "singleton_loaded": self._embed_model is not None,
            "results": results,
        }

    def match_visual(
        self,
        image_input: str | Path | bytes | Image.Image,
        top_k: int = 3,
        kind_filter: str = "",
    ) -> dict[str, Any]:
        """Match an image against stored visual signatures (fast PIL-only)."""
        sig = compute_visual_signature(image_input)
        with self._db_lock:
            conn = self.connect()
            try:
                if kind_filter:
                    rows = conn.execute(
                        "SELECT id, kind, title, key_slug, content, tags_json, metadata_json, visual_sig_json, updated_at FROM memories WHERE kind = ? AND visual_sig_json != ''",
                        (kind_filter,),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        "SELECT id, kind, title, key_slug, content, tags_json, metadata_json, visual_sig_json, updated_at FROM memories WHERE visual_sig_json != ''"
                    ).fetchall()
            finally:
                conn.close()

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

    def list_entries(self, top_k: int = 10, kind_filter: str = "") -> dict[str, Any]:
        with self._db_lock:
            conn = self.connect()
            try:
                if kind_filter:
                    rows = conn.execute(
                        "SELECT id, kind, title, key_slug, content, tags_json, metadata_json, updated_at FROM memories WHERE kind = ? ORDER BY updated_at DESC LIMIT ?",
                        (kind_filter, top_k),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        "SELECT id, kind, title, key_slug, content, tags_json, metadata_json, updated_at FROM memories ORDER BY updated_at DESC LIMIT ?",
                        (top_k,),
                    ).fetchall()
            finally:
                conn.close()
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

    def delete(self, target: str) -> dict[str, Any]:
        clean = str(target or "").strip()
        if not clean:
            raise ValueError("query_or_entry (id or key_slug) is required for delete")
        with self._db_lock:
            conn = self.connect()
            try:
                if clean.isdigit():
                    entry_id = int(clean)
                    cur = conn.execute("DELETE FROM memories WHERE id = ?", (entry_id,))
                    if self._fts_available:
                        conn.execute("DELETE FROM memories_fts WHERE rowid = ?", (entry_id,))
                else:
                    row = conn.execute("SELECT id FROM memories WHERE key_slug = ?", (clean,)).fetchone()
                    cur = conn.execute("DELETE FROM memories WHERE key_slug = ?", (clean,))
                    if self._fts_available and row:
                        conn.execute("DELETE FROM memories_fts WHERE rowid = ?", (int(row["id"]),))
                conn.commit()
                deleted = int(cur.rowcount)
            finally:
                conn.close()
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

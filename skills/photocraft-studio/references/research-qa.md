# Phase 3 Reference — Research Scout, Design QA & Curated Action Corpus

> Reference companion for `skills/photocraft-studio/SKILL.md`. Keeps `SKILL.md` strictly `< 8,192` bytes while documenting all Phase 3 (`002-research-scout-qa-atn`) contracts under Constitution v1.1.0 Principle VI (Clean Architecture & DDIA).

## 1. `@research-scout` & Research REST Routes

- **Preflight Gate (Mandatory, Fail-Closed):** Every research call (`POST /api/research/scout`, `POST /api/research/watchlist/sync`, or `@research-scout` SDK tools `research_scout` / `watchlist_sync`) requires fresh, trusted `photocraft:studio_preflight` evidence bound to the exact `project_slug` and `task` (`<= 60s`). Any local match returns `LOCAL_MATCH` (`409`); missing, stale, or warned preflight returns `PREFLIGHT_REQUIRED` (`409`) with **zero outbound network calls**.
- **Access Controls (REST):** Loopback peers only, strict `Host`/`Origin`, constant-time session bearer token (`STUDIO_RESEARCH_BEARER`), `<= 8 KiB` strict JSON body (duplicate keys rejected), max 1 in-flight per project, and 6 requests/min per session.
- **Visual Scout Priority (Sequential, No Parallel Calls):**
  1. `site:pinterest.com <public-tag> graphic design <zone>` (4s budget)
  2. `site:behance.net <public-tag> graphic design <zone>` (4s budget)
  3. `<public-tag> graphic design <zone>` (Google fallback, 4s budget; 12s overall)
  - Returns `<= 4,096` UTF-8 bytes with actual HTTPS source, composition note, actual brand profile HEX colors (`primary`, `secondary`, `accent`), and all 3 Anti-Copy adaptations (`palette`, `assets`, `layout`). Never includes client briefs or project slugs in queries.
- **Watchlist Sync (`studio-brain/github_watchlist.json` v1):**
  - Intersects v1 config with the compiled 9-repository allowlist (`adobe/skills`, `higgsfield-ai/skills`, `alisaitteke/photoshop-mcp`, `francisanderson/photoshop-mcp`, `Immersive-Media-Technologies/photoshop-mcp-imt`, `mikechambers/adb-mcp`, `storytold/photocraft`, `sbaril/Photoshop-Scripts`, `bjango/Bjango-Actions`).
  - HTTPS GET to `api.github.com` only, no redirects, pinned 40-hex commit resolution, license digest check, `.md`/`.json`/`.atn` only, inert tag extraction (ATN bytes discarded, zero remote execution).
  - Automatic promotion (`researchPromotion.ts` -> `studio-brain/research_store.py`) requires candidate binding, revision, exact `preview_sha256`, passing independent visual review, and safe local step allowlist; writes atomically under shared `writer_lock` to `studio-brain/imported_skills/<id>.json` (v1) or `learned_recipes.json` (v2 `scout_<id>`) with Hybrid Memory reconciliation.

## 2. Five New Python MCP Design QA Tools (27 Total Tools)

| Tool | Inputs | Success Body (`ok: true`) |
|---|---|---|
| `studio_get_instructions` | `{brand_profile?: ID="default_dark", zone?: Zone="ig_4_5"}` | `{rules, gotchas, palette, fonts, references}` (`<= 4,096` bytes) |
| `detect_overlaps` | `{ignore_ids?: LayerId[]=[], min_area?: int=1}` | `{pairs: [{a, b, box, area}]}` (read-only, visible leaves + effects) |
| `snap_to_safe_area` | `{layer_id, zone, apply?: bool=false, checkpoint_id?: ID}` | `{before, after, dx, dy, applied}` (no resize, respects `yt_16_9` avoid zone) |
| `fit_text_to_box` | `{layer_id, box, zone, min_px?: int=8, apply?: bool=false, checkpoint_id?: ID}` | `{size_px, bounds, direction, language, applied}` (RTL Arabic `rtl`/`ar`, `<= 512` probes) |
| `save_checkpoint` | `{request_id: ID, project_slug: ID, name: ID}` | `{checkpoint_id, path, bytes, sha256, revision}` (crash-safe sibling staging + fsync + atomic no-replace rename) |

- **Standardized Error Envelope (All 27 Tools):** Every domain failure or exception returns `isError: true` with `{ok: false, code, message, suggested_next_tool, error}` (sanitized, no stack traces or sensitive paths). Unknown tools preserve JSON-RPC `-32601`.

## 3. Brand Consistency CLI & Curated Action Corpus

- **Brand Audit CLI:** `python3 scripts/validate_brand_consistency.py --input <root-relative.json> --json` checks all 5 rules (60/30/10 palette ±5pp including unmatched pixels, 1–2 font families, ordered grade, ±2px grid anchors, safe zones + avoid zones). Exit codes: `0` clean, `1` violations, `2` invalid/missing evidence.
- **Curated `.atn` Corpus (`studio-brain/actions/MANIFEST.json` v1):** 16 pinned files totaling `838,476` bytes (`< 0.9 MB`) with 7 full license notices in `studio-brain/actions/licenses/`. Both `run_action` and generic `photocraft_call` (`actions.load` / `actions.play`) block tampered, `fixture` (`test.atn`), and `unsupported` managed actions.

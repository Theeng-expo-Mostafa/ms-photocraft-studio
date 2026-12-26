# `PLAN.md` — Master Spec-Driven Roadmap (`ms-photocraft-studio`)

> **Binding Roadmap:** Every phase and future feature in `Theeng-expo-Mostafa/ms-photocraft-studio` executes under GitHub Spec Kit governance, strict 1:1 branch-to-spec mapping, and green CI gates before merging to `main`.

---

## Section 0 — Spec Kit & Git Governance Rules

1. **Sequential Spec-to-Branch Mapping (1:1 Rule):**
   - Every new specification uses sequential numbering (`branch_numbering: sequential` in `.specify/extensions/git/git-config.yml`).
   - Branch names and specification folders **MUST** match 1:1 in English kebab-case:
     - Branch: `<NNN-slug>` (e.g., `000-speckit-governance-ci`, `001-rust-first-claude-harness`)
     - Spec path: `specs/<NNN-slug>/spec.md`
   - Validate branch naming via `speckit.git.validate` before opening PRs.
2. **Branch Protection & No Direct Commits to `main`:**
   - Never commit or push directly to `main` in either `ms-photocraft-studio` or `photocraft`.
   - Every change lands on a spec/feature branch and merges only after `.github/workflows/ci-spec-gate.yml` completes with `conclusion == success`.
   - Existing legacy feature branches (`feat/rust-first-claude-harness`, `feat/ms-studio-panel-audit-cli`) remain preserved and untouched by Phase 0.
3. **Multi-Agent Compatibility:**
   - `.specify/` templates, constitution (`.specify/memory/constitution.md`), and scripts support `claude` (`.claude/skills/speckit-*`), `codex`, `agy`, and `opencode` workflows.
   - Keep all internal specs, code, configs, workflows, and commits strictly in **English**.
4. **Hard Technical Guardrails:**
   - **Windows `E:` Isolation:** All portable data, caches, fonts, packages, and projects stay inside `E:\Programs\PhotoCraft-Mobde3\`. Zero writes to `C:`.
   - **Memory Ceiling:** Combined runtime Peak RSS strictly **`< 1.2 GB`**.
   - **No Heavy ML Frameworks:** Never install or import `torch`, `tensorflow`, or `jax`.
   - **Skill Cap:** `skills/photocraft-studio/SKILL.md` strictly **`< 8,192` bytes**.
   - **Secrets:** Never commit `PhotoCraftData/.env.local`, `control.token`, API keys, or forbidden binaries.
   - **Designer-Only Sandbox & Visual Review:** Run `studio_preflight` before edits, block coding/shell tools in designer harness mode, and verify visual output via `get_preview` before completion.

---

## Phase 0 — `000-speckit-governance-ci` (Completed & Verified)

- **Repository:** `Theeng-expo-Mostafa/ms-photocraft-studio`
- **Branch:** `000-speckit-governance-ci` (branched from `origin/main`, CI Run `51897827829` passed green)
- **Spec:** `specs/000-speckit-governance-ci/spec.md`
- **Deliverables:**
  1. Install and initialize GitHub Spec Kit (`specify-cli` + bundled `git` extension) with `branch_numbering: sequential`.
  2. Author `.specify/memory/constitution.md` aligned with `STUDIO_CONSTITUTION.md` and `AGENT_HANDOFF.md`.
  3. Persist `PLAN.md` (this roadmap) and `specs/000-speckit-governance-ci/spec.md`.
  4. Add `.github/workflows/ci-spec-gate.yml` enforcing:
     - Secret & forbidden-file audit (including `oc_sk_`, `sk-ant-`, `sk-or-`, `AIza`, `.exe`/`.dll`) + zero `torch`/`tensorflow`/`jax` imports + `SKILL.md < 8,192` bytes.
     - 1:1 `specs/<branch>/spec.md` verification for numbered branches.
     - `studio-panel`: `npm ci`, `typecheck` (or `npx tsc --noEmit`), `build`, and `test` (when defined).
     - Python `mcp/`, `studio-brain/`, and `scripts/` syntax compile + `mcp/tests` unittest discovery (when present).
  5. Validate locally, commit, push, verify green CI, and merge to `main` so all agents inherit Spec Kit immediately.

---

## Phase 1 — `feat/ms-studio-panel-audit-cli` (Windows Rust Desktop & CLI — CI Running)

- **Repository:** `Theeng-expo-Mostafa/photocraft` (separate from Phase 0)
- **Branch:** `feat/ms-studio-panel-audit-cli` (`main` untouched; UI v2 @ `3f7b780c2f`, CI push trigger @ `d8fc1f3de`, Run `51890374536`)
- **Deliverables:**
  - Trigger `.github/workflows/build-ms-photocraft.yml` on `windows-latest` (16 GB RAM GitHub runner) via branch-scoped `push` trigger without touching `main`.
  - Produce verified `MS-PhotoCraft-win-x64` artifact containing both non-empty executables:
    - `MS-PhotoCraft.exe`
    - `photocraft-cli.exe`
  - Preserve `--control 7878`, `--control-token-file`, `portable.txt`, `CRAFT_FONT_STORE`, and right-hand 5-tab Bold Arabic RTL `MS Studio Panel`.

---

## Phase 2 — `001-rust-first-claude-harness` (Hybrid Claude Agent SDK + Vercel AI SDK & MCP Expansion — Implemented on `feat/rust-first-claude-harness` @ `32d0f3a`, Awaiting Phase 4 Windows E2E)

- **Repository:** `Theeng-expo-Mostafa/ms-photocraft-studio`
- **Active Feature Branch:** `feat/rust-first-claude-harness` (`32d0f3a` — 22 MCP tools, 14/14 TS tests, 5/5 Python tests, Peak RSS `~102 MB`; held from merging to `main` until Phase 4 Windows E2E verification)
- **Scope:**
  - **Rust-First Backend (`studio-panel/`):** Remove legacy React/Vite web frontend and `@opencode-ai/sdk`; expose lean REST API on `http://127.0.0.1:8080` matching the native Rust `MS Studio Panel` contract (`3f7b780c2f`).
  - **Hybrid Agent Harness:**
    - Main brain via `@anthropic-ai/claude-agent-sdk` with 4 switchable provider profiles (`opencode-go`, `opencode-console`, `openrouter`, `local-claude`), secrets strictly in `PhotoCraftData/.env.local`.
    - Designer-only sandbox (`disallowedTools: ["Bash", "Edit", "Write", "NotebookEdit"]`) and `PreToolUse` / `PostToolUse` / `Stop` hooks.
    - Native Claude subagents (`canvas-ops`, `assets-hunter`, `qa-auditor`) + in-process `Vercel AI SDK` subagent MCP bridge (`vercel_fast_router`, `vercel_vision_forensics`, `vercel_qa_reviewer`).
  - **MCP & Memory Expansion (`mcp/`, `studio-brain/`):**
    - Offline-safe hybrid memory (local-cache-only `fastembed`, SQLite FTS5/TF-IDF, PIL visual signatures `< 20 ms`, `< 1.2 GB` Peak RSS).
    - `studio-brain/DESIGNER_AGENT.md` graphic designer constitution.
    - Expanded MCP tools (`search_free_assets`, `insert_asset_layer`, `remove_masked_object`, `match_reference_memory`, `build_carousel_deck`, structured `init_design_project`).
  - **Gate:** Full `ci-spec-gate.yml` pass + unit/integration test coverage + Phase 4 Windows E2E verification before merging to `main`.

---

## Phase 3 — `002-research-scout-qa-atn` (`@research-scout` + Design QA Tools + Full Open-Source `.atn` Library)

Phase 3 independent Cloud audit on `002-research-scout-qa-atn` completed against `daac146` plus audit fixes. Panel typecheck/build, 39 TypeScript tests and 61 Python tests passed. All 16 action hashes matched (838,476 bytes). See [audit evidence](specs/002-research-scout-qa-atn/checklists/requirements.md).

Phase 4 Windows E2E is next after green CI. On the isolated E: installation, verify shaped RTL and effects (CHK010), live checkpoint save, durable replacement and restore (CHK011), auto transport, fonts, DirectML and helper rollback (CHK018), and combined installed process RSS below 1,200,000,000 bytes (CHK019). Keep both main branches unchanged pending evidence and separate merge approval.


- **Repository:** `Theeng-expo-Mostafa/ms-photocraft-studio`
- **Branch / Spec:** `002-research-scout-qa-atn` -> `specs/002-research-scout-qa-atn/spec.md`
- **Scope:**
  1. **`@research-scout` Subagent & `studio-brain/github_watchlist.json`:**
     - **Trigger Rule:** Always check local memory/recipes/actions via `studio_preflight` first; invoke `@research-scout` only when visual inspiration or a missing skill/workflow is required.
     - **Track 1 — Visual Inspiration Priority (Strict Order):** `1. Pinterest (site:pinterest.com)` -> `2. Behance (site:behance.net)` -> `3. Google`, returning compact JSON (composition notes, suggested `60/30/10` HEX palette, source links, and mandatory **3-Point Anti-Copy** adaptation).
     - **Track 2 — Live GitHub Skills & Actions Watchlist:** Read-only safe ingestion (`.md`, `.atn`, `.json` knowledge files ONLY — never executing untrusted remote scripts/code) from trusted open-source repos in `studio-brain/github_watchlist.json`: `adobe/skills`, `higgsfield-ai/skills`, `alisaitteke/photoshop-mcp`, `francisanderson/photoshop-mcp`, `Immersive-Media-Technologies/photoshop-mcp-imt`, `mikechambers/adb-mcp`, `sbaril/Photoshop-Scripts`, `bjango/Bjango-Actions`, and `storytold/photocraft`.
     - **Auto-Evolving Brain:** Adapt discovered techniques to PhotoCraft commands, verify with `get_preview`, and persist validated recipes/skills into `studio-brain/imported_skills/` or `studio-brain/learned_recipes.json` with source URL, license, and timestamp.
  2. **5 High-Impact Design QA & Reliability MCP Tools (`mcp/server.py`) + Brand Consistency Validator:**
     - `studio_get_instructions` (single-call constitution + gotchas + palettes/fonts primer, inspired by `adb-mcp`).
     - `detect_overlaps`, `snap_to_safe_area`, and `fit_text_to_box` (adapted from `francisanderson/photoshop-mcp` for Arabic RTL safety).
     - `save_checkpoint` (rollback snapshot before multi-step edits) + unified structured error envelope `{ok: false, code, message, suggested_next_tool}` (inspired by `photoshop-mcp-imt`).
     - `scripts/validate_brand_consistency.py` auditing `60/30/10` palettes, 1–2 font limit, uniform grading, Grid Anchors, and platform Safe Zones.
  3. **Full Open-Source `.atn` Action Corpus (`studio-brain/actions/`, `< 0.9 MB` total):**
     - Import and attribute remaining MIT/BSD/Unlicense `.atn` packs (`sbaril/Photoshop-Scripts`, `bjango/Bjango-Actions`, `BKWLD/photoshop-actions`, `damsmcfly/photoshop-cleaner-trimmer`, `overbyte/photoshop-gif-creator-script`, `uclagamelab/AlphaUtilityAdditions`, `mrijk/atntools`) in `ATTRIBUTION.md` and `studio-brain/actions/MANIFEST.json`.
  - **Gate:** Full `ci-spec-gate.yml` pass + unit tests for `@research-scout` priority order, safe-ingestion guard, QA tools, and `.atn` manifest; zero heavy ML frameworks; Peak RSS `< 1.2 GB`.

---

## Phase 4 — `003-windows-e2e-deployment` (Windows `E:` E2E & Merge to `main`)

- **Repository:** `Theeng-expo-Mostafa/ms-photocraft-studio`
- **Branch / Spec:** `003-windows-e2e-deployment` -> `specs/003-windows-e2e-deployment/spec.md`
- **Scope:**
  - Deploy `MS-PhotoCraft.exe` and `photocraft-cli.exe` into `E:\Programs\PhotoCraft-Mobde3\`.
  - Verify `launch-studio-silent.vbs` -> `launch-photocraft-mcp.bat` -> `scripts/studio-watcher.ps1` lifecycle (port `8080` + `--control 7878` + clean descendant shutdown).
  - Verify `PHOTOCRAFT_MODE=auto` live vs headless CLI fallback, Arabic RTL glyph rendering, Designer-Only sandbox, Visual Review Loop (`get_preview`), and zero writes to `C:`.
  - Complete security audit, green CI on all open PRs, and merge approved phases into `main`.

---

## Phase 5+ — Continuous Future Evolution Protocol

For every new capability beyond Phase 4:
1. Pull latest `origin/main` and run `speckit-git-feature` (sequential numbering) to create `<NNN-slug>` + `specs/<NNN-slug>/spec.md`.
2. Draft `plan.md` and `tasks.md` under `specs/<NNN-slug>/` honoring `.specify/memory/constitution.md`.
3. Implement in small, testable commits strictly in English.
4. Keep `SKILL.md < 8,192` bytes, Peak RSS `< 1.2 GB`, zero secrets, zero `torch`/`tensorflow`/`jax`.
5. Push branch -> verify green `.github/workflows/ci-spec-gate.yml` -> open PR -> merge to `main`.
6. Update `PROJECT_MEMORY.md` and `PROJECT_MAP.md` as part of verified completion.

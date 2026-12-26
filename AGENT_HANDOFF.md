# AGENT_HANDOFF — `ms-photocraft-studio`

> Read this file first when resuming in a new session or cloud agent. Keep internal files in English; reply to the owner (Mostafa) in Arabic / Egyptian Arabic.

## 1. Repository & Fork Topology
- **Active studio repo (read/write):** `https://github.com/Theeng-expo-Mostafa/ms-photocraft-studio` (`002-research-scout-qa-atn` active work branch; base `main` unchanged until merged)
- **Rust core fork (`theeng-expo-mostafa/photocraft`):** `https://github.com/Theeng-expo-Mostafa/photocraft`
  - `main`: **untouched** (`286535521`, kept clean for upstream Sync fork)
  - Active native panel branch: **`feat/ms-studio-panel-audit-cli`** (`3f7b780c2f`+; CI trigger `d8fc1f3de` running `.github/workflows/build-ms-photocraft.yml` on `windows-latest` 16 GB RAM runner). Never run `cargo build --release -p photocraft` locally on 2 GB RAM remotes.
- **Automatic Transport:** Defaults to `PHOTOCRAFT_MODE=auto`. Uses live TCP when `127.0.0.1:7878` responds within 250 ms, otherwise uses one-shot CLI (`PHOTOCRAFT_CLI`, `photocraft-cli.exe`, or `.local-bin/bin/photocraft-cli` under `PHOTOCRAFT_ROOT`). Check `studio_preflight.runtime.effective_mode` and `cli_available`.

## 2. Historical Phase 2 State (Studio v2 — Rust-First + Hybrid Claude Harness)
- **Native Desktop Panel (`feat/ms-studio-panel-audit-cli` @ `3f7b780c2f`+):**
  - Clean MIT/Apache-2.0 right-hand dockable 5-tab `MS Studio Panel` (`Chat`, `Assets`, `Recipes`, `Palettes`, `Settings`) in `crates/ui-egui/src/panels/ms_studio_panel/` (`arabic.rs`, `models.rs`, `http_worker.rs`, `ui_tabs.rs`).
  - Zero Mobde3 / Arabian AI School logos or assets; open-source Arabic UI font fallback + contextual RTL shaping; non-blocking `std::net::TcpStream` worker wired to `http://127.0.0.1:8080`.
- **Rust-First Backend & Hybrid Harness (`studio-panel/`, `v2.0.0`):**
  - Legacy React/Vite web frontend (`src/`, `index.html`, `vite.config.ts`, `tsconfig.json`), PhotoCraft Web `/photocraft/` iframe serving, and `@opencode-ai/sdk` completely removed (`12` files, `8` npm packages removed).
  - Lean Express 5/TS backend listening on `http://127.0.0.1:8080` (`GET /` returns minimal JSON status) matching all native Rust 5-tab panel v2 endpoints, including contract fixes (`GET /api/brain` `projects: string[]`, `POST /api/chat` `preflightSummary: string`).
  - **Main Brain (`@anthropic-ai/claude-agent-sdk` `server/claudeHarness.ts`):**
    - 4 switchable profiles: `opencode-go` (**DEFAULT**, `glm-5.3` / `kimi-k3.1-pro` / `hy4-flash`), `opencode-console`, `openrouter`, `local-claude` (`settingSources: ["user","project","local"]` + optional `CLAUDE_CODE_EXECUTABLE`).
    - Always spreads `{ ...process.env, ...profileEnv }`, clears `ANTHROPIC_API_KEY: ""` on proxy profiles, never appends `/v1/messages` to `ANTHROPIC_BASE_URL`, enforces `maxTurns` (`16`) & `maxBudgetUsd` (`0.75`).
    - Strict graphic designer sandbox: loads `studio-brain/DESIGNER_AGENT.md`, `disallowedTools: ["Bash","Edit","Write","NotebookEdit"]`, `allowedTools` includes `"Agent"`, `mcp__photocraft__*`, `mcp__vercel-subagents__*`, and enabled external MCPs/plugins.
    - Native Claude subagents (`canvas-ops`, `assets-hunter`, `qa-auditor`) on `model: "haiku"`.
    - Permanent hooks: `PreToolUse` (path traversal + `.env.local`/secrets block + mandatory `studio_preflight`), `PostToolUse` (logs tool sequences for Save Taste & Recipe), `Stop` (requires `get_preview` QA after multi-step edits).
  - **Vercel AI Subagent Bridge (`server/vercelSubagents.ts`):**
    - In-process `createSdkMcpServer({ name: "vercel-subagents" })` exposing `vercel_fast_router`, `vercel_vision_forensics`, and `vercel_qa_reviewer` (`ai` v7, retry cap `<= 2`, supports `Jev`, OpenRouter free `perplexity/decider-flash-v1.3:free` / `scaledown/toolcall:free` / `nvidia/nemotron-3.5-super-vl:free`, and `gemini-3.5-flash-lite` / `gemini-helium`).
  - **External MCP & Secrets & Plugins:**
    - `server/mcpManager.ts`: built-in `photocraft` (`stdio`) + user-managed external `stdio`/`http` MCPs in `PhotoCraftData/external-mcp-servers.json` (partial `{ id, enabled }` toggle; `photocraft` protected from deletion).
    - `server/secretsStore.ts`: loopback-only `GET /api/settings/secrets` (masked only) and `POST /api/settings/secrets` writing allowlisted keys solely to `PhotoCraftData/.env.local`.
    - `server/pluginsManager.ts`: lists/toggles local Claude Agent SDK plugins in `PHOTOCRAFT_ROOT/plugins/`.
  - **Verified (`studio-panel/`):** `npm run typecheck` PASS, `npm run build` PASS, `npm test` **14/14 PASS**, live E2E against `mcp/server.py` connected **22 tools** (`rssMb: 85.7`).
- **MCP Server (`mcp/server.py` + `mcp/studio_extensions.py`) — 22 Tools:**
  - Original 17: `get_state`, `get_preview`, `search_fonts`, `install_font`, `add_styled_text_layer`, `photocraft_list_commands`, `photocraft_call`, `open_file`, `save_document`, `run_action`, `run_recipe`, `save_learned_recipe`, `init_design_project` (now scaffolds `01_Assets_Materials`, `02_Reference`, `03_Brand_Logo`, `04_Exports`), `sync_project_memory`, `analyze_reference_image`, `memory_search_and_learn`, `studio_preflight` *(mandatory Step #1)*.
  - New 5: `search_free_assets` (Iconify/Openverse keyless + optional Pexels/Pixabay), `insert_asset_layer` (safe download to `assets_library/`, optional offline IS-Net cutout), `remove_masked_object` (`lama_fp32.onnx` via DirectML/`onnxruntime` + OpenCV/PIL fallback), `match_reference_memory` (offline visual signature match), `build_carousel_deck` (multi-slide brand-consistent carousel manifest).
- **Offline-Safe Hybrid Memory & Designer Constitution (`studio-brain/`):**
  - `studio-brain/hybrid_memory.py`: local-cache-only `fastembed` check (never crashes offline), SQLite FTS5 + pure-Python TF-IDF fallback, lightweight PIL visual signature (`18.17 ms`).
  - `studio-brain/DESIGNER_AGENT.md`: 3 entry modes, 8-axis forensics + 3-point anti-copy, 4-rule brand consistency (`60/30/10`, 1-2 fonts, uniform grading, Grid Anchors), platform safe zones, 2-layer Arabic RTL typography, visual review loop, program-only mindset.
  - **Verified (`mcp/tests/test_studio_tools.py`):** **5/5 PASS** in `0.466s` (0 warnings), `peak_rss_mb=16.5` (`< 1.2 GB`).
- **Assets & Launch:**
  - `11` recipes in `studio-brain/learned_recipes.json`, `16` `60/30/10` palettes in `studio-brain/brand_profiles.json`, `4` `.atn` packs (`Frequency-Separation.atn` uses `set_name="FS"`), `7` Arabic `.ttf` fonts in `CRAFT_FONT_STORE`.
  - `launch-studio-silent.vbs` -> `launch-photocraft-mcp.bat` (creates `plugins\`) -> `scripts/studio-watcher.ps1` (sets `PHOTOCRAFT_MODE=auto`, `STUDIO_PANEL_HOST=127.0.0.1`, `STUDIO_PANEL_PORT=8080`, scoped PID-tree shutdown on exit).

## 3. Mandatory Laws (Pointer)
- Read `STUDIO_CONSTITUTION.md` and `skills/photocraft-studio/SKILL.md` (`< 8 KB`).
- Engineering & Architecture Skills (bundled in `skills/`, `.agents/skills/`, and `.claude/skills/`): apply **`clean-architecture`** (primary law for Studio & Rust crate/module boundaries, SOLID, Humble Objects, DTOs) and **`designing-data-intensive-applications`** (storage, SQLite/vector memory, schema evolution, retries/idempotency).
- Windows isolation: keep everything on `E:\Programs\PhotoCraft-Mobde3\`; zero writes to `C:` (except Desktop shortcut `MS PhotoCraft Studio.lnk`).
- DirectML guard: keep `onnxruntime>=1.18.0; sys_platform != "win32"` in `requirements-studio.txt`.
- Never commit `PhotoCraftData/`, `mobde3/`, `*.exe`, `.env*`, `*.token`, or secrets; never install/import `torch`/`tensorflow`/`jax`.

## 4. Current handoff

Phase 3 independent Cloud audit on `002-research-scout-qa-atn` completed against `daac146` plus audit fixes. Panel typecheck/build, 39 TypeScript tests and 61 Python tests passed. All 16 action hashes matched (838,476 bytes). See [audit evidence](specs/002-research-scout-qa-atn/checklists/requirements.md).

Phase 4 Windows E2E is next after green CI. On the isolated E: installation, verify shaped RTL and effects (CHK010), live checkpoint save, durable replacement and restore (CHK011), auto transport, fonts, DirectML and helper rollback (CHK018), and combined installed process RSS below 1,200,000,000 bytes (CHK019). Keep both main branches unchanged pending evidence and separate merge approval.

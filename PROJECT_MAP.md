# PROJECT_MAP — `ms-photocraft-studio`

> **Root (Windows Portable):** `E:\Programs\PhotoCraft-Mobde3`  
> **Last Updated:** `2026-12-26`  
> **Rule:** Update this file and [PROJECT_MEMORY.md](PROJECT_MEMORY.md) after **every** completed step, edit, test, or architectural decision. Keep all installs, caches, fonts, and data strictly on `E:` (zero writes to `C:`).

---

## 1. Project Identity

- **App:** Portable Windows build of **PhotoCraft `0.24.6`** (`storytold/photocraft`, `MIT OR Apache-2.0`) paired with the native right-hand 5-tab **`MS Studio Panel`** (`feat/ms-studio-panel-audit-cli`).
- **Architecture (v2 — Rust-First):** Native Rust GUI panel in `MS-PhotoCraft.exe` talks over `http://127.0.0.1:8080` to a lean Node/Express 5 backend running the Hybrid **`@anthropic-ai/claude-agent-sdk`** + **`Vercel AI SDK`** harness and connected via stdio to the **22-tool** `photocraft-mcp` Python server (`PHOTOCRAFT_MODE=auto`: live TCP `127.0.0.1:7878` or headless `photocraft-cli`). Legacy React/Vite web frontend and `@opencode-ai/sdk` were removed.
- **Language Policy:** Internal code, MCP tool names/descriptions, `studio-brain/`, `skills/photocraft-studio/` = **English only** (`SKILL.md` `< 8 KB`). User interaction = Arabic / Egyptian Arabic. Canvas text = Arabic RTL supported.

---

## 2. Directory Map

| Path | Role |
|---|---|
| `MS-PhotoCraft.exe` / `photocraft-cli.exe` | Native desktop GUI (5-tab Arabic `MS Studio Panel` + `--control 7878`) and headless CLI built in GitHub Actions (`windows-latest` 16 GB RAM) |
| `portable.txt` | Empty marker activating Portable Mode → redirects settings/logs to `PhotoCraftData/` |
| `launch-photocraft-mcp.bat` | Auto-detects `MS-PhotoCraft.exe` else `PhotoCraft-Mobde3.exe` (`--ms`, `--mobde3`, `--vanilla`, `--no-panel`, `--panel`), creates `PhotoCraftData/`, `plugins/`, `assets_library/`, `projects/`, generates `control.token` once (owner ACL), delegates to hidden `scripts/studio-watcher.ps1` |
| `scripts/studio-watcher.ps1` | Hidden PID watcher launching PhotoCraft + `studio-panel/dist/server/index.js` (`PHOTOCRAFT_MODE=auto`, `STUDIO_PANEL_HOST=127.0.0.1`, `STUDIO_PANEL_PORT=8080`), stopping **only** its spawned `node.exe` PID and descendant `python.exe` on exit |
| `launch-studio-silent.vbs` | Windowless `wscript.exe` wrapper invoking `launch-photocraft-mcp.bat` (targeted by Desktop shortcut `MS PhotoCraft Studio.lnk`) |
| `AGENT_HANDOFF.md` | Concise handoff summary (v2 Rust-first architecture, 22 MCP tools, 11 recipes, fork topology, Next Exact Step) |
| `STUDIO_CONSTITUTION.md` | Mandatory project constitution (Dual-Repo, `studio_preflight`, language/skill cap, isolation/`< 1.2 GB` RSS, Anti-Copy `60/30/10`) |
| `PhotoCraftData/` | Portable runtime state (`control.token`, `.env.local` [secrets, ACL/0600], `external-mcp-servers.json`, `plugins-state.json`, `tool-sequences.jsonl`, `uploads/`, `logs/`) |
| `plugins/` | Local Claude Agent SDK plugins directory mounted automatically by `studio-panel/server/pluginsManager.ts` |
| `custom/` | `mobde3_custom_helper.py` (multi-provider router: `higgsfield`/`n8n`/`gemini`/`comfyui`, `pexels`/`unsplash`/`local_assets`, ONNX auto-fallback) + `mobde3_providers.json` (zero secrets) |
| `assets_library/` | Local offline stock photos/icons library & safely downloaded asset layers (`insert_asset_layer`) |
| `projects/` | Per-project isolated design workspaces (`01_Assets_Materials/`, `02_Reference/`, `03_Brand_Logo/`, `04_Exports/`, `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `project_state.yaml`, `graphify-out/`) |
| `fonts/` | Local `CRAFT_FONT_STORE` (recursive): `IBMPlexSansArabic-Regular/Bold.ttf`, `custom/Tajawal-Regular/Bold.ttf`, `custom/Amiri-Regular/Bold.ttf`, `custom/Lalezar-Regular.ttf` |
| `mcp/server.py` | Core MCP stdio JSON-RPC 2.0 server (`photocraft-mcp`, **27 tools**, `PHOTOCRAFT_MODE=auto\|live\|headless`, optional `requests` import) |
| `mcp/studio_extensions.py` | Extension tools: `search_free_assets`, `insert_asset_layer`, `remove_masked_object`, `match_reference_memory`, `build_carousel_deck` |
| `mcp/tests/test_studio_tools.py` | Automated Python unit + E2E stdio suite verifying offline hybrid memory, inpaint fallback, asset parsers, 22-tool count, visual signature latency, and RSS |
| `studio-panel/package.json` | Lean Rust-first backend manifest (`@anthropic-ai/claude-agent-sdk`, `ai` v7, `@ai-sdk/{openai,google,anthropic}`, `@modelcontextprotocol/sdk`, `express` 5, `zod` 4); zero React/Vite/`@opencode-ai/sdk` |
| `studio-panel/mcp.servers.json` | Core MCP server config (`photocraft`, `transport: "stdio"`, `PHOTOCRAFT_MODE: "${PHOTOCRAFT_MODE:-auto}"`) |
| `studio-panel/server/index.ts` | Express 5 REST backend on `127.0.0.1:8080` matching all native Rust 5-tab panel v2 endpoints + minimal JSON `GET /` |
| `studio-panel/server/claudeHarness.ts` | Hybrid Claude Agent SDK harness: 4 switchable profiles (`opencode-go` default, `opencode-console`, `openrouter`, `local-claude`), strict designer sandbox, native `haiku` subagents (`canvas-ops`, `assets-hunter`, `qa-auditor`), `PreToolUse`/`PostToolUse`/`Stop` hooks |
| `studio-panel/server/vercelSubagents.ts` | Fast `<1s` pre-router, vision forensics, and QA reviewer via `ai` v7 (retry cap `<= 2`) exposed via in-process `createSdkMcpServer({ name: "vercel-subagents" })` |
| `studio-panel/server/chatEngine.ts` | Chat orchestrator integrating parallel `fastPreRoute` + `studio_preflight`, `claude-agent`/`vercel-ai`/`local-studio` engines, returning string `preflightSummary` & `router` |
| `studio-panel/server/mcpManager.ts` | Manages built-in `photocraft` (`stdio`) + user-enabled external `stdio`/`http` MCPs in `PhotoCraftData/external-mcp-servers.json`; builds SDK `mcpServers` map |
| `studio-panel/server/secretsStore.ts` | Loopback-only masked `GET` / allowlisted `POST` writing secrets solely to `PhotoCraftData/.env.local` (newline-injection safe, `0600` on POSIX) |
| `studio-panel/server/pluginsManager.ts` | Discovers and toggles local Claude Agent SDK plugins in `PHOTOCRAFT_ROOT/plugins/` |
| `studio-panel/server/assetsFallback.ts` | Normalizes assets to Rust `AssetItem` (`camelCase`); keyless Iconify/Openverse + optional Pexels/Pixabay fallback |
| `studio-panel/server/brainReader.ts` | Reads recipes, `.atn` actions, `60/30/10` brand profiles, local fonts, project slugs (`string[]`), `DESIGN.md`, and chat history |
| `studio-panel/server/paths.ts` | Path resolution, `ensureInsideRoot()`, `isPathInsideRoot()`, `isSensitivePath()`, and slug sanitization |
| `studio-panel/tests/harness.test.ts` | Automated `node --test` suite (14 tests) covering Rust v2 REST contracts, env-spread, `ANTHROPIC_API_KEY=""`, `/v1/messages` stripping, hooks, and `vercel-subagents` bridge |
| `studio-brain/DESIGNER_AGENT.md` | Graphic designer constitution (3 entry modes, 8-axis forensics + 3-point anti-copy, 4-rule brand consistency, safe zones, 2-layer Arabic RTL, visual QA loop, program-only mindset) |
| `studio-brain/hybrid_memory.py` | Offline-Safe Hybrid Memory (local-cache-only `fastembed` check, SQLite FTS5 + TF-IDF fallback, lightweight PIL visual signature `<20ms`) |
| `studio-brain/vector-memory/` | Local SQLite semantic memory (`memory.sqlite`, gitignored model cache) |
| `studio-brain/brand_profiles.json` | **16** profiles (2 base + 14 `60/30/10` palettes) |
| `studio-brain/learned_recipes.json` | **11** reusable recipes |
| `studio-brain/lessons_log.md` | Verified engine quirks & workarounds |
| `studio-brain/actions/` | 4 MIT/BSD Photoshop `.atn` sets (`Frequency-Separation.atn` uses `set_name="FS"`) |
| `skills/photocraft-studio/` | Scoped skill (`SKILL.md` strictly `< 8 KB` + `references/`) |
| `mobde3/` | Original open helper (`mobde3_photo_helper.py`, unmodified), `models/isnet-general-use/`, optional `lama_fp32.onnx`, portable Python `3.11.9` |
| `scripts/serve-web.py` & `scripts/setup-remote-linux.sh` | Standalone Linux helper/bootstrap scripts |
| `PROJECT_MAP.md` & `PROJECT_MEMORY.md` | Living root project map & chronological session memory |

---

## 3. MCP Server (`photocraft-mcp`) — 27 Tools

Phase 3 adds `studio_get_instructions`, `detect_overlaps`, `snap_to_safe_area`, `fit_text_to_box` and `save_checkpoint` in the MCP adapter backed by `mcp/design_qa.py` and `mcp/qa_io.py`. The 22 baseline tools follow.

1. `get_state` — Session, dimensions, layers, `CRAFT_FONT_STORE` summary
2. `get_preview` — Canvas PNG export (`mobde3.export` M3RG → Pillow) or `mode="ui"`
3. `open_file` — Open image or `.psd`/`.psb`/`.pcraft`
4. `save_document` — Save editable layered `.psd`/`.psb`/`.pcraft`
5. `search_fonts` — Local `CRAFT_FONT_STORE` + Arabic-priority Google Fonts
6. `install_font` — Validated TTF/OTF download into `fonts/custom/`
7. `add_styled_text_layer` — `type.create` → `type.setStyle` (auto RTL/ar) → `stroke` & `dropShadow` + Safe Zones
8. `photocraft_list_commands` — Search `1,065` engine commands
9. `photocraft_call` — Execute any engine command or verified control method
10. `run_action` — Load/play `.atn` via base64 `actions.load`
11. `run_recipe` — Run saved recipes from `studio-brain/learned_recipes.json`
12. `save_learned_recipe` — Atomically save recipe and auto-index into hybrid memory
13. `init_design_project` — Scaffold `projects/<slug>/` with `01_Assets_Materials/`, `02_Reference/`, `03_Brand_Logo/`, `04_Exports/`, `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `project_state.yaml`
14. `sync_project_memory` — Sync project docs, `project_state.yaml`, and Graphify
15. `analyze_reference_image` — KMeans `60/30/10` HEX + Tesseract OCR (`ara+eng`)
16. `memory_search_and_learn` — Offline-Safe Hybrid Memory (local-cache `fastembed` + FTS5/TF-IDF + visual signature)
17. `studio_preflight` — Mandatory Step #1 (runtime mode/connectivity/RSS, top memory hits, project context, dynamic registries)
18. `search_free_assets` — Keyless Iconify & Openverse + optional Pexels & Pixabay search
19. `insert_asset_layer` — Safe sanitized download into `assets_library/`, layer insert, optional offline IS-Net cutout
20. `remove_masked_object` — `lama_fp32.onnx` (`onnxruntime`/DirectML) with OpenCV/PIL fast-inpaint fallback
21. `match_reference_memory` — Offline visual signature match returning top past recipes/references
22. `build_carousel_deck` — Multi-slide brand-consistent carousel manifest with safe zones and Grid Anchors

---

## 4. Verified Engine Facts (`0.24.6`)

- **`CRAFT_FONT_STORE`:** Scans `fonts/` and `fonts/custom/` recursively.
- **`PHOTOCRAFT_MODE=auto`:** Probes `127.0.0.1:7878` (250 ms timeout); falls back to one-shot `photocraft-cli` (`serve --no-gpu --automation-read-root ... --automation-write-root ...`).
- **Control port (`photocraft-control-v1`):** `127.0.0.1:7878`, 64-hex token file auth (`PhotoCraftData/control.token`), `1,065` commands.
- **DirectML Guard:** `requirements-studio.txt` gates CPU `onnxruntime>=1.18.0; sys_platform != "win32"` so Windows Portable keeps `onnxruntime-directml 1.24.4`.
- **Peak RSS:** Combined Studio v2 backend (`85.7 MB`) + Python MCP (`16.5 MB`) ≈ `102 MB`, well under the `1.2 GB` envelope. Zero `torch`/`tensorflow`/`jax`.

---

## 5. Audit and next steps

Phase 3 independent Cloud audit on `002-research-scout-qa-atn` completed against `daac146` plus audit fixes. Panel typecheck/build, 39 TypeScript tests and 61 Python tests passed. All 16 action hashes matched (838,476 bytes). See [audit evidence](specs/002-research-scout-qa-atn/checklists/requirements.md).

Phase 4 Windows E2E is next after green CI. On the isolated E: installation, verify shaped RTL and effects (CHK010), live checkpoint save, durable replacement and restore (CHK011), auto transport, fonts, DirectML and helper rollback (CHK018), and combined installed process RSS below 1,200,000,000 bytes (CHK019). Keep both main branches unchanged pending evidence and separate merge approval.

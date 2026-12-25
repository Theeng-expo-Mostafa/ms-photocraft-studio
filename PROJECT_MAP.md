# PROJECT_MAP — PhotoCraft-Mobde3

> **Root:** `E:\Programs\PhotoCraft-Mobde3`  
> **Last Updated:** `2026-12-25`  
> **Rule:** Update this file and [PROJECT_MEMORY.md](PROJECT_MEMORY.md) after **every** completed step, edit, test, or architectural decision. Keep all installs, caches, fonts, and data strictly on `E:` (zero writes to `C:`).

---

## 1. Project Identity

- **App:** Portable Windows build of **PhotoCraft `0.24.6`** (`storytold/photocraft`, `MIT OR Apache-2.0`) + **«مبدع» (Mobde3)** AI panel from **Arabian AI School**.
- **Strategy:** Use **Live Control Port (`127.0.0.1:7878`)** via custom `photocraft-mcp` server (no 206 MB `windows-x64-portable.zip` download).
- **Language Policy:** Internal code, MCP tool names/descriptions, `studio-brain/`, `skills/photocraft-studio/` = **English only** (`SKILL.md` `< 15 KB`). User interaction = Arabic / Egyptian Arabic. Canvas text = Arabic RTL supported.
- **Disk snapshot (initial):** `C:` `45.46 GB` free | `E:` `22.35 GB` free | Base folder `649.16 MB`.

---

## 2. Directory Map

| Path | Role |
|---|---|
| `PhotoCraft-Mobde3.exe` | Main GUI binary (`0.24.6`, compiled Mobde3 panel + `photocraft-control-v1` server) |
| `portable.txt` | Empty marker activating Portable Mode → redirects settings/logs to `PhotoCraftData/` |
| `launch-photocraft-mcp.bat` | Auto-detects `MS-PhotoCraft.exe` else `PhotoCraft-Mobde3.exe` (`--ms`, `--mobde3`, `--vanilla`, `--no-panel`, `--panel`), generates `control.token` once (owner ACL), sets `CRAFT_FONT_STORE` + `E:` roots, and delegates launch to hidden `scripts/studio-watcher.ps1` |
| `scripts/studio-watcher.ps1` | Hidden PID watcher launching PhotoCraft + `studio-panel` on `:8080` (with duplicate-port guard), calling `Wait-Process`, and terminating **only** its spawned `node.exe` PID and descendant `python.exe` (`mcp/server.py`) upon exit |
| `AGENT_HANDOFF.md` | Concise handoff summary (latest commit, 17 MCP tools, 11 recipes, fork topology, mandatory laws, Next Exact Step) |
| `launch-studio-silent.vbs` | Windowless `wscript.exe` wrapper invoking `launch-photocraft-mcp.bat` with zero black CMD window (targeted by Desktop shortcut `MS PhotoCraft Studio.lnk`) |
| `PhotoCraftData/` | Portable state (`config.toml`, `window.json`, `control.token` [ACL restricted, secret], optional `.env.local` [ACL restricted, secret], `logs/`, `Presets/`) |
| `custom/` | `mobde3_custom_helper.py` (multi-provider router: `higgsfield`/`n8n`/`gemini`/`comfyui`, `pexels`/`unsplash`/`local_assets`, ONNX auto-fallback) + `mobde3_providers.json` (zero secrets) |
| `assets_library/` | Local offline stock photos/icons library searched by `custom/mobde3_custom_helper.py` |
| `projects/` | Per-project isolated design workspaces (`assets/`, `exports/`, `working/`, `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `.graphifyignore`, `project_state.yaml`, `graphify-out/`) |
| `fonts/` | Local `CRAFT_FONT_STORE` (scans recursively!): `fonts/` has `IBMPlexSansArabic-Regular/Bold.ttf`; `fonts/custom/` has `Tajawal-Regular/Bold.ttf`, `Amiri-Regular/Bold.ttf`, `Lalezar-Regular.ttf` |
| `STUDIO_CONSTITUTION.md` | Mandatory project constitution (Dual-Repo, `studio_preflight`, language/skill cap, isolation/`< 1.2 GB` RSS, Anti-Copy `60/30/10`) |
| `mcp/server.py` | Pure stdlib + Pillow/requests + lightweight local AI MCP stdio JSON-RPC 2.0 server (`photocraft-mcp v1.2.0`, **17 tools**, **29** live-verified `PROTOCOL_METHODS`, `PHOTOCRAFT_MODE=live\|headless`) |
| `studio-panel/` | Arabic RTL interactive studio panel (React/Vite + Express 5/TS + `@modelcontextprotocol/sdk` + Vercel AI SDK `ai` + `@opencode-ai/sdk`), presets, auto-preflight injection, chat export/import/history, serving `.local-web/` on same-origin `/photocraft/` |
| `studio-brain/vector-memory/` | Local multilingual SQLite semantic memory (`memory.sqlite` + gitignored `fastembed` ONNX cache: `paraphrase-multilingual-MiniLM-L12-v2`, 384-dim, zero `torch`/`tf`/`jax`) |
| `.github/workflows/build-rust-release.yml` | Manual `workflow_dispatch` GitHub Actions workflow building Windows `.exe` and Linux binaries on 16 GB RAM runners |
| `scripts/serve-web.py` & `scripts/setup-remote-linux.sh` | Cross-platform remote Linux bootstrap and standalone WASM server (`COOP/COEP/CORP`, `/app/snippets/` fallback, dynamic `/fonts/manifest.txt`) |
| `studio-brain/brand_profiles.json` | **16** profiles (2 base + 14 `60/30/10` palettes incl. L1–L6 luxury with `Amiri`, English-only) |
| `studio-brain/learned_recipes.json` | **11** reusable recipes (`social_arabic_card`, `yt_thumbnail_headline`, `brand_carousel_slide_3_4`, `product_ad_2layer`, `subject_cutout_offline`, `text_behind_subject_template`, `cinematic_color_grade`, `portrait_retouch_base`, `watermark_stamp`, `social_resize_export`, `separate_subject_and_clean_bg`) |
| `studio-brain/lessons_log.md` | Verified engine quirks & workarounds (English-only) |
| `studio-brain/actions/` | 4 MIT/BSD Photoshop v16 `.atn` files (`29,036 B` total) + `README.md` (`Frequency-Separation.atn`, `Quick-Object-Extraction.atn`, `Bjango-Adjustment-Actions.atn`, `Bjango-Scale-Actions.atn`) |
| `studio-brain/luts/` | Empty organized folder for future `.cube` LUTs |
| `skills/photocraft-studio/` | Local scoped skill (11 Skill-Contract artifacts + `references/reference-to-layers.md` + `references/photoshop-workflows.md`; `SKILL.md` = `5,465 B` `< 8 KB`, English-only) |
| `mobde3/mobde3_photo_helper.py` | Original open Python backend helper (965 lines, 8 `op`s; leave unmodified, override via `PHOTOCRAFT_MOBDE3_HELPER`) |
| `mobde3/models/isnet-general-use/isnet-general-use.onnx` | Local offline background-removal model (`170.4 MB`, Apache-2.0) |
| `mobde3/runtime/` | Portable Python `3.11.9` (64-bit) with `pip 26.3`, `Pillow 13.0.0`, `requests 2.34.2`, `numpy`, `onnxruntime-directml`, etc. |
| `.graphifyignore` & `graphify-out/` | Scoped code-only Graphify index (`mobde3_photo_helper.py`, `mcp/server.py`, `check_connection.py`) |
| `PROJECT_MAP.md` & `PROJECT_MEMORY.md` | Living root project map & chronological session memory |

---

## 3. MCP Server (`photocraft-mcp`) — Registered (`v1.2.0`)

- **Config pointer:** `~/.gemini/config/mcp_config.json` (Windows) and `studio-panel/mcp.servers.json` (Panel, extensible).
- **17 Tools:**
  1. `get_state` — Session, document dimensions, ordered layers, `CRAFT_FONT_STORE` summary
  2. `get_preview` — Canvas PNG export (`mobde3.export` M3RG → Pillow PNG) or `mode="ui"` (`ui.screenshot`)
  3. `open_file` — Open image or `.psd`/`.psb`/`.pcraft` via `app.open`
  4. `save_document` — Save editable layered `.psd`/`.psb`/`.pcraft` via `app.save`
  5. `search_fonts` — Local (`fonts/`, `fonts/custom/`, `type.fonts`) + Arabic-priority Google Fonts catalog
  6. `install_font` — Downloads validated TTF/OTF weights (named or numeric `"100"`..`"900"`) into `fonts/custom/`
  7. `add_styled_text_layer` — `type.create` → `type.setStyle` (auto RTL/ar) → optional `stroke` & `dropShadow` + Safe Zones (`ig_3_4`, `ig_4_5`, `reel_9_16`, `yt_16_9`)
  8. `photocraft_list_commands` — Search all `1,065` live engine commands
  9. `photocraft_call` — Call any engine command or verified `photocraft-control-v1` protocol method
  10. `run_action` — Load `.atn` files from `studio-brain/actions/` via base64 `actions.load` and play via `actions.play`
  11. `run_recipe` — Run saved recipes from `studio-brain/learned_recipes.json`
  12. `save_learned_recipe` — Atomically save/update learned recipes (auto-indexed into vector memory)
  13. `init_design_project` — Create `projects/<slug>/` with `assets/`, `exports/`, `working/`, `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `.graphifyignore`, and `project_state.yaml`
  14. `sync_project_memory` — Sync `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `project_state.yaml`, and refresh `projects/<slug>/graphify-out/` locally (zero LLM cost)
  15. `analyze_reference_image` — KMeans (`150x150` thumbnail) `60/30/10` HEX extraction + nearest brand profile + Tesseract OCR (`ara+eng`) with bounding-box coordinates
  16. `memory_search_and_learn` — Multilingual semantic memory (`studio-brain/vector-memory/memory.sqlite`) with singleton `fastembed` ONNX embeddings + `numpy` cosine similarity (no `torch`/`tf`/`jax`)
  17. `studio_preflight` — Mandatory Step #1: runtime OS/mode/connectivity/RSS limits, top-5 semantic memory hits + `lessons_log.md` summary, project `DESIGN.md`/`PROJECT_MEMORY.md`, and live dynamic registries of tools, recipes, `.atn` actions, and brand profiles

---

## 4. Verified Engine Facts (`0.24.6`)

- **`CRAFT_FONT_STORE`:** Scans `fonts/` **and** `fonts/custom/` recursively (`195` total families live on Windows). Dynamic `/fonts/manifest.txt` exposes local Arabic fonts to `photocraft-web` as well.
- **`photocraft-cli` headless protocol:** Uses `serve --no-gpu --automation-read-root <ROOT> --automation-write-root <ROOT>` (JSON-lines on stdio without control token). `ControlClient._call_headless()` updated accordingly.
- **`photocraft-web-0.24.6.zip` quirk:** `app/photocraft-web.js` imports `./snippets/eframe-d31a8450ea12dfc1/inline0.js` relative to `/app/`, while `snippets/` sits at web root. Both `scripts/serve-web.py` and `studio-panel/server/index.ts` map `/app/snippets/` -> `<web_root>/snippets/` cleanly.
- **Control port (`photocraft-control-v1`):** `127.0.0.1:7878`, 64-hex token file auth (`PhotoCraftData/control.token`), `1,065` commands via `engine.commands`, execution via `engine.execute`.
- **Desktop shortcut (single allowed file on `C:`):** `C:\Users\windows10\Desktop\MS PhotoCraft Studio.lnk` → `wscript.exe "E:\Programs\PhotoCraft-Mobde3\launch-studio-silent.vbs"` (icon: `PhotoCraft-Mobde3.exe,0`).
- **Auto-Sync & Push Law:** Pull `origin/main` before every session; after any local edit/record, run secret audit → `git commit` → `git push origin main` immediately (see `STUDIO_CONSTITUTION.md` §6).
- **DirectML Guard:** `requirements-studio.txt` gates CPU `onnxruntime>=1.18.0; sys_platform != "win32"` so Windows Portable keeps `onnxruntime-directml 1.24.4`.
- **Zero writes to `C:`:** `%APPDATA%\PhotoCraft`, `%LOCALAPPDATA%\PhotoCraft`, `%USERPROFILE%\.photocraft` all `False`.

---

## 5. Pending / Next Optional Steps

- **Ready to build on GitHub Actions:** Trigger `.github/workflows/build-ms-photocraft.yml` (`workflow_dispatch`) on `Theeng-expo-Mostafa/photocraft` branch `feat/ms-studio-panel` (commits `a4cd849e1`, `835d90c02`) to download `MS-PhotoCraft.exe` and place it in `E:\Programs\PhotoCraft-Mobde3\`; the Desktop icon auto-detects and launches it with the native right-hand Arabic `MS Studio Panel` + `--control 7878` + port `8080`.
- Optional: upgrade `MOBDE3_BG_MODEL` to `RMBG-2.0` or `BiRefNet` ONNX for higher hair/edge cutout fidelity.
- Optional: configure free/local API keys or start `opencode.exe` server (`http://127.0.0.1:4096`) for external LLM chat inside `studio-panel/` and the native panel.

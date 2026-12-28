# ms-photocraft-studio

Cross-platform **MCP Server, Interactive Arabic RTL Studio Panel, Multi-Provider AI Helper, Design Brain, and Scoped Skill** for **PhotoCraft (`0.24.6`)** — governed by [`STUDIO_CONSTITUTION.md`](STUDIO_CONSTITUTION.md), supporting `studio_preflight`, Arabic RTL typography, `60/30/10` brand palettes, `11` reusable layered recipes, Photoshop `.atn` actions, lightweight local ONNX semantic memory, Tesseract `ara+eng` OCR reference analysis, **Windows Portable**, **2 GB RAM Linux Remotes**, and **Docker**.

> **ملخص عربي سريع:** مستودع **`ms-photocraft-studio`** هو طبقة الأتمتة والتصميم الكاملة فوق PhotoCraft `0.24.6`: محكوم بدستور `STUDIO_CONSTITUTION.md`، ويضم **17 أداة MCP** (مع أداة `studio_preflight` الإلزامية + تحليل صور Reference واستخراج `60/30/10` + OCR عربي/إنجليزي + ذاكرة دلالية ONNX خفيفة بدون `torch`)، ولوحة تحكم عربية **`studio-panel/`** مدمجة مع محرر `photocraft-web` من نفس الـ Origin (`COOP/COEP`) مع قوالب تبديل سريعة بين **Local MCP** و**Vercel AI SDK** (Gemini / OpenRouter / Groq / GitHub Models / Ollama / LM Studio) و**OpenCode SDK** وتصدير/استيراد الشات، و**16 باليتة `60/30/10`**، و**11 وصفة تصميم**، و**4 ملفات `.atn` مفتوحة المصدر**، وملف **GitHub Actions** لبناء نسخ Rust لـ Windows وLinux على السحابة.

---

## What's Inside

| Path | Description |
|---|---|
| `STUDIO_CONSTITUTION.md` | Mandatory project constitution (Dual-Repo rule, `studio_preflight`, language/skill-size cap, isolation/`< 1.2 GB` RSS, Anti-Copy `60/30/10`) |
| `mcp/server.py` | Pure stdlib + Pillow/requests + lightweight local AI MCP stdio server (**17 tools**, `v1.2.0`, **29** verified GUI TCP protocol methods, `PHOTOCRAFT_MODE=live\|headless`, zero `torch`/`tf`/`jax`) |
| `studio-panel/` | Interactive Arabic RTL Studio Panel (React/Vite + Express 5/TS + `@modelcontextprotocol/sdk` + Vercel AI SDK `ai` + `@opencode-ai/sdk`), auto-injecting constitution + `SKILL.md` + `studio_preflight`, ready presets, chat export/import/history, serving `.local-web/` same-origin at `/photocraft/` |
| `custom/mobde3_custom_helper.py` | Multi-provider AI helper preserving exact stdin/stdout ASCII JSON-lines protocol (`higgsfield`, `n8n`, `gemini`, `comfyui`; `pexels`, `unsplash`, `local_assets`; ONNX model selector + fallback) |
| `custom/mobde3_providers.json` | Secret-free provider routing config (secrets read only from OS env or ACL-locked `PhotoCraftData/.env.local`) |
| `studio-brain/brand_profiles.json` | **16** `60/30/10` color palettes (2 base + 8 commercial/creative + 6 luxury using `Amiri`) |
| `studio-brain/learned_recipes.json` | **11** reusable cross-platform workflows (`PHOTOCRAFT_ROOT`-relative paths, incl. `separate_subject_and_clean_bg`) |
| `studio-brain/vector-memory/` | Local multilingual SQLite vector store (`memory.sqlite` + cached ONNX model, gitignored) |
| `studio-brain/actions/` | **4** MIT/BSD Photoshop v16 `.atn` files (`29 KB` total) + `README.md` |
| `studio-brain/lessons_log.md` | Verified engine quirks & workarounds for PhotoCraft `0.24.6` |
| `skills/photocraft-studio/` | Scoped agent skill (`SKILL.md` `< 8 KB`, `references/commands-reference.md`, `references/photoshop-workflows.md`, `references/reference-to-layers.md`) |
| `fonts/` | Bundled open-source Arabic fonts loaded via `CRAFT_FONT_STORE` and `/fonts/manifest.txt` (`IBM Plex Sans Arabic`, `Tajawal`, `Amiri`, `Lalezar`) |
| `launch-photocraft-mcp.bat` | Windows portable launcher (`control.token` ACL, `.env.local` ACL, `CRAFT_FONT_STORE`, custom helper + `--vanilla` rollback + `--panel` option) |
| `.github/workflows/build-rust-release.yml` | Manual `workflow_dispatch` CI workflow building Windows `.exe` and Linux release binaries on 16 GB RAM GitHub runners |
| `Dockerfile` & `docker-compose.yml` | Lightweight container (`mem_limit: 1536m`, no Rust compile, prebuilt v0.24.6 Linux + Web WASM + `studio-panel/`) |
| `scripts/setup-remote-linux.sh` | Idempotent Linux remote bootstrap (2 GB RAM safe, never modifies `/opt`) |
| `scripts/serve-web.py` | Standalone static HTTP server for `photocraft-web` (`application/wasm`, COOP/COEP/CORP, `/app/snippets/` quirk fix, dynamic `/fonts/manifest.txt`) |

> **Excluded locally via `.gitignore`:** `PhotoCraft-Mobde3.exe`, `vcruntime140*.dll`, `mobde3/`, `PhotoCraftData/`, `*.token`, `.env*`, `*higgsfield*.json`, `assets_library/*`, `projects/*`, `.local-bin/`, `.local-web/`, `studio-brain/vector-memory/models/`, `studio-brain/vector-memory/*.sqlite*`, `studio-panel/dist/`.

---

## 17 MCP Tools (`photocraft-mcp v1.2.0`)

1. `get_state` — Mode (`live`/`headless`), root path, session, document dimensions, layer stack, `CRAFT_FONT_STORE` summary
2. `get_preview` — Composite PNG export (scoped `app.save` in live mode; `doc.render` in headless mode) or `mode="ui"` (`ui.screenshot`)
3. `open_file` — Open image or `.psd`/`.psb`/`.pcraft` inside `PHOTOCRAFT_ROOT` via `app.open`
4. `save_document` — Save editable layered `.psd`/`.psb`/`.pcraft` via `app.save`
5. `search_fonts` — Local `CRAFT_FONT_STORE` + Arabic-priority Google Fonts catalog
6. `install_font` — Download validated TTF/OTF weights (named or numeric `"100"`–`"900"`) into `fonts/custom/`
7. `add_styled_text_layer` — `type.create` -> `type.setStyle` (auto Arabic RTL) -> optional `stroke` & `dropShadow` + safe zones (`ig_3_4`, `ig_4_5`, `reel_9_16`, `yt_16_9`)
8. `photocraft_list_commands` — Search all 1,065 PhotoCraft engine commands
9. `photocraft_call` — Execute any engine command or verified `photocraft-control-v1` protocol method
10. `run_action` — Load `.atn` files via base64 `actions.load` and play via `actions.play` (resolves index on `0.24.6`)
11. `run_recipe` — Execute any saved recipe from `studio-brain/learned_recipes.json`
12. `save_learned_recipe` — Atomically save/update a reusable recipe and auto-index into local vector memory
13. `init_design_project` — Create `projects/<slug>/` with `assets/`, `exports/`, `working/`, `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `.graphifyignore`, and `project_state.yaml`
14. `sync_project_memory` — Update `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `project_state.yaml`, and refresh `projects/<slug>/graphify-out/` (safe skip if Graphify CLI is absent)
15. `analyze_reference_image` — Extract a `60/30/10` HEX palette (`scikit-learn` KMeans on `150x150` thumbnail), match nearest brand profile, and run Tesseract OCR (`ara+eng`) with bounding-box coordinates
16. `memory_search_and_learn` — Local multilingual semantic memory (`studio-brain/vector-memory/memory.sqlite`) powered by a singleton `fastembed` ONNX model (`paraphrase-multilingual-MiniLM-L12-v2`, Arabic+English, no `torch`) and `numpy` cosine similarity
17. `studio_preflight` — **Mandatory Step #1:** returns runtime OS/mode/connectivity/resource limits, top-5 semantic memory hits + `lessons_log.md` summary, project `DESIGN.md`/`PROJECT_MEMORY.md`, and live dynamic registries of MCP tools, recipes, `.atn` actions, and brand profiles

---

## Multi-Provider AI Helper (`custom/mobde3_custom_helper.py`)

No secrets live in `custom/mobde3_providers.json`. Supply keys via OS environment variables or `PhotoCraftData/.env.local`:

- **`hf.generate` / `hf.edit`:** `higgsfield` (default OAuth 2.1 PKCE), `n8n` (`MOBDE3_N8N_WEBHOOK_URL`), `gemini` (`GEMINI_API_KEY` / `GOOGLE_API_KEY`), `comfyui` (`MOBDE3_COMFYUI_URL`, default `http://127.0.0.1:8188`).
- **`images.search` / `images.download`:** `local_assets` (`assets_library/`, strict path confinement), `openverse`, `iconify`, `pexels` (`PEXELS_API_KEY`), `unsplash` (`UNSPLASH_ACCESS_KEY`).
- **`background.remove` / `subject.mask`:** Configurable ONNX model via `MOBDE3_BG_MODEL` (supports upgrading to `RMBG-2.0` / `BiRefNet` ONNX) with automatic fallback to `isnet-general-use/isnet-general-use.onnx`.
- **Instant rollback on Windows:** `launch-photocraft-mcp.bat --vanilla` clears `PHOTOCRAFT_MOBDE3_HELPER` so PhotoCraft uses its original unmodified helper.

---

## 16 Brand Profiles (`60/30/10`) & 11 Recipes

- **16 Profiles** in `studio-brain/brand_profiles.json` (2 base + 8 commercial/creative + 6 luxury palettes using `Amiri`).
- **11 Recipes** in `studio-brain/learned_recipes.json`: `social_arabic_card`, `yt_thumbnail_headline`, `brand_carousel_slide_3_4`, `product_ad_2layer`, `subject_cutout_offline`, `text_behind_subject_template`, `cinematic_color_grade`, `portrait_retouch_base`, `watermark_stamp`, `social_resize_export`, `separate_subject_and_clean_bg`.
- **4 `.atn` Action Sets** in `studio-brain/actions/`: `Frequency-Separation.atn` (MIT — load with `set_name="FS"`), `Quick-Object-Extraction.atn` (MIT), `Bjango-Adjustment-Actions.atn` (BSD), `Bjango-Scale-Actions.atn` (BSD).

---

## Setup & Usage

### Windows Portable (Live Control Port `127.0.0.1:7878`)
1. Place `PhotoCraft-Mobde3.exe`, `mobde3/`, and `portable.txt` in your portable folder.
2. Start PhotoCraft with `launch-photocraft-mcp.bat` (add `--panel` to also start `studio-panel` on `http://localhost:8080`, or `--vanilla` to roll back to the original helper).
3. Build `studio-panel/` once after pulling updates:
   ```powershell
   cd studio-panel && npm install && npm run build
   ```
4. Point your MCP client to `mobde3/runtime/python.exe mcp/server.py` (default `PHOTOCRAFT_MODE=live`).
5. Update cleanly anytime without touching local binaries or `PhotoCraftData/`:
   ```powershell
   git pull origin main
   ```

### Linux Remote (2 GB RAM Safe, No `/opt` Changes)
```bash
chmod +x scripts/setup-remote-linux.sh
./scripts/setup-remote-linux.sh
cd studio-panel && npm install && npm run build && cd ..
PHOTOCRAFT_MODE=headless STUDIO_PANEL_PORT=8080 node studio-panel/dist/server/index.js
# Or standalone Web WASM UI only:
python3 scripts/serve-web.py
```

### Docker (`mem_limit: 1536m`)
```bash
docker compose up --build -d
# Open http://localhost:8080 (Arabic RTL Studio Panel + same-origin /photocraft/)
```

---

## Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `PHOTOCRAFT_ROOT` | repo root | Root directory confining all file operations |
| `PHOTOCRAFT_MODE` | `live` | `live` (`127.0.0.1:7878` TCP) or `headless` (CLI binary) |
| `PHOTOCRAFT_CLI` | `.local-bin/bin/photocraft-cli` | Binary path used in `headless` mode |
| `CRAFT_FONT_STORE` | `$PHOTOCRAFT_ROOT/fonts` | Recursive local font folder |
| `PHOTOCRAFT_EMBED_MODEL` | `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` | Multilingual ONNX embedding model for `fastembed` |
| `STUDIO_PANEL_PORT` | `8080` | Listening port for `studio-panel/` |
| `OPENCODE_SERVER_URL` | `http://127.0.0.1:4096` | Optional OpenCode SDK endpoint |
| `GRAPHIFY_CMD` | auto-detect | Path/name of `graphify` CLI (optional; skips safely if missing) |
| `MOBDE3_ASSETS_LIBRARY` | `assets_library` | Local stock asset directory for `images.search` |
| `MOBDE3_AI_PROVIDER` | `higgsfield` | `higgsfield`, `n8n`, `gemini`, or `comfyui` |

---

## Attribution & Licenses

- **This repository (`ms-photocraft-studio`):** [MIT License](LICENSE) — Copyright (c) 2026 Mostafa El-Sayed.
- **PhotoCraft engine & releases (`v0.24.6`):** [storytold/photocraft](https://github.com/storytold/photocraft) (`MIT OR Apache-2.0`).
- **Photoshop Actions (`.atn`):**
  - [sbaril/Photoshop-Scripts](https://github.com/sbaril/Photoshop-Scripts) (`MIT`) — `Frequency-Separation.atn`, `Quick-Object-Extraction.atn`.
  - [bjango/Bjango-Actions](https://github.com/bjango/Bjango-Actions) (`BSD`) — `Bjango-Adjustment-Actions.atn`, `Bjango-Scale-Actions.atn`.
- **Fonts (`fonts/`):** `IBM Plex Sans Arabic`, `Tajawal`, `Amiri`, `Lalezar` (SIL Open Font License via Google Fonts).
- Third-party bundled binaries and Arabian AI School assets inside `mobde3/` are **not** included in this repository.

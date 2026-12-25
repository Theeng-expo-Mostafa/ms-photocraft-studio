# ms-photocraft-studio

Cross-platform **MCP Server, Multi-Provider AI Helper, Design Brain, and Scoped Skill** for **PhotoCraft (`0.24.6`)** — supporting Arabic RTL typography, `60/30/10` brand palettes, reusable layered recipes, Photoshop `.atn` actions, per-project `DESIGN.md` / `PROJECT_MAP.md` / `PROJECT_MEMORY.md` / Graphify memory, **Windows Portable**, **2 GB RAM Linux Remotes**, and **Docker**.

> **ملخص عربي سريع:** مستودع **`ms-photocraft-studio`** هو طبقة الأتمتة والتصميم الكاملة فوق PhotoCraft `0.24.6`: يضم **14 أداة MCP**، وموجّه ذكاء اصطناعي متعدد المزوّدين (`higgsfield` / `n8n` / `gemini` / `comfyui`) مع تراجع فوري `--vanilla`، و**16 باليتة `60/30/10`**، و**10 وصفات تصميم**، و**4 ملفات `.atn` مفتوحة المصدر**، ودعم العربية RTL، وتشغيل كامل على Windows Portable وLinux Remote (2 GB RAM) وDocker — مع عزل تام للملفات الثقيلة والأسرار عن الريبو.

---

## What's Inside

| Path | Description |
|---|---|
| `mcp/server.py` | Pure stdlib + Pillow/requests MCP stdio server (**14 tools**, **29** verified GUI TCP protocol methods, `PHOTOCRAFT_MODE=live\|headless`) |
| `custom/mobde3_custom_helper.py` | Multi-provider AI helper preserving exact stdin/stdout ASCII JSON-lines protocol (`higgsfield`, `n8n`, `gemini`, `comfyui`; `pexels`, `unsplash`, `local_assets`; ONNX model selector + fallback) |
| `custom/mobde3_providers.json` | Secret-free provider routing config (secrets read only from OS env or ACL-locked `PhotoCraftData/.env.local`) |
| `studio-brain/brand_profiles.json` | **16** `60/30/10` color palettes (2 base + 8 commercial/creative + 6 luxury using `Amiri`) |
| `studio-brain/learned_recipes.json` | **10** reusable cross-platform workflows (`PHOTOCRAFT_ROOT`-relative paths) |
| `studio-brain/actions/` | **4** MIT/BSD Photoshop v16 `.atn` files (`29 KB` total) + `README.md` |
| `studio-brain/lessons_log.md` | Verified engine quirks & workarounds for PhotoCraft `0.24.6` |
| `skills/photocraft-studio/` | Scoped agent skill (`SKILL.md` `< 8 KB`, `references/commands-reference.md`, `references/photoshop-workflows.md`, `references/reference-to-layers.md`) |
| `fonts/` | Bundled open-source Arabic fonts loaded via `CRAFT_FONT_STORE` (`IBM Plex Sans Arabic`, `Tajawal`, `Amiri`, `Lalezar`) |
| `launch-photocraft-mcp.bat` | Windows portable launcher (`control.token` ACL, `.env.local` ACL, `CRAFT_FONT_STORE`, custom helper + `--vanilla` rollback) |
| `Dockerfile` & `docker-compose.yml` | Lightweight container (`mem_limit: 1536m`, no Rust compile, prebuilt v0.24.6 Linux + Web WASM) |
| `scripts/setup-remote-linux.sh` | Idempotent Linux remote bootstrap (2 GB RAM safe, never modifies `/opt`) |
| `scripts/serve-web.py` | Static HTTP server for `photocraft-web` with `application/wasm` MIME and COOP/COEP headers |

> **Excluded locally via `.gitignore`:** `PhotoCraft-Mobde3.exe`, `vcruntime140*.dll`, `mobde3/` (third-party logo, original helper, 170 MB ONNX model, bundled Python runtime), `PhotoCraftData/`, `*.token`, `.env*`, `*higgsfield*.json`, `assets_library/*`, `projects/*`, `.local-bin/`, `.local-web/`.

---

## 14 MCP Tools (`photocraft-mcp`)

1. `get_state` — Mode (`live`/`headless`), root path, session, document dimensions, layer stack, `CRAFT_FONT_STORE` summary
2. `get_preview` — Composite PNG export (`mobde3.export` M3RG -> Pillow PNG) or `mode="ui"` (`ui.screenshot`)
3. `open_file` — Open image or `.psd`/`.psb`/`.pcraft` inside `PHOTOCRAFT_ROOT` via `app.open`
4. `save_document` — Save editable layered `.psd`/`.psb`/`.pcraft` via `app.save`
5. `search_fonts` — Local `CRAFT_FONT_STORE` + Arabic-priority Google Fonts catalog
6. `install_font` — Download validated TTF/OTF weights (named or numeric `"100"`–`"900"`) into `fonts/custom/`
7. `add_styled_text_layer` — `type.create` -> `type.setStyle` (auto Arabic RTL) -> optional `stroke` & `dropShadow` + safe zones (`ig_3_4`, `ig_4_5`, `reel_9_16`, `yt_16_9`)
8. `photocraft_list_commands` — Search all 1,065 PhotoCraft engine commands
9. `photocraft_call` — Execute any engine command or verified `photocraft-control-v1` protocol method
10. `run_action` — Load `.atn` files via base64 `actions.load` and play via `actions.play` (resolves index on `0.24.6`)
11. `run_recipe` — Execute any saved recipe from `studio-brain/learned_recipes.json`
12. `save_learned_recipe` — Atomically save/update a reusable recipe
13. `init_design_project` — Create `projects/<slug>/` with `assets/`, `exports/`, `working/`, `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `.graphifyignore`, and `project_state.yaml`
14. `sync_project_memory` — Update `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `project_state.yaml`, and refresh `projects/<slug>/graphify-out/` (safe skip if Graphify CLI is absent)

---

## Multi-Provider AI Helper (`custom/mobde3_custom_helper.py`)

No secrets live in `custom/mobde3_providers.json`. Supply keys via OS environment variables or `PhotoCraftData/.env.local`:

- **`hf.generate` / `hf.edit`:** `higgsfield` (default OAuth 2.1 PKCE), `n8n` (`MOBDE3_N8N_WEBHOOK_URL`), `gemini` (`GEMINI_API_KEY` / `GOOGLE_API_KEY`), `comfyui` (`MOBDE3_COMFYUI_URL`, default `http://127.0.0.1:8188`).
- **`images.search` / `images.download`:** `local_assets` (`assets_library/`, strict path confinement), `openverse`, `iconify`, `pexels` (`PEXELS_API_KEY`), `unsplash` (`UNSPLASH_ACCESS_KEY`).
- **`background.remove` / `subject.mask`:** Configurable ONNX model via `MOBDE3_BG_MODEL` with automatic fallback to `isnet-general-use/isnet-general-use.onnx`.
- **Instant rollback on Windows:** `launch-photocraft-mcp.bat --vanilla` clears `PHOTOCRAFT_MOBDE3_HELPER` so PhotoCraft uses its original unmodified helper.

---

## 16 Brand Profiles (`60/30/10`) & 10 Recipes

- **16 Profiles** in `studio-brain/brand_profiles.json`: `default_dark`, `reels_punch`, `dark_emerald_neon`, `fire_and_mystic`, `cedar_and_silk`, `customs_and_creamy`, `neon_lime_ink`, `cobalt_crimson_minimal`, `muted_olive_clay`, `oceanic_sun`, `luxury_obsidian_gold`, `luxury_champagne_espresso`, `luxury_royal_emerald`, `luxury_sapphire_silver`, `luxury_pearl_graphite`, `luxury_burgundy_rosegold`.
- **10 Recipes** in `studio-brain/learned_recipes.json`: `social_arabic_card`, `yt_thumbnail_headline`, `brand_carousel_slide_3_4`, `product_ad_2layer`, `subject_cutout_offline`, `text_behind_subject_template`, `cinematic_color_grade`, `portrait_retouch_base`, `watermark_stamp`, `social_resize_export`.
- **4 `.atn` Action Sets** in `studio-brain/actions/`: `Frequency-Separation.atn` (MIT — load with `set_name="FS"`), `Quick-Object-Extraction.atn` (MIT), `Bjango-Adjustment-Actions.atn` (BSD), `Bjango-Scale-Actions.atn` (BSD).

---

## Setup & Usage

### Windows Portable (Live Control Port `127.0.0.1:7878`)
1. Place `PhotoCraft-Mobde3.exe`, `mobde3/`, and `portable.txt` in your portable folder.
2. Start PhotoCraft with `launch-photocraft-mcp.bat` (or `launch-photocraft-mcp.bat --vanilla` to roll back to the original helper).
3. Point your MCP client to `mobde3/runtime/python.exe mcp/server.py` (default `PHOTOCRAFT_MODE=live`).
4. Update cleanly anytime without touching local binaries or `PhotoCraftData/`:
   ```powershell
   git pull origin main
   ```

### Linux Remote (2 GB RAM Safe, No `/opt` Changes)
```bash
chmod +x scripts/setup-remote-linux.sh
./scripts/setup-remote-linux.sh
PHOTOCRAFT_MODE=headless python3 mcp/server.py
# Optional Web WASM UI on :8080
python3 scripts/serve-web.py
```

### Docker (`mem_limit: 1536m`)
```bash
docker compose up --build -d
# Open http://localhost:8080 (photocraft-web served with application/wasm)
```

---

## Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `PHOTOCRAFT_ROOT` | repo root | Root directory confining all file operations |
| `PHOTOCRAFT_MODE` | `live` | `live` (`127.0.0.1:7878` TCP) or `headless` (CLI binary) |
| `PHOTOCRAFT_CLI` | `.local-bin/photocraft` | Binary path used in `headless` mode |
| `CRAFT_FONT_STORE` | `$PHOTOCRAFT_ROOT/fonts` | Recursive local font folder |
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

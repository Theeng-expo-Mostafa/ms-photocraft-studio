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
| `launch-photocraft-mcp.bat` | Generates `PhotoCraftData/control.token` once (owner ACL), locks `PhotoCraftData/.env.local` ACL if present, sets `CRAFT_FONT_STORE`, automation roots, `PHOTOCRAFT_MOBDE3_MODELS`, and `PHOTOCRAFT_MOBDE3_HELPER` (`custom/mobde3_custom_helper.py`; pass `--vanilla` for original helper) |
| `PhotoCraftData/` | Portable state (`config.toml`, `window.json`, `control.token` [ACL restricted, secret], optional `.env.local` [ACL restricted, secret], `logs/`, `Presets/`) |
| `custom/` | `mobde3_custom_helper.py` (multi-provider router: `higgsfield`/`n8n`/`gemini`/`comfyui`, `pexels`/`unsplash`/`local_assets`, ONNX auto-fallback) + `mobde3_providers.json` (zero secrets) |
| `assets_library/` | Local offline stock photos/icons library searched by `custom/mobde3_custom_helper.py` |
| `projects/` | Per-project isolated design workspaces (`assets/`, `exports/`, `working/`, `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `.graphifyignore`, `project_state.yaml`, `graphify-out/`) |
| `fonts/` | Local `CRAFT_FONT_STORE` (scans recursively!): `fonts/` has `IBMPlexSansArabic-Regular/Bold.ttf`; `fonts/custom/` has `Tajawal-Regular/Bold.ttf`, `Amiri-Regular/Bold.ttf`, `Lalezar-Regular.ttf` |
| `mcp/server.py` | Pure stdlib + bundled Pillow/requests MCP stdio JSON-RPC 2.0 server (`photocraft-mcp`, **14 tools**, **29** live-verified `PROTOCOL_METHODS`) |
| `studio-brain/brand_profiles.json` | **16** profiles (2 base + 14 `60/30/10` palettes incl. L1–L6 luxury with `Amiri`, English-only) |
| `studio-brain/learned_recipes.json` | **10** reusable recipes (`social_arabic_card`, `yt_thumbnail_headline`, `brand_carousel_slide_3_4`, `product_ad_2layer`, `subject_cutout_offline`, `text_behind_subject_template`, `cinematic_color_grade`, `portrait_retouch_base`, `watermark_stamp`, `social_resize_export`) |
| `studio-brain/lessons_log.md` | Verified engine quirks & workarounds (English-only) |
| `studio-brain/actions/` | 4 MIT/BSD Photoshop v16 `.atn` files (`29,036 B` total) + `README.md` (`Frequency-Separation.atn`, `Quick-Object-Extraction.atn`, `Bjango-Adjustment-Actions.atn`, `Bjango-Scale-Actions.atn`) |
| `studio-brain/luts/` | Empty organized folder for future `.cube` LUTs |
| `skills/photocraft-studio/` | Local scoped skill (11 Skill-Contract artifacts + `references/reference-to-layers.md` + `references/photoshop-workflows.md`; `SKILL.md` = `5,165 B`, English-only) |
| `mobde3/mobde3_photo_helper.py` | Original open Python backend helper (965 lines, 8 `op`s; leave unmodified, override via `PHOTOCRAFT_MOBDE3_HELPER`) |
| `mobde3/models/isnet-general-use/isnet-general-use.onnx` | Local offline background-removal model (`170.4 MB`, Apache-2.0) |
| `mobde3/runtime/` | Portable Python `3.11.9` (64-bit) with `pip 26.3`, `Pillow 13.0.0`, `requests 2.34.2`, `numpy`, `onnxruntime-directml`, etc. |
| `.graphifyignore` & `graphify-out/` | Scoped code-only Graphify index (`mobde3_photo_helper.py`, `mcp/server.py`, `check_connection.py`) |
| `PROJECT_MAP.md` & `PROJECT_MEMORY.md` | Living root project map & chronological session memory |

---

## 3. MCP Server (`photocraft-mcp`) — Registered

- **Config pointer:** `~/.gemini/config/mcp_config.json` (backup stored privately in session scratch; existing servers preserved untouched).
- **Command:** `E:\Programs\PhotoCraft-Mobde3\mobde3\runtime\python.exe` → `E:\Programs\PhotoCraft-Mobde3\mcp\server.py`
- **14 Tools:**
  1. `get_state` — Session, document dimensions, ordered layers, `CRAFT_FONT_STORE` summary
  2. `get_preview` — Canvas PNG export (`mobde3.export` M3RG → Pillow PNG) or `mode="ui"` (`ui.screenshot`)
  3. `open_file` — Open image or `.psd`/`.psb`/`.pcraft` via `app.open` (inside `E:\Programs\PhotoCraft-Mobde3`)
  4. `save_document` — Save editable layered `.psd`/`.psb`/`.pcraft` via `app.save` (round-trip verified)
  5. `search_fonts` — Local (`fonts/`, `fonts/custom/`, `type.fonts`) + Arabic-priority Google Fonts catalog
  6. `install_font` — Downloads validated TTF/OTF weights (named or numeric `"100"`..`"900"`) into `fonts/custom/`
  7. `add_styled_text_layer` — `type.create` → `type.setStyle` (auto RTL/ar) → optional `stroke` & `dropShadow` + Safe Zones (`ig_3_4` `1080x1440`, `ig_4_5` `1080x1350`, `reel_9_16` `1080x1920`, `yt_16_9` with `yt_timestamp_badge` avoid zone)
  8. `photocraft_list_commands` — Search all `1,065` live engine commands
  9. `photocraft_call` — Call any engine command or verified `photocraft-control-v1` protocol method
  10. `run_action` — Load `.atn` files from `studio-brain/actions/` via base64 `actions.load` and play actions via `actions.play` (with automatic index resolution for `0.24.6`)
  11. `run_recipe` — Run saved recipes from `studio-brain/learned_recipes.json`
  12. `save_learned_recipe` — Atomically save/update learned recipes
  13. `init_design_project` — Create `projects/<slug>/` with `assets/`, `exports/`, `working/`, `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `.graphifyignore`, and `project_state.yaml`
  14. `sync_project_memory` — Sync `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `project_state.yaml`, and refresh `projects/<slug>/graphify-out/` locally (zero LLM cost)

---

## 4. Verified Engine Facts (`0.24.6`)

- **`CRAFT_FONT_STORE`:** Scans `fonts\` **and** `fonts\custom\` recursively (`195` total families live: `IBM Plex Sans Arabic`, `Tajawal`, `Amiri`, `Lalezar` all verified in `type.fonts`). `target="custom"` kept as default in `install_font`.
- **Font commands present:** `type.fonts`, `type.replaceAllMissingFonts`, `type.resolveMissingFonts`, `type.font.favorite`, `type.font.library`. **Absent:** `type.fonts.catalog`, `type.fonts.install`.
- **Export & editable save:** `file.export.quickExport`, `file.saveACopy`, and `file.export.colorLookupTables` (even without `path`) are disabled by the automation ambient path guard. **`app.open` / `app.save` (`.psd` / `.pcraft` editable round-trip)**, **`mobde3.export`** (raw `M3RG` composite → Pillow PNG), and **`ui.screenshot`** all work reliably inside `E:\Programs\PhotoCraft-Mobde3`.
- **Protocol methods (`0.24.6`, 29 live-verified):** `auth`, `auth.challenge`, `app.open`, `app.save`, `engine.commands`, `engine.execute`, `ui.inspect`, `ui.menu.invoke`, `ui.menu.list`, `ui.dialog.open`, `ui.dialog.set`, `ui.dialog.confirm`, `ui.dialog.cancel`, `ui.dialog.apply`, `ui.screenshot`, `ui.set`, `ui.resize`, `ui.focus`, `ui.pointer`, `ui.context.choose`, `ui.click`, `ui.move`, `ui.key`, `ui.type`, `ui.window.open`, `ui.window.close`, `ui.notice.post`, `jobs.list`, `jobs.cancel`. (`agents.settings` is absent.) Use `edit.undo` / `edit.redo` via `engine.execute` (not `document.undo`/`redo`).
- **Arabic RTL:** Visually verified connected Arabic letters, ligatures, tanween, mixed BiDi, outside stroke, and drop shadow in `test_rtl.png`, `e2e_preview.png`, and `recipe_preview.png`.
- **Control port (`photocraft-control-v1`):** `127.0.0.1:7878`, 64-hex token file auth (`PhotoCraftData/control.token`), `1,065` commands via `engine.commands`, execution via `engine.execute`.
- **Zero writes to `C:`:** `%APPDATA%\PhotoCraft`, `%LOCALAPPDATA%\PhotoCraft`, `%USERPROFILE%\.photocraft` all `False`.

---

## 5. Pending / Next Optional Steps

- Reload/restart Antigravity MCP connections so the newly registered `photocraft-mcp` appears live in the tool registry.
- Build advanced Photoshop recipes & Reference-to-Layers workflows inside `studio-brain/learned_recipes.json`.
- Optional: test `Lemonada` (variable font) & `Aref Ruqaa` rendering inside PhotoCraft.
- Optional: clone `mobde3/mobde3_photo_helper.py` to extend Mobde3 AI backends via `PHOTOCRAFT_MOBDE3_HELPER`.

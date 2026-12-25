---
name: photocraft-studio
description: Drive the portable PhotoCraft-Mobde3 0.24.6 desktop editor on E:\Programs\PhotoCraft-Mobde3 through the photocraft-mcp server (live control port 127.0.0.1:7878). Supports Arabic RTL typography, CRAFT_FONT_STORE font management, layer styles, safe zones, composite PNG previews, Mobde3 commands, and reusable recipes.
---

# PhotoCraft Studio Skill (Scoped — `E:\Programs\PhotoCraft-Mobde3`)

## Language Rule (Mandatory)
- **User interaction:** Always reply to the owner (Mostafa) in clear Arabic / Egyptian Arabic.
- **Internal execution:** Keep all code, MCP tool names, MCP arguments, JSON files, `studio-brain/`, `recipes/`, `references/`, logs, and skill documents in **English only** for speed and accuracy across all models.
- **Canvas text:** Arabic text inside PhotoCraft is fully supported with RTL shaping (`"direction": "rtl"`, `"language": "ar"`).

## Core Guardrails
- **Strict `E:` isolation:** Never install packages, fonts, caches, or project data on `C:`. Everything lives under `E:\Programs\PhotoCraft-Mobde3\`.
- **Portable Mode:** Keep `portable.txt` beside `PhotoCraft-Mobde3.exe` so settings and logs stay in `PhotoCraftData\`.
- **Token hygiene:** Never print, log, commit, or embed `PhotoCraftData\control.token` or `mobde3-higgsfield.json`.
- **Single live connection:** Ensure PhotoCraft is launched via `launch-photocraft-mcp.bat` (listens on `127.0.0.1:7878` with `CRAFT_FONT_STORE`, `PHOTOCRAFT_AUTOMATION_READ_ROOT`, and `PHOTOCRAFT_AUTOMATION_WRITE_ROOT`).
- **Rollback safety:** Prefer `photocraft_call("edit.undo")` to revert bad edits; never overwrite `mobde3\mobde3_photo_helper.py` in place (use `PHOTOCRAFT_MOBDE3_HELPER`).

## Available MCP Tools (`photocraft-mcp`)
1. `get_state()` — Session, document dimensions, ordered layer stack, and `CRAFT_FONT_STORE` font summary.
2. `get_preview(output_path, mode="canvas", include_base64=false)` — Fast PNG composite export (`mobde3.export` M3RG -> Pillow PNG) or full UI capture (`mode="ui"`). Default output: `PhotoCraftData\preview.png`.
3. `open_file(path)` — Open image (PNG/JPG/WebP/TIFF/BMP) or editable project (`.psd`/`.psb`/`.pcraft`) inside `E:\Programs\PhotoCraft-Mobde3` via `app.open`.
4. `save_document(path)` — Save active document as editable `.psd`/`.psb`/`.pcraft` via `app.save`. Use `get_preview` for PNG.
5. `search_fonts(query, source="all")` — Local fonts (`fonts/`, `fonts/custom/`, `type.fonts`) + Arabic-priority Google Fonts catalog.
6. `install_font(font_name, weights=["Regular","Bold"], target="custom")` — Downloads validated TTF/OTF files (supports named and numeric weights `"100"`..`"900"`) into `fonts/custom/`. Restart PhotoCraft if a new font is not yet loaded.
7. `add_styled_text_layer(text, font, size, color, weight, align, direction, language, safe_zone, x, y, box, layer_name, leading, tracking, stroke, drop_shadow)` — Sequential `type.create` -> `type.setStyle` (auto RTL for Arabic) -> optional `stroke` & `dropShadow`. Safe zones: `ig_3_4` (`1080x1440`), `ig_4_5` (`1080x1350`), `reel_9_16` (`1080x1920`), `yt_16_9` (avoids bottom-right timestamp corner).
8. `photocraft_list_commands(filter, limit=80, refresh=false)` — Search all 1,065 live engine commands.
9. `photocraft_call(method, params={})` — Call any engine command or verified `photocraft-control-v1` protocol method.
10. `run_action(atn_file="", action_name="", set_name="", replace=false, list_only=false)` — Load a `.atn` file from `studio-brain/actions/` via base64 `actions.load`, list actions, and optionally play via `actions.play` (resolves index on `0.24.6`).
11. `run_recipe(recipe_name, params={})` — Run a multi-step recipe from `studio-brain/learned_recipes.json`.
12. `save_learned_recipe(name, steps, notes="", description="", defaults={})` — Atomically save a verified workflow into `studio-brain/learned_recipes.json`.
13. `init_design_project(slug, title, platform="ig_3_4", brand_profile="dark_emerald_neon", design_md_content="")` — Create `projects/<slug>/` with `assets/`, `exports/`, `working/`, `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `.graphifyignore`, and `project_state.yaml`.
14. `sync_project_memory(slug, summary, design_md_update="", layers_snapshot=[], run_graphify=true)` — Sync `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `project_state.yaml`, and refresh `projects/<slug>/graphify-out/` locally (zero LLM cost).

## Standard Workflow
1. Call `get_state()`. If PhotoCraft is unreachable, instruct the user to run `E:\Programs\PhotoCraft-Mobde3\launch-photocraft-mcp.bat`.
2. Verify fonts with `search_fonts(query, "all")`. Default Arabic font: `IBM Plex Sans Arabic` (Regular 400 / Bold 700 already installed in `fonts/`).
3. Create or edit document via `photocraft_call("file.new", ...)` or existing layers.
4. Add styled text via `add_styled_text_layer(...)` (set `safe_zone` for social posts; insert an explicit newline before mixed English brand names to avoid mid-phrase wrapping).
5. Export visual verification via `get_preview()` and inspect the PNG before claiming completion.
6. Save newly validated multi-step workflows with `save_learned_recipe(...)` and record verified discoveries in `studio-brain/lessons_log.md`.

## Known Engine Quirks (`0.24.6`)
- `file.export.quickExport` and `file.saveACopy` are disabled in automation mode (ambient filesystem path guard). Always use `get_preview` (`mobde3.export` + Pillow) for canvas PNG output.
- `stroke` and `dropShadow` are separate `layer.layerStyle.*` commands, not keys inside `type.setStyle`.
- `type.fonts.catalog` and `type.fonts.install` are absent in `0.24.6`.
- Detailed schemas: `references/commands-reference.md`.
- Reference-to-Layers & 60/30/10 Anti-Copy playbook: `references/reference-to-layers.md`.
- Reusable recipes & non-destructive workflows: `references/photoshop-workflows.md`.
- Use `photocraft_call("edit.undo")` (not `document.undo`) to revert steps.

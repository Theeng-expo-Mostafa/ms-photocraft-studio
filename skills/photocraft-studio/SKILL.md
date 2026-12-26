---
name: photocraft-studio
description: Drive PhotoCraft 0.24.6 (Windows live TCP 127.0.0.1:7878 or Linux headless CLI) through photocraft-mcp (17 tools). Supports studio_preflight, Arabic RTL typography, CRAFT_FONT_STORE, layer styles, safe zones, OCR reference forensics, ONNX semantic memory, .atn actions, and 11 layered recipes.
---

# PhotoCraft Studio Skill (Scoped — `ms-photocraft-studio`)

> **Constitution:** Always follow [`../../STUDIO_CONSTITUTION.md`](../../STUDIO_CONSTITUTION.md) (Dual-Repo rule, isolation, `< 1.2 GB` Peak RSS, Anti-Copy 60/30/10).

## Language & Size Rule
- **Owner replies:** Clear Arabic / Egyptian Arabic.
- **Internal files/code/MCP/logs:** **English only** (`SKILL.md` strictly `< 8 KB`).
- **Canvas text:** Arabic RTL supported (`direction: "rtl"`, `language: "ar"`).

## Guardrails
- **Windows (`E:\Programs\PhotoCraft-Mobde3\`):** Zero writes to `C:`; keep `portable.txt`; never overwrite `mobde3/mobde3_photo_helper.py` (use `PHOTOCRAFT_MOBDE3_HELPER`, rollback via `--vanilla`).
- **Linux/Docker (2 GB RAM safe):** Keep Peak RSS `< 1.2 GB`; singleton ONNX only; never import `torch`/`tensorflow`/`jax`; never run `cargo build --release -p photocraft` locally (use `.github/workflows/build-rust-release.yml`).
- **Secrets:** Never print or commit `control.token`, `.env.local`, or `*higgsfield*.json`.

## 17 MCP Tools (`photocraft-mcp v1.2.0`)
1. `studio_preflight(task, project_slug="", include_commands_filter="")` — **Mandatory Step #1.** Returns OS/mode/connectivity/RSS limits, top-5 semantic memory hits + `lessons_log.md` summary, `DESIGN.md`/`PROJECT_MEMORY.md`, and live tool/recipe/`.atn`/brand lists.
2. `get_state()` — Session, canvas size, layer tree, `CRAFT_FONT_STORE` summary.
3. `get_preview(output_path, mode="canvas", include_base64=false)` — Composite PNG (`mobde3.export` M3RG -> Pillow) or `mode="ui"`.
4. `open_file(path)` / 5. `save_document(path)` — Open images or `.psd`/`.psb`/`.pcraft` and save editable layered docs.
6. `search_fonts(query, source="all")` — Local `CRAFT_FONT_STORE` + Arabic-priority Google Fonts.
7. `install_font(font_name, weights=["Regular","Bold"], target="custom")` — Validated TTF/OTF download into `fonts/custom/`.
8. `add_styled_text_layer(...)` — `type.create` -> `type.setStyle` (auto RTL) -> `stroke` & `dropShadow` + safe zones (`ig_3_4`, `ig_4_5`, `reel_9_16`, `yt_16_9`).
9. `photocraft_list_commands(filter, limit=80, refresh=false)` — Search 1,065 engine commands.
10. `photocraft_call(method, params={})` — Execute any engine command or verified control protocol method.
11. `run_action(atn_file="", action_name="", set_name="", replace=false, list_only=false)` — Load/play `.atn` via base64 `actions.load`.
12. `run_recipe(recipe_name, params={})` — Run any of 11 recipes in `studio-brain/learned_recipes.json`.
13. `save_learned_recipe(name, steps, notes="", description="", defaults={})` — Atomically save recipe and auto-index into `memory.sqlite`.
14. `init_design_project(slug, title, platform="ig_3_4", brand_profile="dark_emerald_neon", design_md_content="")` — Scaffold `projects/<slug>/`.
15. `sync_project_memory(slug, summary, design_md_update="", layers_snapshot=[], run_graphify=true)` — Sync docs, `project_state.yaml`, and Graphify.
16. `analyze_reference_image(image_path, n_colors=5, run_ocr=true, ocr_langs="ara+eng")` — KMeans (`150x150`) `60/30/10` HEX + Tesseract `ara+eng` OCR coords.
17. `memory_search_and_learn(action, query_or_entry, top_k=5, ...)` — Multilingual singleton `fastembed` ONNX (`paraphrase-multilingual-MiniLM-L12-v2`, 384-dim) + SQLite + `numpy` cosine similarity.

## Standard Workflow
1. **Call `studio_preflight(task, project_slug)` FIRST** (mandatory per `STUDIO_CONSTITUTION.md`).
2. Check `get_state()`. If live mode is unreachable, run `launch-photocraft-mcp.bat` (add `--panel` for `studio-panel/`).
3. For references, run `analyze_reference_image(...)` and apply the 3-point Anti-Copy rule (`references/reference-to-layers.md`).
4. Build non-destructively (11 recipes incl. `separate_subject_and_clean_bg`; `edit.undo` to revert).
5. Verify visually with `get_preview()` before claiming completion.
6. Persist validated flows via `save_learned_recipe()` and sync project memory via `sync_project_memory()`.

## Interactive Studio Panel (`studio-panel/`)
- React/Vite Arabic RTL UI + Express 5/TS backend serving `.local-web/` same-origin at `/photocraft/` (`COOP/COEP/CORP`, `/app/snippets/` fallback, dynamic `/fonts/manifest.txt`).
- Connects via `@modelcontextprotocol/sdk` (`studio-panel/mcp.servers.json`), auto-injects `STUDIO_CONSTITUTION.md` + `SKILL.md` + `studio_preflight`, supports one-click presets (**Local MCP**, **Gemini Free**, **OpenRouter Free**, **Groq Free**, **GitHub Models**, **Ollama**, **LM Studio**, **OpenCode SDK** `http://127.0.0.1:4096`), and exports/imports chat JSON/MD.

## Mandatory Auto-Sync & Push Law
- **Pull first:** Every local or remote agent MUST run `git pull origin main` at session start before any edit.
- **Push immediately:** After any local edit or record update (especially `launch-photocraft-mcp.bat`, `launch-studio-silent.vbs`, `.graphifyignore`, `requirements-studio.txt`, `PROJECT_MEMORY.md`, `PROJECT_MAP.md`, `studio-brain/*`, `mcp/server.py`), run a secret/forbidden-file audit, create a clean `git commit`, and run `git push origin main` immediately to keep remote agents synced with zero conflicts.

## Engine Quirks (`0.24.6`) & References
- `file.export.quickExport` & `file.saveACopy` disabled in automation mode; use `get_preview()`.
- `stroke`/`dropShadow` are separate `layer.layerStyle.*` commands; `type.fonts.catalog`/`install` absent.
- `photocraft-cli` uses `serve --no-gpu --automation-read-root ... --automation-write-root ...`.
- `photocraft-web-0.24.6.zip`: `app/photocraft-web.js` expects `/app/snippets/` (mapped server-side).
- Docs: `references/commands-reference.md` | `references/reference-to-layers.md` | `references/photoshop-workflows.md`.

## Automatic transport

Windows defaults to `PHOTOCRAFT_MODE=auto`. Use live TCP when 127.0.0.1:7878 responds within 250 ms, otherwise use the one-shot CLI (`PHOTOCRAFT_CLI`, then `photocraft-cli.exe`, then `.local-bin/bin/photocraft-cli` under `PHOTOCRAFT_ROOT`). Check `studio_preflight.runtime.effective_mode` and `cli_available`. Rust fork build branch: `feat/ms-studio-panel-audit-cli`.

# PROJECT_MAP.md — photocraft-studio

## [TECH_STACK]
- PhotoCraft-Mobde3 `0.24.6` (portable Rust desktop editor, `photocraft-control-v1` on `127.0.0.1:7878`)
- Bundled Python `3.11.9` (`mobde3/runtime/python.exe`, `Pillow`, `requests`, stdlib)
- Local MCP stdio server: `E:\Programs\PhotoCraft-Mobde3\mcp\server.py`
- Local knowledge store: `E:\Programs\PhotoCraft-Mobde3\studio-brain\`

## [ARCHITECTURE]
- `SKILL.md` -> tool routing and guardrails (< 15 KB)
- `references/commands-reference.md` -> verified engine & protocol schemas
- `recipes/README.md` -> points to `studio-brain/learned_recipes.json` (10 recipes)
- `references/photoshop-workflows.md` -> 10-recipe catalog and agent selection guide
- `scripts/check_connection.py` -> read-only health probe for `127.0.0.1:7878`
- `agents/studio-operator.yaml` -> role configuration

## [SYSTEM_FLOW]
1. `launch-photocraft-mcp.bat` starts PhotoCraft with `portable.txt`, `CRAFT_FONT_STORE`, `control.token`, and `custom/mobde3_custom_helper.py` (or `--vanilla` rollback).
2. Agent connects via `photocraft-mcp` stdio JSON-RPC 2.0 (14 tools, 29 protocol methods).
3. Optional: `init_design_project` / `sync_project_memory` manage per-project `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `project_state.yaml`, and local `graphify-out/`.
4. Agent calls `get_state` -> design edits / `add_styled_text_layer` / `run_action` / `run_recipe` -> `get_preview`.
5. Verified workflows are persisted to `studio-brain/learned_recipes.json`.

## [ORPHANS & PENDING]
- Live-test `Lemonada` (variable font) and `Aref Ruqaa` if needed.
- Live-test async `subject_cutout_offline` and `Quick-Object-Extraction.atn` on a real subject photo.
- Populate `studio-brain/luts/` (`.cube`) when custom LUTs are supplied (`studio-brain/actions/` already holds 4 open-source `.atn` files).

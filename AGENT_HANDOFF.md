# AGENT_HANDOFF — `ms-photocraft-studio`

> Read this file first when resuming in a new session or cloud agent. Keep internal files in English; reply to the owner (Mostafa) in Arabic / Egyptian Arabic.

## 1. Repository & Fork Topology
- **Active studio repo (read/write):** `https://github.com/Theeng-expo-Mostafa/ms-photocraft-studio` (`main`)
  - Latest prior commit before this handoff: `c6fb915` (`feat(windows): add auto-sync law, silent VBS launcher, app auto-detect, and DirectML guard`)
  - Current milestone: hidden auto-shutdown watcher (`scripts/studio-watcher.ps1`) + `AGENT_HANDOFF.md`
- **Rust core fork reference (read-only unless CI build requested):** `https://github.com/theeng-expo-mostafa/photocraft`
  - Builds Windows `.exe` / Linux binaries via `.github/workflows/build-rust-release.yml` (`workflow_dispatch`, 16 GB RAM GitHub runners). Never compile Rust locally on 2 GB RAM remotes.

## 2. Verified Current State (`0.24.6`)
- **MCP Server (`mcp/server.py`, `v1.2.0`) — 17 Tools / 29 Protocol Methods:**
  1. `get_state`
  2. `get_preview`
  3. `search_fonts`
  4. `install_font`
  5. `add_styled_text_layer`
  6. `photocraft_list_commands`
  7. `photocraft_call`
  8. `open_file`
  9. `save_document`
  10. `run_action`
  11. `run_recipe`
  12. `save_learned_recipe`
  13. `init_design_project`
  14. `sync_project_memory`
  15. `analyze_reference_image`
  16. `memory_search_and_learn`
  17. `studio_preflight` *(mandatory Step #1 before design work)*
- **Recipes (`studio-brain/learned_recipes.json`) — 11 Recipes:**
  `social_arabic_card`, `yt_thumbnail_headline`, `brand_carousel_slide_3_4`, `product_ad_2layer`, `subject_cutout_offline`, `text_behind_subject_template`, `cinematic_color_grade`, `portrait_retouch_base`, `watermark_stamp`, `social_resize_export`, `separate_subject_and_clean_bg`.
- **Brand Profiles:** `16` `60/30/10` palettes in `studio-brain/brand_profiles.json`.
- **Actions:** `4` MIT/BSD `.atn` sets in `studio-brain/actions/` (`Frequency-Separation.atn` must load with `set_name="FS"` for `FS8-Auto`).
- **Fonts (`CRAFT_FONT_STORE`):** `7` Arabic `.ttf` files (`IBM Plex Sans Arabic`, `Tajawal`, `Amiri`, `Lalezar`).
- **Multi-Provider Helper:** `custom/mobde3_custom_helper.py` + secret-free `custom/mobde3_providers.json` (`higgsfield` / `n8n` / `gemini` / `comfyui`; `pexels` / `unsplash` / `local_assets`; ONNX fallback to `isnet-general-use.onnx`). Original `mobde3/mobde3_photo_helper.py` stays unmodified (`--vanilla` rollback).
- **Windows Launch & Auto-Shutdown:**
  - `launch-studio-silent.vbs` -> `launch-photocraft-mcp.bat` -> hidden `scripts/studio-watcher.ps1`
  - Flags preserved: `--ms`, `--mobde3`, `--vanilla`, `--no-panel`, `--panel`
  - Duplicate port-8080 check active; when PhotoCraft exits (`Wait-Process`), the watcher stops **only** the `studio-panel` `node.exe` PID it launched and its descendant `python.exe` (`mcp/server.py`).
- **Panel UI:** Arabic RTL `studio-panel/` on `http://localhost:8080` (`8` SDK presets, auto-preflight injection, chat JSON/MD export/import & project persistence).

## 3. Mandatory Laws (Pointer)
- Read `STUDIO_CONSTITUTION.md` and `skills/photocraft-studio/SKILL.md` (`< 8 KB`).
- Windows isolation: keep everything on `E:\Programs\PhotoCraft-Mobde3\`; zero writes to `C:` (except existing Desktop shortcut `MS PhotoCraft Studio.lnk`).
- DirectML guard: keep `onnxruntime>=1.18.0; sys_platform != "win32"` in `requirements-studio.txt` so Windows Portable keeps `onnxruntime-directml 1.24.4`.
- Auto-Sync & Push Law: `git pull origin main` before work; audit secrets -> `git commit` -> `git push origin main` immediately after any edit/record.
- Never commit `PhotoCraftData/`, `mobde3/`, `PhotoCraft-Mobde3.exe`, `.env*`, `*.token`, or secrets.

## 4. Next Exact Step
1. Pull latest `origin/main` and call `studio_preflight(task="<next task>")`.
2. Run a real-photo visual acceptance test of `separate_subject_and_clean_bg` (and optionally `Quick-Object-Extraction.atn`) on Windows Portable using `launch-studio-silent.vbs`, verifying clean Arabic RTL typography and editable `.psd` round-trip.
3. Optional upgrades:
   - Drop a GitHub Actions-built `MS-PhotoCraft.exe` from `theeng-expo-mostafa/photocraft` into the project root (launcher auto-detects it).
   - Set `MOBDE3_BG_MODEL` to an installed `RMBG-2.0` / `BiRefNet` ONNX model for finer hair/edge cutouts.
   - Add API keys in `studio-panel/` Settings (or start `opencode` on `http://127.0.0.1:4096`) to test external LLM chat presets.

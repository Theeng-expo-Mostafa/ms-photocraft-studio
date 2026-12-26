# AGENT_HANDOFF — `ms-photocraft-studio`

> Read this file first when resuming in a new session or cloud agent. Keep internal files in English; reply to the owner (Mostafa) in Arabic / Egyptian Arabic.

## 1. Repository & Fork Topology
- **Active studio repo (read/write):** `https://github.com/Theeng-expo-Mostafa/ms-photocraft-studio` (`main`)
  - Latest prior commit before this handoff: `f6f4b23` (`feat(windows): add scoped auto-shutdown watcher and AGENT_HANDOFF.md`)
  - Previous milestone: record native desktop `MS Studio Panel` (`photocraft` branch `feat/ms-studio-panel` @ `835d90c02`) and cloud Windows build workflow
- **Rust core fork (`theeng-expo-mostafa/photocraft`):** `https://github.com/Theeng-expo-Mostafa/photocraft`
  - `main`: **untouched** (`286535521`, kept clean for upstream Sync fork)
  - Previous panel branch: **`feat/ms-studio-panel`** (latest commit **`835d90c02`**, panel commit **`a4cd849e1`**)
  - Builds Windows `MS-PhotoCraft.exe` via `.github/workflows/build-ms-photocraft.yml` (`workflow_dispatch`, `windows-latest` 16 GB RAM runner). Never run `cargo build --release -p photocraft` locally on 2 GB RAM remotes.

- Windows defaults to `PHOTOCRAFT_MODE=auto`. Use live TCP when 127.0.0.1:7878 responds within 250 ms, otherwise use the one-shot CLI (`PHOTOCRAFT_CLI`, then `photocraft-cli.exe`, then `.local-bin/bin/photocraft-cli` under `PHOTOCRAFT_ROOT`). Check `studio_preflight.runtime.effective_mode` and `cli_available`. Rust fork build branch: `feat/ms-studio-panel-audit-cli`.

## 2. Verified Current State (`0.24.6`)
- **Native Desktop Panel (`feat/ms-studio-panel` @ `835d90c02`):**
  - Clean MIT/Apache-2.0 right-hand dockable `MS Studio Panel` (`crates/ui-egui/src/panels/ms_studio_panel.rs` + `arabic.rs`, `models.rs`, `http_worker.rs`, `ui_tabs.rs`).
  - Zero Mobde3 / Arabian AI School logos or assets.
  - Open-source Arabic UI font fallback (`CRAFT_FONT_STORE` -> sibling `fonts/` -> OS fallback) + contextual Arabic shaping (Lam-Alef ligatures + RTL/LTR mixed line reordering; `3/3` unit tests passed).
  - Non-blocking `std::net::TcpStream` + `std::sync::mpsc` HTTP worker wired to `http://127.0.0.1:8080` (verified live schemas: `local-studio`, `recipe_name`, `atn_file`/`set_name`, `font`/`weight`, `/api/taste/learn` `steps`).
  - 4 Arabic tabs: Chat & Agent (`DESIGN.md`, Reference forensics, Save Taste), Tools & Recipes (dynamic `/api/brain`), Palettes & Fonts (`60/30/10` + Arabic fonts), Settings & Connection (`8080`/`7878` probes + SDK presets).
  - Keeps `--control 7878`, `--control-token-file`, `portable.txt`, `CRAFT_FONT_STORE`, and `scripts/studio-watcher.ps1` lifecycle intact.
  - Verified: `cargo fmt --check` PASS, `cargo check -p photocraft-ui-egui -j 1` PASS (0 errors, 0 warnings in `49.98s`).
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
- Engineering & Architecture Skills (bundled in `skills/`, `.agents/skills/`, and `.claude/skills/`): apply **`clean-architecture`** (primary law for Studio & Rust crate/module boundaries, SOLID, Humble Objects, DTOs) and **`designing-data-intensive-applications`** (storage, SQLite/vector memory, schema evolution, retries/idempotency).
- Windows isolation: keep everything on `E:\Programs\PhotoCraft-Mobde3\`; zero writes to `C:` (except existing Desktop shortcut `MS PhotoCraft Studio.lnk`).
- DirectML guard: keep `onnxruntime>=1.18.0; sys_platform != "win32"` in `requirements-studio.txt` so Windows Portable keeps `onnxruntime-directml 1.24.4`.
- Auto-Sync & Push Law: `git pull origin main` before work; audit secrets -> `git commit` -> `git push origin main` immediately after any edit/record.
- Never commit `PhotoCraftData/`, `mobde3/`, `PhotoCraft-Mobde3.exe`, `.env*`, `*.token`, or secrets.

## 4. Next Exact Step
1. Trigger `.github/workflows/build-ms-photocraft.yml` manually (`workflow_dispatch`) on branch **`feat/ms-studio-panel-audit-cli`** in `Theeng-expo-Mostafa/photocraft` on GitHub Actions.
2. Download the `MS-PhotoCraft-win-x64` artifact, extract **`MS-PhotoCraft.exe`**, and drop it into `E:\Programs\PhotoCraft-Mobde3\`.
3. Launch `launch-studio-silent.vbs` (auto-detects `MS-PhotoCraft.exe`, starts port `8080` + `--control 7878`), verify the right-hand Arabic `MS Studio Panel` renders connected Arabic glyphs and controls live recipes/chat/palettes alongside external MCP agents, and verify clean auto-shutdown when closing `MS-PhotoCraft.exe`.
4. Optional follow-ups: run a real-photo visual test of `separate_subject_and_clean_bg`, upgrade `MOBDE3_BG_MODEL` to `RMBG-2.0`/`BiRefNet`, or add API keys / local `opencode` (`http://127.0.0.1:4096`) in Settings.

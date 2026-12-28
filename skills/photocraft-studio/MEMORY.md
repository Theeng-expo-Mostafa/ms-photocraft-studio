# MEMORY.md — photocraft-studio

## 2026-12-25
- Initialized local scoped skill under `E:\Programs\PhotoCraft-Mobde3\skills\photocraft-studio\` (not mirrored globally).
- Confirmed `CRAFT_FONT_STORE` detects `IBM Plex Sans Arabic` Regular (400) and Bold (700) directly from `fonts/`.
- Confirmed `type.fonts.catalog` and `type.fonts.install` are absent in `0.24.6`.
- Confirmed `file.export.quickExport` and `file.saveACopy` are blocked in automation mode; scoped `app.save` PNG exports and `ui.screenshot` are the working live paths on the current native build. The legacy `mobde3.export` is not available there.
- Confirmed Arabic RTL shaping (`direction: "rtl"`, `language: "ar"`), stroke, and drop shadow render accurately in `PhotoCraftData/test_rtl.png`.
- Rule enforced: English-only internal files/tool calls, Arabic/Egyptian Arabic user interaction, Arabic RTL canvas text supported.
- Confirmed `CRAFT_FONT_STORE` scans `fonts/custom/` recursively (`192` -> `195` families: `Tajawal`, `Amiri`, `Lalezar` all detected). Keeping `target="custom"` as default in `install_font`.
- `install_font` accepts both named weights and numeric weights (`"100"`..`"900"`). `Lemonada` and `Aref Ruqaa` added to `CURATED_GOOGLE_FONTS`.
- Safe zones corrected: `ig_3_4` (`1080x1440`), `ig_4_5` (`1080x1350`), `yt_16_9` (`1280x720` / `1920x1080` with `yt_timestamp_badge` avoid zone).
- Phase 4 verified live on `0.24.6`: `app.open` / `app.save` (`.psd`, `.pcraft` editable round-trip), `ui.inspect`, `ui.menu.invoke`, `jobs.list`, `jobs.cancel` all work; `document.undo` / `command.list` / `doc.open` / `doc.save` do NOT exist (use `edit.undo` / `edit.redo`). `file.export.colorLookupTables` is blocked by the ambient path guard even without `path`.
- Added 10 `60/30/10` palettes to `brand_profiles.json`, 4 new recipes to `learned_recipes.json`, `studio-brain/luts/`, `studio-brain/actions/`, and `references/reference-to-layers.md`. `SKILL.md` is `5,080 B` (< 10 KB).
- Phase 4.5 verified live on `0.24.6`:
  - `PROTOCOL_METHODS` expanded from `18` -> `29` (added 11 live-confirmed GUI TCP methods; `agents.settings` absent).
  - `photocraft-mcp` now has `12` tools (added `run_action` using base64 `actions.load` + `actions.play` index resolution).
  - Downloaded 4 MIT/BSD `.atn` files (`29,036 B` total) into `studio-brain/actions/`. Verified `Frequency-Separation.atn` (`set_name="FS"` -> `FS8-No-Layers` & `FS8-Auto` `ok: true`) and `Bjango-Adjustment-Actions.atn` (`Add Gradient Map`, `Add Levels`, `Add Curves` `ok: true`; `Add Vibrance` step 0 unsupported).
  - `brand_profiles.json`: `16` profiles (added L2-L5 luxury palettes with `Amiri`).
  - `learned_recipes.json`: `10` recipes (verified `cinematic_color_grade`, `portrait_retouch_base` with `Soft Light`, `watermark_stamp` at `0.35` opacity, `social_resize_export` resizing `1080x1350` -> `1080x1440` + `.psd`).
  - Created `references/photoshop-workflows.md`; `SKILL.md` is `5,165 B` (< 8 KB).
- Phase 5.1 verified:
  - Added `custom/mobde3_custom_helper.py` + `custom/mobde3_providers.json` (zero secrets; reads OS env or ACL-locked `PhotoCraftData/.env.local`) + `assets_library/` + `projects/`. Original `mobde3/mobde3_photo_helper.py` SHA-256 unchanged.
  - `launch-photocraft-mcp.bat` defaults to `custom/mobde3_custom_helper.py` and supports `--vanilla` rollback.
  - Added `init_design_project` and `sync_project_memory` to `mcp/server.py` (`14` tools total) and documented tools #12-#14 in `SKILL.md` (< 8 KB).
  - Unit & integration tests passed 100% (real ONNX fallback, n8n/gemini/comfyui/pexels/unsplash/local_assets, `_test_p51` 4 artifacts + Graphify `20` nodes/`19` edges, then cleaned up).

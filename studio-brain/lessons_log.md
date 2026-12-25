# PhotoCraft-Mobde3 Lessons Log

All entries in English for fast parsing by any agent. Update whenever a new engine behavior, workaround, or failure mode is verified.

## 2026-12-25 — Verified Findings (Phase 1 & 2)

1. **Portable isolation works via `portable.txt`:**
   - Empty `portable.txt` beside `PhotoCraft-Mobde3.exe` creates `PhotoCraftData\` (`config.toml`, `window.json`, `logs\`) on `E:`.
   - `%APPDATA%\PhotoCraft`, `%LOCALAPPDATA%\PhotoCraft`, and `%USERPROFILE%\.photocraft` stayed absent after smoke tests.

2. **`CRAFT_FONT_STORE` loads raw `.ttf` files directly:**
   - Setting `CRAFT_FONT_STORE=E:\Programs\PhotoCraft-Mobde3\fonts` caused `type.fonts` to report `IBM Plex Sans Arabic` (`Regular` 400 and `Bold` 700) immediately at startup with zero Windows font installation.
   - `type.fonts.catalog` and `type.fonts.install` do **NOT** exist in PhotoCraft `0.24.6`. Actual font commands are: `type.fonts`, `type.replaceAllMissingFonts`, `type.resolveMissingFonts`, `type.font.favorite`, `type.font.library`.
   - Note: newly added fonts inside `CRAFT_FONT_STORE` may require restarting PhotoCraft before `type.fonts` lists them.

3. **Ambient filesystem export commands are disabled in automation mode:**
   - Calling `file.export.quickExport` or `file.saveACopy` returns: `automation command ... uses ambient filesystem paths and is disabled; use capability-scoped document methods`.
   - **Working canvas export:** `mobde3.export` (`source: "composite"`, `composite: true`, `region: "canvas"`) writes raw `M3RG` RGBA bytes (`b"M3RG"`, u32 width, u32 height, pixels) inside `PHOTOCRAFT_AUTOMATION_WRITE_ROOT`; `mcp/server.py` converts it to PNG via bundled Pillow and removes the temporary `.m3rg`.
   - **Working UI screenshot:** protocol method `ui.screenshot` supports both `{"path": "..."}` and `{}` (base64 PNG).

4. **Control Port authentication (`photocraft-control-v1`):**
   - Requires a 64-hex token passed via `--control-token` or `--control-token-file` (`PhotoCraftData\control.token` ACL restricted to owner via `icacls`).
   - First message on each TCP connection: `{"id": 1, "method": "auth", "params": {"token": "<64-hex>"}}`.
   - `engine.commands` returns 1,065 live commands. Engine commands must be dispatched via `engine.execute {"command": "<id>", "params": {...}}`.

5. **Arabic RTL shaping and mixed BiDi wrapping:**
   - Verified visually in `PhotoCraftData\test_rtl.png` (`1080x1350`): connected Arabic glyphs, ligatures, tanween diacritics, `direction: "rtl"`, `language: "ar"`, cyan outside `stroke`, and `dropShadow` all rendered cleanly.
   - Mixed Arabic + Latin lines (`"بسم الله الرحمن الرحيم — تصميم تجريبي 2026 | IBM Plex Sans Arabic"`) stay in correct BiDi order; widen the text box or insert an explicit newline before English brand phrases to avoid awkward mid-phrase wraps (`IBM` / `Plex Sans Arabic`).

6. **Layer Styles are separate commands:**
   - `stroke` and `dropShadow` are NOT keys in `type.setStyle`. Apply them immediately after `type.create` / `type.setStyle` using `layer.layerStyle.stroke` and `layer.layerStyle.dropShadow`.

7. **`CRAFT_FONT_STORE` scans `fonts\custom\` recursively:**
   - Installed `Tajawal` (`Regular`, `Bold` via numeric weights `["400", "700"]`), `Amiri` (`Regular`, `Bold`), and `Lalezar` (`Regular`) into `E:\Programs\PhotoCraft-Mobde3\fonts\custom\`.
   - After launching PhotoCraft with `CRAFT_FONT_STORE=E:\Programs\PhotoCraft-Mobde3\fonts`, `type.fonts` rose from `192` to `195` families and returned all three (`Tajawal`: 2 faces, `Amiri`: 2 faces, `Lalezar`: 1 face) directly from `fonts\custom\`.
   - Therefore `target="custom"` remains the clean default in `install_font`, keeping added fonts separated from `fonts\`.
   - `Lemonada` (`Lemonada[wght].ttf`) and `Aref Ruqaa` (`ArefRuqaa-Regular.ttf`, `ArefRuqaa-Bold.ttf`) were added to `CURATED_GOOGLE_FONTS`.

8. **Safe zone ratios & YouTube timestamp guard:**
   - Corrected `ig_3_4` to `1080x1440` (true 3:4) and added `ig_4_5` as `1080x1350` (true 4:5).
   - `yt_16_9` margins tightened (`top 9%, right 10%, bottom 18%, left 8%`) and `add_styled_text_layer` now returns `avoid_zones` flagging the bottom-right timestamp badge (`x >= 80%`, `y >= 82%`).

9. **Live Protocol Methods (`0.24.6`) & Editable Save/Open:**
   - Verified active protocol methods: `auth`, `app.open`, `app.save`, `engine.commands`, `engine.execute`, `ui.inspect`, `ui.menu.invoke`, `ui.menu.list`, `ui.dialog.open`, `ui.screenshot`, `ui.set`, `ui.resize`, `ui.focus`, `ui.window.open`, `ui.window.close`, `ui.notice.post`, `jobs.list`, `jobs.cancel`.
   - Verified **absent** as protocol methods: `doc.open`, `doc.save`, `app.saveAs`, `app.export`, `command.list`, `document.undo`, `document.redo`, `jobs.status`, `ping`. Use `edit.undo` / `edit.redo` via `engine.execute`.
   - `app.save` supports editable `.psd` and `.pcraft` natively (`warnings: []`), and reopening a saved `.psd` via `app.open` preserves `Type` and `Pixel` layers intact.
   - `file.export.colorLookupTables` exists in `engine.commands` (`1,065` list), **but** calling it over the control port (even with `path` omitted) is blocked by the ambient filesystem path guard. Store external `.cube` LUTs in `studio-brain/luts/` and `.atn` actions in `studio-brain/actions/`.

10. **Extended GUI TCP Protocol Methods (`0.24.6`, Phase 4.5):**
    - Live-probed 12 candidate methods from `docs/control-protocol.md`: **11 present** (`auth.challenge`, `ui.dialog.set`, `ui.dialog.confirm`, `ui.dialog.cancel`, `ui.dialog.apply`, `ui.pointer`, `ui.context.choose`, `ui.click`, `ui.move`, `ui.key`, `ui.type`) — added to `PROTOCOL_METHODS` (**29 total**).
    - **Absent:** `agents.settings` (`unknown method`). `app.quit` and `ui.gpu.simulateLoss` were not executed destructively.

11. **Photoshop Actions (`.atn`) Live Behavior (`0.24.6`):**
    - `actions.load` works cleanly over the control port using **base64 `data`** (avoids ambient filesystem path guard), loading all 4 open-source v16 `.atn` files in `studio-brain/actions/` (`29,036 B` total, `warnings: 0`).
    - `actions.play` does **not** accept `set` in `0.24.6` (unlike upstream `main` docs); `run_action` resolves the 0-based action index from `actions.list` automatically when `set_name` is given.
    - **`Frequency-Separation.atn`:** `unsupported: 0`. Its `FS8-Auto` conditional references set name **`FS`**, not `Frequency-Separation`. Load with `set_name="FS"` so both `FS8-No-Layers` and `FS8-Auto` pass live (`ok: true`, creating the `Frequency-Separation` layer group).
    - **`Bjango-Adjustment-Actions.atn`:** `Add Gradient Map`, `Add Levels`, and `Add Curves` all pass live (`ok: true`); `Add Vibrance` reports `unsupported` on step 0 (`make`).
    - **`Quick-Object-Extraction.atn`:** `unsupported: 0`; `Extract-Clean` requires real surrounding pixels/selection (fails at step 5 `edit.fill` Content-Aware on a blank solid canvas).
    - **`Bjango-Scale-Actions.atn`:** 34 `AdobeScriptAutomation Scripts` steps are flagged `unsupported` and stop at `actions.photoshopStep` during playback unless disabled in the Actions panel.
    - Reloading the same `.atn` repeatedly with `replace: false` auto-suffixes duplicate action names (` 2`, ` 3`). Use `actions.clearAll` or `replace: true` when resetting test sessions.

12. **Layer Blend & Opacity Units (`0.24.6`):**
    - `edit.fill` uses `opacity: 0..100`; `layer.setProps` uses `opacity: 0..1`.
    - `layer.setProps` accepts camelCase `blend: "softLight"` and sets the layer blend mode to `Soft Light` cleanly (verified live in `portrait_retouch_base`).

13. **Custom Multi-Provider Mobde3 Helper & Design Project Engine (Phase 5.1):**
    - `mobde3/mobde3_photo_helper.py` stays strictly unmodified (SHA-256 `68EB3A927949A1537461F504113F5977FE89729430FB9E5A1297C6861AD791E2`). `launch-photocraft-mcp.bat` points `PHOTOCRAFT_MOBDE3_HELPER` to `custom/mobde3_custom_helper.py` by default, with `--vanilla` for instant rollback.
    - Secrets live only in OS environment variables or `PhotoCraftData/.env.local` (ACL locked via `icacls`); `custom/mobde3_providers.json` holds zero secrets.
    - Local `images.download` accepts `file://` URLs strictly inside `assets_library/` and rejects path traversal with `input` error.
    - Graphify code-only extraction indexes `project_state.yaml` inside `projects/<slug>/` with `GRAPHIFY_BACKEND=none` (zero LLM cost), producing `graphify-out/graph.json` (`20` nodes, `19` edges in `_test_p51`).

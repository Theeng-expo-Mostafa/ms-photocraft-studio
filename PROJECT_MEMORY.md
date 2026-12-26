# PROJECT_MEMORY — PhotoCraft-Mobde3

Phase 3 independent Cloud audit on `002-research-scout-qa-atn` completed against `daac146` plus audit fixes. Panel typecheck/build, 39 TypeScript tests and 61 Python tests passed. All 16 action hashes matched (838,476 bytes). See [audit evidence](specs/002-research-scout-qa-atn/checklists/requirements.md).

Phase 4 Windows E2E is next after green CI. On the isolated E: installation, verify shaped RTL and effects (CHK010), live checkpoint save, durable replacement and restore (CHK011), auto transport, fonts, DirectML and helper rollback (CHK018), and combined installed process RSS below 1,200,000,000 bytes (CHK019). Keep both main branches unchanged pending evidence and separate merge approval.


> **Owner:** الأستاذ مصطفى  
> **Project Root:** `E:\Programs\PhotoCraft-Mobde3`  
> **Created:** `2026-12-25`  
> **Standing Protocol:** Record every step, command result, decision, test verification, blocker, and open item here AND keep [PROJECT_MAP.md](PROJECT_MAP.md) in sync after **every** step. Keep `graphify-out/` updated with `graphify update` whenever source files change. Never write/install globally on `C:`. Never store real secrets or tokens in this file.  
> **Mandatory Auto-Sync & Push Law:** Start every session (local or remote) with `git pull origin main`. After **any** local edit or record update (especially `launch-photocraft-mcp.bat`, `launch-studio-silent.vbs`, `.graphifyignore`, `requirements-studio.txt`, `PROJECT_MEMORY.md`, `PROJECT_MAP.md`, `studio-brain/*`, `mcp/server.py`), immediately run a security check (zero secrets / zero forbidden files), create a clean `git commit`, and run `git push origin main` so `origin/main` stays live with zero merge conflicts.

---

## Session Log — 2026-12-25 (Initial Inspection → Phase 1 & 2 → Docs & Graphify)

### Turn 1 — Initial Project Inspection (Read-Only)
- **User Request:** Inspect `E:\Programs\PhotoCraft-Mobde3`, explain what it is, advise how to keep it installed/isolated on `E:` without bloating `C:`, and check whether it has an MCP server that can connect to Antigravity.
- **Gates & Tools:**
  - `graphify-local/graph_stats` (`project_path: E:\Programs\PhotoCraft-Mobde3`) → `graph.json not found` (expected before today's setup). Classified initially as `GRAPHIFY=NOT_APPLICABLE` because folder is a portable binary build with one Python helper.
  - `jev-gate.ps1` → exit `10` (`UNAVAILABLE:missing_command_summary`, omitted `-CommandLine` on first call); read-only diagnosis proceeded under global rule.
  - Executor: Native PowerShell + bundled `mobde3\runtime\python.exe` (read-only byte scan).
- **Verified Facts:**
  - Disk space: `C:` Used `76.05 GB`, Free `45.46 GB` | `E:` Used `60.75 GB`, Free `22.35 GB`.
  - Folder total size: `649.16 MB` (`mobde3/`: `367.58 MB`).
  - Contents: `PhotoCraft-Mobde3.exe` (`295,063,552 B`), `vcruntime140.dll` (`119,192 B`), `vcruntime140_1.dll` (`49,528 B`), `README.txt` (`373 B`), `ATTRIBUTION.md` (`28,665 B`), `mobde3/arabianaischool-logo.png` (`53,888 B`), `mobde3/mobde3_photo_helper.py` (`42,302 B`, `965 lines`), `mobde3/models/isnet-general-use/isnet-general-use.onnx` (`178,648,008 B`), `mobde3/runtime/` (Python `3.11.9` portable).
  - EXE version info: `PhotoCraft 0.24.6` (`photocraft.exe`), `Learning Machines LLC`, `MIT OR Apache-2.0`.
  - App is already portable (no installer needed). `%APPDATA%\PhotoCraft`, `%LOCALAPPDATA%\PhotoCraft`, `%USERPROFILE%\.photocraft` were all `NOT_FOUND`.
  - EXE string check confirmed built-in `portable.txt` → `PhotoCraftData` support, `PHOTOCRAFT_CONFIG_DIR`, `PHOTOCRAFT_MOBDE3_*`, `PHOTOCRAFT_CONTROL_PORT`, `PHOTOCRAFT_CONTROL_TOKEN`, `PHOTOCRAFT_CONTROL_TOKEN_FILE`, `PHOTOCRAFT_AUTOMATION_READ_ROOT`, `PHOTOCRAFT_AUTOMATION_WRITE_ROOT`, `PHOTOCRAFT_CLI`, `PHOTOCRAFT_RAM_MB`, `CRAFT_FONT_STORE`.
  - `mobde3_photo_helper.py` acts as an **MCP Client** to `https://mcp.higgsfield.ai/mcp` (NOT an MCP Server). `photocraft-cli.exe` was NOT bundled and NOT on `PATH`.
  - `PhotoCraft-Mobde3.exe` DOES contain a built-in local `--control` server (`127.0.0.1:<port>` JSON-lines).
- **Changes Made:** None (read-only).

---

### Turn 2 — Deep Inspection of «مبدع» (Mobde3) Panel (Read-Only)
- **User Request:** More details on `لوحة «مبدع» (Mobde3)` — what it is exactly and whether it is extensible/open for development.
- **Findings (verified from `mobde3_photo_helper.py`, `ATTRIBUTION.md`, and EXE strings):**
  - Clean 2-layer architecture:
    1. Compiled Rust/egui UI panel inside `PhotoCraft-Mobde3.exe` (logo & social glyphs belong to Arabian AI School, not open source; no public GitHub repo for the PhotoCraft-Mobde3 fork found via search).
    2. Open Python backend `mobde3/mobde3_photo_helper.py` communicating via `stdin` JSON request → `stdout` ASCII JSON-lines (`progress` / `result`).
  - **8 helper `op`s:** `background.remove`, `subject.mask` (local IS-Net ONNX, CUDA/DirectML → CPU), `images.search`, `images.download` (Openverse + Iconify + `AR_WORDS` dict + `.attribution.txt`), `hf.login`, `hf.check`, `hf.generate`, `hf.edit` (`edit` | `expand` | `upscale`; Higgsfield OAuth 2.1 PKCE, tokens in `$MOBDE3_SETTINGS/mobde3-higgsfield.json`).
  - Model mapping inside helper: `EDIT_MODEL` (`studio→auto`, `grok→nano_banana_3`, `qwen→seedream_5_5`, plus `nano_banana_pro`); `GEN_MODEL` adds `soul→soul_2`.
  - **8 engine commands:** `mobde3.export`, `mobde3.addLayer`, `mobde3.selectFromMask`, `mobde3.task.start`, `mobde3.task.poll`, `mobde3.task.cancel`, `mobde3.signOut`, `mobde3.keys.status`.
  - **Extensibility:** Backend is 100% customizable without rebuilding Rust via `PHOTOCRAFT_MOBDE3_HELPER`, `PHOTOCRAFT_MOBDE3_PYTHON`, `PHOTOCRAFT_MOBDE3_MODELS`, `PHOTOCRAFT_MOBDE3_DIR`, `PHOTOCRAFT_MOBDE3_SETTINGS` (recommended: copy original helper rather than editing in place for clean rollback). UI panel edits require Rust source; alternative is an external MCP/UI driving `--control`.
  - Observation: `yt-dlp 2026.11.23` is bundled in `mobde3\runtime` site-packages but unused in `mobde3_photo_helper.py`.
- **Changes Made:** None (read-only).

---

### Turn 3 — Phase 1 & Phase 2 Execution (Portable Mode, Binary Deep-Scan, Smoke Test, Release Check)
- **User Request:**
  1. Create empty `portable.txt` next to `PhotoCraft-Mobde3.exe`.
  2. Read-only scan: (a) font paths, (b) `--control` Text Layer & styling command schemas (`font, size, color, align, rtl, stroke, shadow, x, y`), (c) check `mcp`/`fastmcp` in `mobde3\runtime\python.exe`.
  3. Smoke test `PhotoCraft-Mobde3.exe --control 7878`: (a) verify `PhotoCraftData\` created on `E:` and `%APPDATA%\PhotoCraft` absent, (b) verify `127.0.0.1:7878` responds to query.
  4. Verify official GitHub `photocraft-cli.exe` matching `0.24.6` (URL only, DO NOT download yet).
- **Jev Gate Provenance:**
  - `jev-gate.ps1` for creating `portable.txt` → `JEV_GATE=ALLOW:router_verdict` (`EXIT=0`).
  - `jev-gate.ps1` for launching `PhotoCraft-Mobde3.exe --control 7878` smoke test → `JEV_GATE=ALLOW:router_verdict` (`EXIT=0`).
- **Results:**
  1. **Portable Mode (`PASS`):** Created `E:\Programs\PhotoCraft-Mobde3\portable.txt` (`0 bytes`, `2026-12-25 8:40:14 PM`).
  2. **(a) Font Paths (`PASS`):** Verified EXE references `CRAFT_FONT_STORE`, `PHOTOCRAFT_NO_SYSTEM_FONTS`, `FONTCONFIG_FILE`, `Software\Microsoft\Windows NT\CurrentVersion\Fonts`, and `Microsoft\Windows\Fonts` (`%WINDIR%` / `%LOCALAPPDATA%`). No `PhotoCraftData\Fonts` lookup found.
  2. **(b) Text & Layer Style Commands (`PASS`):** Extracted exact schemas for `type.create`, `type.edit`, `type.setStyle` (includes `"direction":"auto|ltr|rtl"`), `type.info`, `type.fonts`, `layer.layerStyle.dropShadow`, `layer.layerStyle.stroke`. Confirmed `x`/`y`/`move`/`transform` live on `type.create`/`type.edit`, `rtl` is paragraph `direction`, and `stroke`/`dropShadow` are separate Layer Style commands.
  2. **(c) Python Runtime (`PASS`):** `Python 3.11.9` (64-bit), `pip 26.3`, `pillow 13.0.0`, `numpy 2.4.6`, `requests 2.34.2`, `onnxruntime-directml 1.24.4`, `pymupdf 2.1`, `yt-dlp 2026.11.23`. Missing: `mcp`, `fastmcp`, `pydantic`, `anyio`, `httpx`, `uvicorn`, `starlette`, `fontTools`. Can install isolated on `E:` via `--target` + `PIP_CACHE_DIR` (or build pure-stdlib stdio MCP).
  3. **(a) Portable Isolation Smoke Test (`PASS`):** Launched `PhotoCraft-Mobde3.exe --control 7878 --control-token <ephemeral-64-hex>`, waited 5-6s, stopped cleanly (`STOPPED=True`).
     - Created `E:\Programs\PhotoCraft-Mobde3\PhotoCraftData\` with `config.toml` (`7407 B`, `[integrations]` has `allowAgentControl = true`, `connectAgents = false`, `controlPort = 0`), `window.json` (`380 B`), `.config.toml.lock`, `logs/photocraft.log`, `logs/photocraft.lock`, `logs/rotate.lock`.
     - Verified `C:` paths all `False`: `APPDATA\PhotoCraft`, `APPDATA\Photocraft`, `LOCALAPPDATA\PhotoCraft`, `LOCALAPPDATA\Photocraft`, `%USERPROFILE%\.photocraft`.
  3. **(b) Control Port Smoke Test (`PASS`):**
     - Unauthenticated probe → `{"error":"authentication required","id":null,"ok":false}`.
     - Protocol: `photocraft-control-v1` (from `crates\automation\src\security.rs`).
     - Auth handshake `{"id":"auth","method":"auth","params":{"token":"<ephemeral-64-hex>"}}` → `{"id":"auth","ok":true,"result":{"authenticated":true}}`.
     - `{"id":"cmds","method":"engine.commands","params":{}}` → `CMD_OK=True`, **`CMD_COUNT=1065`**, payload `422,793` bytes JSON.
  4. **GitHub `v0.24.6` Release Check (`PASS` — no download):**
     - Release URL: `https://github.com/storytold/photocraft/releases/tag/v0.24.6` (published `2026-12-10T22:33:27Z`, 54 assets).
     - Standalone `photocraft-cli` exists for **macOS only** (`photocraft-cli-0.24.6-macos-universal.zip`, `136.31 MB`). **No standalone Windows `photocraft-cli` zip.**
     - Windows x64 portable zip URL: `https://github.com/storytold/photocraft/releases/download/v0.24.6/photocraft-0.24.6-windows-x64-portable.zip` (`206.38 MB`, unverified internally whether `photocraft-cli.exe` is bundled). Also `photocraft-0.24.6-windows-x64.msi` (`163.61 MB`) and `photocraft-0.24.6-windows-x64-symbols.zip` (`9.88 MB`).
- **Changes Made:** Created `portable.txt`; created `PhotoCraftData/` on first smoke-test launch. Zero writes to `C:`.

---

### Turn 4 — Baseline Project Records & Scoped Graphify Setup
- **User Request:** Before Phase 3, create Graphify inside `E:\Programs\PhotoCraft-Mobde3`, plus `PROJECT_MAP.md` and `PROJECT_MEMORY.md`, recording the entire conversation from start to finish, as living records updated after every step.
- **Jev Gate Provenance:** `jev-gate.ps1` → `JEV_GATE=ASK_USER:approval_required` (`EXIT=2`); authorized directly by the owner's explicit request in Turn 4.
- **Changes Made:** Created `.graphifyignore`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`; ran scoped code-only `graphify-local.cmd extract "E:\Programs\PhotoCraft-Mobde3" --code-only --max-workers 2` (`EXTRACT_EXIT=0`) + `cluster-only "E:\Programs\PhotoCraft-Mobde3" --no-label` (`CLUSTER_EXIT=0`, `GRAPHIFY_BACKEND=none`, zero LLM cost).
  - Indexed: `1` code file (`mobde3/mobde3_photo_helper.py`); skipped `6` non-code docs (no LLM extraction); ignored `7` paths (`PhotoCraft-Mobde3.exe`, `PhotoCraftData/`, `mobde3/arabianaischool-logo.png`, `mobde3/runtime/`, `mobde3/models/`, `vcruntime140.dll`, `vcruntime140_1.dll`).
  - Graphify outputs: `graphify-out\graph.json`, `graphify-out\GRAPH_REPORT.md`, `graphify-out\graph.html` — **`81` nodes, `229` edges, `9` communities**.

---

### Turn 5 — Build `photocraft-mcp`, Arabic RTL Test, `studio-brain`, `photocraft-studio` Skill & E2E
- **User Request:** Use Live Control Port (`127.0.0.1:7878`) without downloading the 206 MB zip. Verify `type.fonts.catalog`/`install`, download `IBM Plex Sans Arabic` (Regular & Bold) to `fonts/`, test `CRAFT_FONT_STORE` + Arabic RTL export (`test_rtl.png`), build `mcp/server.py`, `launch-photocraft-mcp.bat`, `studio-brain/`, `skills/photocraft-studio/` (strictly **English-only** internal artifacts + `SKILL.md` `< 15 KB`, rule: Arabic/Egyptian Arabic user chat, English internal, Arabic RTL canvas text), register `photocraft-mcp`, and run full E2E test confirming `C:` stays clean.
- **Jev Gate Provenance:**
  - Build command (`fonts/`, `mcp/server.py`, `studio-brain/`, `skills/photocraft-studio/`, `launch-photocraft-mcp.bat`) → `JEV_GATE=ALLOW:router_verdict` (`EXIT=0`).
  - Register `photocraft-mcp` in `~/.gemini/config/mcp_config.json` → `JEV_GATE=ASK_USER` (`EXIT=2`); explicitly authorized by user request, backup written to private scratch before editing.
- **Verified Results:**
  1. **Font commands (`PASS`):** `type.fonts.catalog` and `type.fonts.install` are **NOT** present in `0.24.6`. Present: `type.fonts`, `type.replaceAllMissingFonts`, `type.resolveMissingFonts`, `type.font.favorite`, `type.font.library`.
  2. **`IBM Plex Sans Arabic` + `CRAFT_FONT_STORE` (`PASS`):**
     - Downloaded `IBMPlexSansArabic-Regular.ttf` (`235,924 B`, magic `00010000`) and `IBMPlexSansArabic-Bold.ttf` (`246,992 B`, magic `00010000`) from `google/fonts` into `E:\Programs\PhotoCraft-Mobde3\fonts\`.
     - Live `type.fonts` with `CRAFT_FONT_STORE=E:\Programs\PhotoCraft-Mobde3\fonts` returned **both faces** (`Regular` 400, `Bold` 700), total `192` font families.
  3. **Export Discovery (`PASS`):**
     - `file.export.quickExport` and `file.saveACopy` are blocked in automation mode (ambient filesystem path guard).
     - `mobde3.export` (`source: "composite"`, `region: "canvas"`) produces raw `M3RG` RGBA bytes converted cleanly to PNG via bundled Pillow; `ui.screenshot` also works (`path` and `base64`).
  4. **Arabic RTL Visual Test (`PASS`):**
     - Generated `PhotoCraftData\test_rtl.png` (`1080x1350`, `120,285 B`) and `PhotoCraftData\test_ui.png` (`1600x852`).
     - Visually verified connected Arabic letters, ligatures, tanween diacritics, proper BiDi order, cyan outside stroke, and dark drop shadow. Noted mixed RTL/LTR line wrap tip in `studio-brain/lessons_log.md`.
  5. **Artifacts Built (100% English internal, `E:` isolated):**
     - `mcp/server.py` (pure stdlib + bundled `requests`/`Pillow`, 9 MCP tools, stdio JSON-RPC 2.0, persistent token-file auth).
     - `launch-photocraft-mcp.bat` (generates 64-hex `PhotoCraftData/control.token` once with `icacls` owner ACL, sets `CRAFT_FONT_STORE`, read/write roots, launches `--control 7878`).
     - `studio-brain/brand_profiles.json`, `studio-brain/learned_recipes.json` (`social_arabic_card`, `yt_thumbnail_headline`), `studio-brain/lessons_log.md`.
     - `skills/photocraft-studio/` (all 11 `Skill-Contract.md` artifacts; `SKILL.md` = `4,709 bytes`, well under `15 KB`).
  6. **MCP Registration (`PASS`):** Added `photocraft-mcp` to `~/.gemini/config/mcp_config.json` (preserving existing servers untouched; private backup saved in conversation scratch).
  7. **Full E2E Test via `launch-photocraft-mcp.bat` + stdio MCP (`PASS`):**
     - `check_connection.py` → `OK: 127.0.0.1:7878 authenticated, engine_commands=1065` (`EXIT=0`).
     - `initialize` (`protocolVersion: 2024-11-05`) → `tools/list` (`9` tools).
     - `get_state` (`192` families, `2` local font files) → `file.new` → `add_styled_text_layer` (`dir: rtl`, `lang: ar`, `safe_zone_box: [86, 135, 907, 1053]`, `stroke` ok, `drop_shadow` ok) → `get_preview` (`e2e_preview.png`, `1080x1350`, `97,073 B`).
     - `search_fonts("arabic", "all")` (`2` local, `IBM Plex Sans Arabic` & `Noto Sans Arabic` top hits) → `photocraft_list_commands("mobde3")` (`8` matched out of `1,065`) → `run_recipe("social_arabic_card")` (`ok: True`, `steps_run: 3`, `recipe_preview.png`).
     - Stopped PhotoCraft cleanly (`RUNNING_AFTER_STOP=0`).
     - **C: Isolation verified:** All 5 `C:` paths (`APPDATA`/`LOCALAPPDATA` `PhotoCraft`/`Photocraft`, `.photocraft`) → `False`.
  8. **Graphify Update (`PASS`):** `graphify-local.cmd update "E:\Programs\PhotoCraft-Mobde3" --force` (`EXIT=0`, no LLM) → **`138` nodes, `369` edges, `14` communities** (now indexes `mcp/server.py`, `skills/photocraft-studio/scripts/check_connection.py`, and `mobde3/mobde3_photo_helper.py`).
  9. **Visual Review (`PASS`):** Visually verified `e2e_preview.png` and `recipe_preview.png` — sharp connected Arabic RTL glyphs, proper BiDi (`"اختبار MCP كامل — نص عربي..."`), crisp outside stroke + drop shadow inside `ig_3_4` safe zone.

---

### Turn 6 — Code Review Fixes, Recursive `fonts\custom\` Test, Core Arabic Fonts & Cleanup
- **User Request:**
  1. Fix `SAFE_ZONES` (`ig_3_4` → `1080x1440`, add `ig_4_5` → `1080x1350`, add bottom-right timestamp guard for `yt_16_9`) in `mcp/server.py` and `learned_recipes.json`.
  2. Harden `install_font` with numeric weight map (`"100"`..`"900"`) and add `Lemonada` and `Aref Ruqaa` to `CURATED_GOOGLE_FONTS`.
  3. Install `Tajawal` (Regular, Bold), `Amiri` (Regular, Bold), `Lalezar` (Regular) via `install_font`, test whether `CRAFT_FONT_STORE` reads `fonts\custom\` recursively.
  4. Delete temporary test PNGs (`test_rtl.png`, `test_ui.png`, `e2e_preview.png`, `recipe_preview.png`) and update `lessons_log.md` and `commands-reference.md`.
- **Jev Gate Provenance:** `jev-gate.ps1` → `ASK_USER` (`EXIT=2`); explicitly authorized by owner request in Turn 6.
- **Verified Results:**
  - Verified exact `google/fonts` filenames (`Lemonada[wght].ttf`, `ArefRuqaa-Regular/Bold.ttf`, `Tajawal-Regular/Bold.ttf`, `Amiri-Regular/Bold.ttf`, `Lalezar-Regular.ttf`).
  - Patched `mcp/server.py`, `studio-brain/learned_recipes.json`, `studio-brain/brand_profiles.json`, `skills/photocraft-studio/references/commands-reference.md`, `skills/photocraft-studio/SKILL.md`.
  - Installed via `install_font` (`target="custom"`):
    - `Tajawal` (`weights=["400", "700"]` — numeric map verified!): `Tajawal-Regular.ttf` (`60,364 B`), `Tajawal-Bold.ttf` (`59,988 B`).
    - `Amiri` (`["Regular", "Bold"]`): `Amiri-Regular.ttf` (`431,116 B`), `Amiri-Bold.ttf` (`413,480 B`).
    - `Lalezar` (`["Regular"]`): `Lalezar-Regular.ttf` (`290,016 B`).
  - **`fonts\custom\` Recursive Test (`PASS`):** Relaunched PhotoCraft via `launch-photocraft-mcp.bat`; `type.fonts` grew from `192` → **`195`** families:
    - `Tajawal`: `count=2` (`Bold` 700, `Regular` 400)
    - `Amiri`: `count=2` (`Bold` 700, `Regular` 400)
    - `Lalezar`: `count=1` (`Regular` 400)
    - `IBM Plex Sans Arabic`: `count=2` (`Bold` 700, `Regular` 400)
    - Decision: keep `target="custom"` as default in `install_font`.
  - Cleaned 4 temporary PNGs from `PhotoCraftData\`; updated `lessons_log.md`, `commands-reference.md`, `SKILL.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md` (`SKILL.md` = `4,785 B`); unit assertions passed (`ALL_ASSERTS_OK=True`); Graphify refreshed (`EXIT=0` → `140` nodes, `375` edges, `11` communities).

---

### Turn 7 — Phase 4: Official Protocol Methods, `open_file`/`save_document`, 60/30/10 Palettes, Recipes & Reference-to-Layers
- **User Request:** Probe live `0.24.6` protocol methods (`app.open`, `app.save`, `ui.inspect`, `ui.menu.invoke`, `jobs.list`) and `file.export.colorLookupTables`, add `open_file` + `save_document` tools, create `studio-brain/luts/` & `actions/`, add 10 `60/30/10` palettes to `brand_profiles.json`, add 4 recipes to `learned_recipes.json`, add `references/reference-to-layers.md`, keep `SKILL.md` `< 10 KB`, run E2E test, clean temps, and update docs + Graphify.
- **Jev Gate Provenance:** `jev-gate.ps1` → `JEV_GATE=ALLOW:router_verdict` (`EXIT=0`).
- **Live Probe Results (`0.24.6`):**
  - **Working protocol methods:** `auth`, `app.open`, `app.save`, `engine.commands`, `engine.execute`, `ui.inspect` (`50` keys), `ui.menu.invoke`, `ui.menu.list`, `ui.dialog.open`, `ui.screenshot`, `ui.set`, `ui.resize`, `ui.focus`, `ui.window.open`, `ui.window.close`, `ui.notice.post`, `jobs.list`, `jobs.cancel`.
  - **Absent as protocol methods:** `doc.open`, `doc.save`, `app.saveAs`, `app.export`, `command.list`, `document.undo`, `document.redo`, `jobs.status`, `ping`. Use `edit.undo` / `edit.redo` via `engine.execute`.
  - **`file.export.colorLookupTables`:** Present in `engine.commands`, **blocked** over control port even without `path` (`ambient filesystem paths and is disabled`).
- **Artifacts Updated:**
  - `mcp/server.py` (upgraded `PROTOCOL_METHODS`, added `open_file` & `save_document` → **11 tools total**; `run_recipe` dispatches both; `edit.undo` hint).
  - Created `studio-brain/luts/` and `studio-brain/actions/`.
  - `studio-brain/brand_profiles.json` (`schema_version: 2`, 2 base + 10 `60/30/10` palettes).
  - `studio-brain/learned_recipes.json` (`schema_version: 2`, 6 recipes total).
  - `skills/photocraft-studio/references/reference-to-layers.md` (English-only: 8-axis analysis, 3-point anti-copy rule, 4-layer stack, async `subject_cutout_offline` polling, verification loop).
  - `skills/photocraft-studio/SKILL.md` (`5,080 bytes` — well under `10 KB` limit).
- **E2E Verification (`PASS`):**
  - `TOOLS_COUNT: 11`
  - `open_file("test_src.png")` → `add_styled_text_layer` (`ig_3_4`, `dir=rtl`, `[86, 144, 907, 1123]`) → `save_document("test_e2e.psd")` (`287,603 B`, `warnings: []`) + `save_document("test_e2e.pcraft")` (`135,858 B`, `warnings: []`) → `get_preview` (`1080x1440`, `61,254 B`).
  - Reopened `test_e2e.psd` via `open_file` → **layers preserved intact:** `[('P4 Headline', 'Type'), ('Background', 'Pixel')]`.
  - `ui.inspect` (`50` keys) & `jobs.list` (`2` `file.save` jobs `done`) verified live.
  - `run_recipe("brand_carousel_slide_3_4")` (`4` steps, visually verified) and `run_recipe("text_behind_subject_template")` (`5` steps, stack `[('Subject Cutout', 'Pixel'), ('Headline Behind Subject', 'Type'), ('Background', 'Pixel')]`) verified live.
  - Cleaned 6 temp test files from `PhotoCraftData\`, stopped PhotoCraft cleanly (`RUNNING_AFTER_STOP=0`), verified all `C:` paths absent, and refreshed Graphify (`EXIT=0` → `142` nodes, `380` edges, `13` communities).

---

## Turn 8 — Phase 4.5: `.atn` Actions Integration, L2–L5 Luxury Palettes, 4 New Recipes & Live E2E
- **Orchestration:** 2 parallel Helium subagents with disjoint file ownership:
  - Subagent 1 (`Gemini Helium XHigh`, Protocol & Actions Engineer): `studio-brain/actions/`, `mcp/server.py`, `references/commands-reference.md`.
  - Subagent 2 (`Gemini Helium High`, Palettes & Recipes Author): `brand_profiles.json`, `learned_recipes.json`, `references/photoshop-workflows.md`, `SKILL.md`.
- **Jev Gate Provenance:** `jev-gate.ps1` → `JEV_GATE=ALLOW:router_verdict` (`EXIT=0`).
- **Live Protocol Probe (`0.24.6`):**
  - Probed 12 candidate GUI TCP methods from upstream `docs/control-protocol.md`: **11 present** (`auth.challenge`, `ui.dialog.set`, `ui.dialog.confirm`, `ui.dialog.cancel`, `ui.dialog.apply`, `ui.pointer`, `ui.context.choose`, `ui.click`, `ui.move`, `ui.key`, `ui.type`) → added to `PROTOCOL_METHODS` (**29 total**). `agents.settings` returned `unknown method`.
- **`.atn` Actions (`studio-brain/actions/`, `29,036 B` total, all v16 `0x00000010`):**
  - `Frequency-Separation.atn` (`5,022 B`, MIT, `unsupported=0`): loaded via base64 `actions.load`; with `set_name="FS"` both `FS8-No-Layers` (`ok: true`, created `Frequency-Separation` Group) and `FS8-Auto` (`ok: true`) pass live.
  - `Quick-Object-Extraction.atn` (`3,688 B`, MIT, `unsupported=0`): loads cleanly; `Extract-Clean` needs real pixels outside selection at step 5 (`edit.fill` Content-Aware).
  - `Bjango-Adjustment-Actions.atn` (`2,753 B`, BSD, `unsupported=1`): `Add Gradient Map`, `Add Levels`, and `Add Curves` all pass live (`ok: true`); `Add Vibrance` step 0 (`make`) is unsupported.
  - `Bjango-Scale-Actions.atn` (`17,573 B`, BSD, `unsupported=34`): loads cleanly; `AdobeScriptAutomation Scripts` steps fail at playback with `actions.photoshopStep` unless disabled in Actions panel.
  - Added `run_action` tool in `mcp/server.py` (`11` → **`12`** tools) with base64 `actions.load` and `0.24.6` index disambiguation for `actions.play`.
- **Palettes & Recipes:**
  - `studio-brain/brand_profiles.json`: **`16` profiles** (added `luxury_royal_emerald`, `luxury_sapphire_silver`, `luxury_pearl_graphite`, `luxury_burgundy_rosegold` with `Amiri`).
  - `studio-brain/learned_recipes.json`: **`10` recipes** (added 4 new, all live-verified):
    - `cinematic_color_grade`: `ok=True`, `steps_run=3`, PNG `42,359 B` (`Color Grade (Vibrance)`, `Color Grade (LUT)`, `Background`).
    - `portrait_retouch_base`: `ok=True`, `steps_run=4`, PNG `8,867 B` (`Dodge & Burn (50% Gray)` verified `blend='Soft Light'`, `opacity=1.0`).
    - `watermark_stamp`: `ok=True`, `steps_run=3`, PNG `14,425 B` (`Watermark` Type layer verified `opacity=0.35`).
    - `social_resize_export`: `ok=True`, `steps_run=3`, `.psd` `191,543 B`, PNG `15,067 B`, doc resized `1080x1350` → `1080x1440`.
  - Created `skills/photocraft-studio/references/photoshop-workflows.md` (`7,060 B`); updated `SKILL.md` (**`5,165 B`**, `< 8 KB`).
- **Cleanup, Isolation & Graphify:** Temporary `e2e_p45_*` files removed from `PhotoCraftData\`, `RUNNING_AFTER_STOP=0`, `C:` paths all `False`, Graphify refreshed (`graphify-out/`, `EXIT=0` → `143` nodes, `386` edges, `14` communities).

---

## Turn 9 — Phase 5.1: Custom Multi-Provider Mobde3 Helper + Design Project Engine (14 Tools)
- **Jev Gate Provenance:** `jev-gate.ps1` → `JEV_GATE=ALLOW:router_verdict` (`EXIT=0`).
- **Original Helper Immutability:** `mobde3/mobde3_photo_helper.py` untouched (SHA-256 `68EB3A927949A1537461F504113F5977FE89729430FB9E5A1297C6861AD791E2`).
- **Artifacts Built (`E:` only, English-only internals, zero secrets):**
  - `custom/mobde3_providers.json`: routing & provider configuration (`higgsfield`, `n8n`, `gemini`, `comfyui`, `pexels`, `unsplash`, `local_assets`, ONNX matte fallback). Zero inline keys; secrets read from OS env or `PhotoCraftData/.env.local`.
  - `custom/mobde3_custom_helper.py`: preserves exact stdin/stdout ASCII JSON-lines protocol & error codes; adds multi-provider router for `hf.generate`/`hf.edit`, `pexels`/`unsplash`/`local_assets` search (with strict `relative_to` check in `images.download`), and ONNX model selector with auto-fallback to `isnet-general-use/isnet-general-use.onnx`.
  - `assets_library/` (+ `README.md`) and `projects/`.
  - `launch-photocraft-mcp.bat`: creates `custom/`, `assets_library/`, `projects/`, locks `PhotoCraftData/.env.local` ACL if present, sets `PHOTOCRAFT_MOBDE3_MODELS` and `PHOTOCRAFT_MOBDE3_HELPER`, and adds `--vanilla` rollback flag.
  - `mcp/server.py` (`12` → **`14`** tools): added `init_design_project` and `sync_project_memory` (managing `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `.graphifyignore`, `project_state.yaml`, and local `graphify-local.cmd` refresh).
  - `skills/photocraft-studio/SKILL.md`: added tool #12 (`run_action`), #13 (`init_design_project`), #14 (`sync_project_memory`).
- **Test Verification (`PY_COMPILE_EXIT=0`, `TEST_EXIT=0`, `PHASE_5_1_TESTS_ALL_PASSED=True`):**
  - Real offline ONNX `background.remove` with missing custom model auto-fell back cleanly to `isnet-general-use.onnx` (`fallback_used=True`, `64x64`).
  - Verified `higgsfield` default `no_key` compatibility, `n8n` (missing `no_key`, mock JSON `hf.generate` `48x48`, mock binary PNG `hf.edit` resized to `M3RG 64x64`), `comfyui` (unreachable `offline`, mock `/prompt -> /history -> /view` `48x48`), `gemini` (missing `no_key`, mocked `.env.local` generate/edit), `pexels`/`unsplash` (missing `no_key`, mocked `.env.local`), and `local_assets` (search, download + `.attribution.txt`, path traversal blocked).
  - Verified `init_design_project` + 2x `sync_project_memory` on `projects/_test_p51`: generated `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `.graphifyignore`, `project_state.yaml`, and `graphify-out/graph.json` (`nodes=20`, `edges=19` on both initial extract+cluster and incremental update).
  - Cleaned up `projects/_test_p51`, `PhotoCraftData/_tmp_p51`, and temp asset.

---

## Turn 10 — Public Repo Prep (`ms-photocraft-studio`), Cross-Platform Paths, Docker & Linux Remote
- Converted hardcoded Windows paths in `custom/mobde3_providers.json`, `custom/mobde3_custom_helper.py`, `studio-brain/learned_recipes.json`, and `mcp/server.py` to relative `PHOTOCRAFT_ROOT`-based paths.
- Added `PHOTOCRAFT_MODE` (`live` | `headless`) and cross-platform `_resolve_graphify_cmd()` (checks `GRAPHIFY_CMD`, Windows default, `PATH`, safe skip if absent) in `mcp/server.py`.
- Added strict `.gitignore`, `projects/.gitkeep`, `requirements-studio.txt` (lightweight 2 GB RAM safe), `Dockerfile`, `docker-compose.yml` (`mem_limit: 1536m`), `scripts/serve-web.py` (`application/wasm` + COOP/COEP), `scripts/setup-remote-linux.sh`, `LICENSE` (MIT), and `README.md`.
- Kept `PhotoCraft-Mobde3.exe`, `PhotoCraftData/`, and `mobde3/` completely untouched locally and excluded from Git.
- Sanitized machine-specific user config path pointers to `~/.gemini/config/mcp_config.json`.

---

## Turn 11 — Remote Linux Setup, Local AI MCP Tools (16), Arabic RTL `studio-panel/`, Rust CI & Live Preview
- **Setup & Toolchains:**
  - Ran `scripts/setup-remote-linux.sh`: installed `fastembed 0.10.0`, `onnxruntime 1.32.0`, `scikit-learn 1.10.0`, `numpy 2.5.5`, `requests 2.34.2` in user site (no `/opt` edits), downloaded PhotoCraft `v0.24.6` into `.local-bin/` (extracted under `.local-bin/bin/`) and `.local-web/` (nested `photocraft-web-0.24.6/`), ran `pip cache purge`.
  - Installed `tesseract-ocr` `5.3.4` with `ara`, `eng`, and `osd` language packs.
  - Installed minimal user-space Rust `1.101.0` (`rustc`, `cargo`, `rustfmt`, `clippy`) into `$HOME/.rustup` / `$HOME/.cargo` without touching `/opt`; appended safe env vars (`CARGO_BUILD_JOBS=1`, `CARGO_INCREMENTAL=0`, `RUSTFLAGS="-C debuginfo=0"`) to `~/.bashrc` and `~/.profile`.
  - Created `.github/workflows/build-rust-release.yml` (`workflow_dispatch`, `windows-latest` & `ubuntu-latest` 16 GB RAM runners).
- **`photocraft-web-0.24.6` Quirk Fixed:**
  - Browser verification discovered `app/photocraft-web.js` imports `./snippets/eframe-d31a8450ea12dfc1/inline0.js` relative to `/app/`, while `snippets/` sits at web root; also `/fonts/manifest.txt` returned 404.
  - Fixed both server-side in `scripts/serve-web.py` and `studio-panel/server/index.ts` (maps `/app/snippets/` -> `<web_root>/snippets/`, serves dynamic `/fonts/manifest.txt` from `ROOT/fonts/`, returns `204` for `/favicon.ico`). Verified live rendering in built-in browser (`/` and `/?webgl`).
- **`mcp/server.py` Upgraded (`v1.1.0`, 14 → 16 Tools, Zero `torch`/`tf`/`jax`):**
  - Updated `_resolve_headless_cli()` to check `.local-bin/bin/photocraft-cli` and `.local-bin/bin/photocraft`.
  - Added `analyze_reference_image` (`scikit-learn` KMeans on `150x150` thumbnail -> `60/30/10` HEX + nearest brand profile + safe zone + `tesseract ara+eng` TSV OCR coordinates).
  - Added `memory_search_and_learn` (singleton `fastembed` ONNX `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`, 384-dim, SQLite `studio-brain/vector-memory/memory.sqlite`, `numpy` cosine similarity); auto-linked into `save_learned_recipe`.
- **`studio-panel/` Built (React 19 + Vite + Express 5 + TS):**
  - Same-origin `/photocraft/` static mount with `COOP: same-origin`, `COEP: require-corp`, `CORP: same-origin`.
  - `@modelcontextprotocol/sdk` stdio client pool (`studio-panel/mcp.servers.json`, extensible).
  - Unified chat engine supporting Local Studio MCP Agent, Vercel AI SDK (`ai` + OpenAI/Gemini/Anthropic/compatible), and `@opencode-ai/sdk`.
  - Dynamic RTL tabs (10 recipes, 4 `.atn` actions, 16 `60/30/10` brand profiles, 7 Arabic fonts + installer, semantic memory search, MCP tools list).
  - Reference image upload, `DESIGN.md` modal editor, and "حفظ التصميم كوصفة وتعلّم الذوق" (`save_learned_recipe` + `memory_search_and_learn` + `sync_project_memory`).
  - Updated `Dockerfile`, `docker-compose.yml`, `launch-photocraft-mcp.bat` (`--panel`), `.gitignore`, `SKILL.md` (`7,812 B` `< 8 KB`), `README.md`, and `PROJECT_MAP.md`.
- **E2E & Memory Verification (`PASS`):**
  - Python local AI E2E: `analyze_reference_image` extracted `#06231A`/`#E1D2B3`/`#C4A027` + matched `luxury_gold_noir` + OCR `ok=True`; `memory_search_and_learn` indexed `26` items (Arabic query top hit `0.7869`, English query `cinematic_color_grade` `0.6799`); singleton verified; zero `torch`/`tensorflow`/`jax`; script Peak RSS **`822.0 MB`**.
  - `studio-panel/` build & API E2E: `tsc --noEmit` + `vite build` passed (`276 kB` JS / `84 kB` gzip); `/api/health` (`16` tools, COOP/COEP/CORP), `/api/brain` (`10`/`4`/`16`/`7`), `/api/reference/analyze`, `/api/chat`, and `/api/taste/learn` all passed (`200 OK`); test artifacts cleaned.
  - Combined live RSS: Node (`65.6 MB`) + Python MCP with ONNX loaded (`760.2 MB`) = **`825.8 MB`** (`< 1.2 GB`).

---

## Turn 12 — Constitution, `studio_preflight` (#17), 11th Recipe, `studio-panel/` Presets & Chat Transfer, Headless CLI E2E & Push
- **Project Constitution:** Created `STUDIO_CONSTITUTION.md` covering Dual-Repo rules (`ms-photocraft-studio` active vs `theeng-expo-mostafa/photocraft` read-only Rust core reference), Mandatory `studio_preflight` workflow, Language & Skill-size cap (`< 8 KB`), Windows `E:` + Linux `< 1.2 GB` RSS isolation law, and 8-axis Forensics / 3-point Anti-Copy / `60/30/10` / Safe-Zone rules.
- **MCP Server Upgraded (`v1.2.0`, 16 → 17 Tools):**
  - Added `studio_preflight(task, project_slug="", include_commands_filter="")` returning runtime OS/mode/connectivity/resource limits, top-5 semantic memory hits + `lessons_log.md` summary, project `DESIGN.md`/`PROJECT_MEMORY.md`, and dynamic lists of all 17 tools, 11 recipes, 4 `.atn` actions, and 16 brand profiles.
  - Updated `ControlClient._call_headless()` to invoke `.local-bin/bin/photocraft-cli serve --no-gpu --automation-read-root <ROOT> --automation-write-root <ROOT>` (verified live: `engine.commands` returned `1,040` commands, and `photocraft-cli run` created & inspected a `.psd` cleanly).
- **11th Recipe Added (`separate_subject_and_clean_bg`):**
  - Added to `studio-brain/learned_recipes.json` using verified `0.24.6` command schemas (`mobde3.export` -> `mobde3.task.start` `subject.mask` -> `mobde3.selectFromMask` -> `layer.new.layerViaCopy` -> `layer.setProps` -> `layer.select` -> `mobde3.selectFromMask` -> `select.modify.expand` `radius` -> `edit.fill` `contentAware` -> `select.deselect` -> `get_preview`).
  - Documented in `skills/photocraft-studio/references/photoshop-workflows.md` with the `MOBDE3_BG_MODEL` (`RMBG-2.0` / `BiRefNet` ONNX) upgrade path.
- **`studio-panel/` Upgrades (`v1.2.0`):**
  - Added 8 one-click SDK/Provider presets in `server/chatEngine.ts` + `src/components/SettingsDialog.tsx`: `Local MCP`, `Google Gemini Free Tier`, `OpenRouter Free`, `Groq Free`, `GitHub Models`, `Ollama Local`, `LM Studio Local`, and `OpenCode SDK` (`http://127.0.0.1:4096`).
  - Auto-injected compact `STUDIO_CONSTITUTION.md` + `SKILL.md` + live `studio_preflight` into all 3 chat engines (`local-studio`, `vercel-ai`, `opencode`).
  - Added Chat Export (`JSON` / `Markdown`), Import (`JSON`), and optional project persistence (`projects/<slug>/chat_history.json` via `GET`/`PUT /api/projects/:slug/chat`).
  - Visual polish: `dir="auto"` on English recipe/profile descriptions and spaced font labels (`Amiri Bold`, `IBM Plex Sans Arabic Bold`).
- **Docs & Skill Budget:** Updated `skills/photocraft-studio/SKILL.md` (**`5,465` bytes** `< 8 KB`), `README.md`, `PROJECT_MAP.md`, and `PROJECT_MEMORY.md`.
- **Full E2E & Memory Verification (`PASS`):**
  - `mcp/server.py` stdio `tools/list` = `17`; `studio_preflight` + headless CLI (`1,040` commands + `photocraft-cli run`) passed (`Peak RSS = 656.9 MB`, zero `torch`/`tf`/`jax`).
  - `studio-panel/` build (`tsc --noEmit` + `vite build`) and API E2E passed: `/api/health` (`17` tools), `/api/brain` (`11`/`4`/`16`/`7`), `reindex_recipes` (`27` entries), `/api/chat/presets` (all `8`), `/api/chat` across all 3 engines (`preflight=True`, `const=True`, `skill=True`), and `chat_history.json` round-trip.
  - Live browser verification (`http://localhost:8080/?v=12`): `MCP: 17 أداة`, `الوصفات 11` with `dir="auto"`, `الخطوط` with `Amiri Bold`, `الإعدادات` with 8 presets, 4 chat export/import/save buttons, and embedded `/photocraft/` canvas rendered.
  - Combined live RSS: Node (`66.4 MB`) + Python MCP with ONNX (`667.4 MB`) = **`733.8 MB`** (`< 1.2 GB`).

---

## Key Decisions & Guardrails

1. **Strict `E:` Isolation:** Everything (data, MCP env, pip cache, fonts, custom helper, CLI if downloaded) stays inside `E:\Programs\PhotoCraft-Mobde3\`. Never install globally or pollute `C:`.
2. **Rollback Safety:** Never modify `mobde3/mobde3_photo_helper.py` in place when extending Mobde3; clone it and point `PHOTOCRAFT_MOBDE3_HELPER` to the copy.
3. **Secrets Hygiene:** Never record real OAuth tokens (`mobde3-higgsfield.json`) or control tokens in logs, docs, or Graphify.
4. **Living Documentation Rule:** Update `PROJECT_MAP.md` and `PROJECT_MEMORY.md` after every step; run `graphify update` on `E:\Programs\PhotoCraft-Mobde3` after code edits.

---

## Resolved Items (Turns 5–12) & Remaining Optional Steps

- [x] Create `STUDIO_CONSTITUTION.md` and enforce mandatory `studio_preflight` (#17).
- [x] Upgrade `photocraft-mcp` to `v1.2.0` (`17` tools, `29` protocol methods, headless CLI `serve` verified).
- [x] Add 11th recipe `separate_subject_and_clean_bg` with RMBG-2.0/BiRefNet upgrade path.
- [x] Upgrade Arabic RTL `studio-panel/` with 8 SDK presets, auto-preflight injection, chat export/import/history, and RTL visual polish.
- [x] Verify all E2E tests, headless CLI, live browser preview, and Peak RSS (`733.8 MB` < `1.2 GB`).
- [ ] Optional: live-test `Lemonada` (variable font), `Aref Ruqaa`, `separate_subject_and_clean_bg`, and `Quick-Object-Extraction.atn` on a real subject photo on Windows Portable.
- [ ] Optional: add custom `.cube` LUTs to `studio-brain/luts/` or upgrade `MOBDE3_BG_MODEL` to RMBG-2.0 / BiRefNet ONNX.

---

## Turn 13 — Windows Pull & Bring-Up of Commit `687cc1c` (Isolated on `E:`)
- **User Request:** Pull `687cc1c` inside `E:\Programs\PhotoCraft-Mobde3\`, verify `PhotoCraft-Mobde3.exe`/`mobde3/`/`PhotoCraftData/` untouched, install lightweight Python studio deps on `E:` (`TMP/TEMP` in `PhotoCraftData\_tmp`), build `studio-panel/` (`npm_config_cache` in `PhotoCraftData\.npm-cache`), clean `_tmp` & `.npm-cache`, run `.\launch-photocraft-mcp.bat --panel`, verify `/api/health` (17 tools), `/api/brain` (11 recipes), and `C:` cleanliness.
- **Jev Gate Provenance:** `jev-gate.ps1` → `JEV_GATE=ALLOW:router_verdict` (`EXIT=0`).
- **Pull & Integrity (`PASS`):**
  - `git pull origin main` fast-forwarded `371966f` → **`687cc1c`** (`35 files changed`).
  - Pre/post-pull snapshot identical: `PhotoCraft-Mobde3.exe` (`295,063,552 B`, `2026-12-13T22:13:42.6950652+02:00`), `mobde3/mobde3_photo_helper.py` (`42,302 B`, `2026-12-13T21:44:24.5016890+02:00`), `PhotoCraftData/` untouched.
- **Python Deps (DirectML Protection Fix!):**
  - `--dry-run` caught that installing `requirements-studio.txt` verbatim would overwrite **`onnxruntime-directml 1.24.4`** with CPU-only `onnxruntime 1.32.0` (breaking GPU DirectML acceleration).
  - Installed `scikit-learn 1.9.1`, `fastembed 0.10.0` (`--no-deps`), and all pure deps (`tqdm`, `tokenizers`, `huggingface-hub`, `loguru`, `mmh3`, `py-rust-stemmers`, `scipy`, etc.) with `PYTHONNOUSERSITE=1`, `--no-cache-dir`, `TMP/TEMP/PIP_CACHE_DIR=PhotoCraftData\_tmp`.
  - Verified: `ORT: 1.24.4 ['DmlExecutionProvider', 'CPUExecutionProvider'] | sklearn: 1.9.1 | fastembed: 0.10.0`.
- **`studio-panel/` Build (`PASS`):**
  - `npm install` + `npm run build` with `npm_config_cache=PhotoCraftData\.npm-cache` and `TMP/TEMP=PhotoCraftData\_tmp` → `NPM_BUILD_EXIT=0` (`dist/client` + `dist/server/index.js`).
  - Note: 2 `esbuild` install scripts were warned as blocked by npm policy, yet Vite build succeeded cleanly.
  - Deleted `PhotoCraftData\_tmp` and `PhotoCraftData\.npm-cache` (`exists=False`).
- **Windows Launcher Fix (`launch-photocraft-mcp.bat`):**
  - Fixed real `cmd.exe` syntax bug (`... was unexpected at this time.`): unescaped `)` inside `echo` within `if (...)` blocks on lines 43, 46, and 51 → escaped as `^(` and `^)`.
- **Live Bring-Up & Verification (`PASS`):**
  - `.\launch-photocraft-mcp.bat --panel` started both ports (`PORT 7878 LISTEN=True`, `PORT 8080 LISTEN=True`).
  - `/api/health`: `ok: true`, `mode: "live"`, `mcpServers[0].connected: true`, **`toolCount: 17`**, `rssMb: 78.8`, `heapUsedMb: 27.5`, `webAvailable: false` (expected: `.local-web` not bundled on Windows desktop), `providersAvailable` all `false` until keys are configured in Settings.
  - `/api/brain`: **`RECIPES_COUNT=11`**, `FONTS_FIELD_COUNT=7`.
  - **C: Isolation:** `APPDATA\PhotoCraft`, `APPDATA\Photocraft`, `LOCALAPPDATA\PhotoCraft`, `LOCALAPPDATA\Photocraft`, `%USERPROFILE%\.photocraft` → all **`False`**. Disk free: `C:` `45.00 GB` (`76.51 GB` used, flat), `E:` `21.97 GB` (`61.13 GB` used).
  - **Graphify Update (`PASS`):** Added `studio-panel/node_modules/`, `studio-panel/dist/`, `studio-brain/vector-memory/` to `.graphifyignore`; `graphify-local.cmd update --force` (`EXIT=0`) → **`504` nodes, `1,041` edges, `14` communities**.

---

## Turn 14 — Auto-Sync Law, Silent Launcher (`vbs`), Desktop Icon, DirectML Guard & Push to `origin/main`
- **User Request:** Establish Mandatory Auto-Sync & Push Law in `STUDIO_CONSTITUTION.md`, `SKILL.md` (`< 8 KB`), and `PROJECT_MEMORY.md`; upgrade `launch-photocraft-mcp.bat` (auto-detect `MS-PhotoCraft.exe` else `PhotoCraft-Mobde3.exe`, `--mobde3`, `--ms`, `--vanilla`, `--no-panel`, escaped `^( ^)`, silent port-8080 server with duplicate check + log to `PhotoCraftData\logs\studio-panel.log`); create `launch-studio-silent.vbs` and Desktop shortcut `C:\Users\windows10\Desktop\MS PhotoCraft Studio.lnk`; guard `onnxruntime` for non-win32 in `requirements-studio.txt`; update `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, `graphify-out/`; audit secrets; `git commit` + `git push origin main`; live-test `launch-studio-silent.vbs`.
- **Jev Gate Provenance:** `jev-gate.ps1` → `JEV_GATE=ALLOW:router_verdict` (`EXIT=0`).
- **Status (`PASS`):**
  - Updated `STUDIO_CONSTITUTION.md` (§6), `skills/photocraft-studio/SKILL.md` (`6,080 B` < `8 KB`), `PROJECT_MEMORY.md` header, `requirements-studio.txt` (`onnxruntime>=1.18.0; sys_platform != "win32"`), `launch-photocraft-mcp.bat`, `launch-studio-silent.vbs`, and `PROJECT_MAP.md`.
  - Created Desktop shortcut `C:\Users\windows10\Desktop\MS PhotoCraft Studio.lnk` (`wscript.exe` → `launch-studio-silent.vbs`, icon `PhotoCraft-Mobde3.exe,0`).

---

## Turn 15 — Auto-Shutdown Background Watcher (`studio-watcher.ps1`), `AGENT_HANDOFF.md` & Live Verification
- **Jev Gate Provenance:** `jev-gate.ps1` → `JEV_GATE=ALLOW:router_verdict` (`EXIT=0`).
- **Changes Made (`E:` only, English-only internals):**
  - Created `scripts/studio-watcher.ps1`: starts PhotoCraft (`--control 7878`) and (if `-StartPanel 1` and port `8080` not already listening) starts `node.exe dist\server\index.js` hidden with logs in `PhotoCraftData/logs/studio-panel.log` (and `.err`), calls `Wait-Process` on the exact PhotoCraft PID, and on exit recursively stops **only** that spawned `node.exe` PID and its descendant `python.exe` (`mcp/server.py`) without touching any unrelated `node`/`python` processes.
  - Updated `launch-photocraft-mcp.bat` to invoke `scripts/studio-watcher.ps1` via hidden `powershell.exe` while preserving all flags (`--ms`, `--mobde3`, `--vanilla`, `--no-panel`, `--panel`), env vars, ACL locking, and port-8080 duplicate check.
  - Created `AGENT_HANDOFF.md` documenting commit `c6fb915` baseline, fork topology (`ms-photocraft-studio` active vs `theeng-expo-mostafa/photocraft` read-only Rust core reference), 17 MCP tools, 11 recipes, 16 palettes, 4 `.atn` sets, mandatory laws, and Next Exact Step.
  - Updated `PROJECT_MAP.md` and `PROJECT_MEMORY.md`.
- **Live E2E Test (`PASS`):**
  - Pre-test stale `studio-panel` (`PID 12120`) confirmed and stopped cleanly (`PRE_7878=False`, `PRE_8080=False`).
  - Started unrelated dummy `node.exe` (`PID 6620`, verified alive before close).
  - Launched `wscript.exe launch-studio-silent.vbs` → `UP_7878=True`, `UP_8080=True`, `PANEL_NODE_PID=8904`, `PANEL_CHILD_PY_COUNT=1` (`PID 7676`), `PhotoCraft-Mobde3` (`PID 1392`).
  - Closed PhotoCraft gracefully (`CLOSE_METHOD=GRACEFUL`) → **`PORT 7878 LISTEN=False`**, **`PORT 8080 LISTEN=False`**, **`PANEL_NODE_ALIVE=False`**, **`PANEL_CHILD_PY_ALIVE=False`**, **`DUMMY_NODE_ALIVE=True`** (unrelated Node untouched!).
  - Panel log confirmed: `[studio-watcher] PhotoCraft PID 1392 exited; stopped studio-panel PID 8904 and its child processes.`
  - `C:` isolation checks (`APPDATA`/`LOCALAPPDATA` `PhotoCraft`/`Photocraft`, `.photocraft`) all `False`.
  - Live silent test via `wscript.exe "E:\Programs\PhotoCraft-Mobde3\launch-studio-silent.vbs"`: `PhotoCraft-Mobde3` window opened (`MainWindowTitle=PhotoCraft`, `PID=9004`), `PORT 7878 LISTEN=True` (`PID=9004`), `PORT 8080 LISTEN=True` (`PID=8168`), `PhotoCraftData\logs\studio-panel.log` populated, `/api/health` returned `ok=True`, `toolCount=17`, `mode=live`, `rssMb=77.4`, and all 5 `C:` paths stayed `False`.
  - Hidden wrapper check, security audit, Graphify refresh, `git commit`, and `git push origin main` verified clean.

---

## Turn 16 — Native Desktop `MS Studio Panel` (`photocraft` branch `feat/ms-studio-panel`) & Cloud Windows Builder
- **Scope:** Implemented clean MIT/Apache-2.0 native right-hand dockable `MS Studio Panel` inside `Theeng-expo-Mostafa/photocraft` on branch `feat/ms-studio-panel` (`main` kept 100% untouched at `286535521`).
- **Delivered Commits (`origin/feat/ms-studio-panel`):**
  - `a4cd849e1` — `feat(ui-egui): add native MS Studio Panel with Arabic fonts, HTTP worker, and 4 tabs` (`crates/ui-egui/src/panels/ms_studio_panel.rs`, `arabic.rs`, `models.rs`, `http_worker.rs`, `ui_tabs.rs`, registered in `panels.rs`, `registry.rs`, `lib.rs`, `app.rs`, `app/frame.rs`, `region_versions.rs`, `theme.rs`, `menus/view_cmds/dispatch.rs`, `crates/ui-base/src/menu_catalog.rs`).
  - `835d90c02` — `ci(windows): add workflow_dispatch builder for MS-PhotoCraft.exe` (`.github/workflows/build-ms-photocraft.yml` targeting `windows-latest` 16 GB RAM, uploading `MS-PhotoCraft-win-x64` artifact with `MS-PhotoCraft.exe`, optional draft Release).
- **Verified Engineering Details:**
  - **Arabic UI Typography:** Discovers open-source Arabic font fallback from `CRAFT_FONT_STORE` → sibling `fonts/` → OS fallback in `theme.rs` + zero-dependency contextual Arabic presentation-forms shaper (`Lam-Alef` ligatures + mixed RTL/LTR reordering keeping URLs/numbers LTR). Standalone `rustc --test`: **`3 passed; 0 failed`**.
  - **Non-Blocking HTTP Worker:** Zero new Cargo dependencies (`std::net::TcpStream` + `std::sync::mpsc`) talking to `http://127.0.0.1:8080` and probing `127.0.0.1:7878` with clear Arabic offline notice if port `8080` is down.
  - **Live API Contract Verification:** Caught and fixed 5 mismatches against live `studio-panel` (`127.0.0.1:8080`, `76.2 MB` RSS) and `mcp/server.py`: `engine="local-studio"`, `run_recipe` `recipe_name`, `run_action` `atn_file`/`set_name`, `add_styled_text_layer` `font`/`weight`, and `/api/taste/learn` required `steps` array + default `brandProfile`/`projectSlug`.
  - **Rust Verification (2 GB RAM Safe Env):** `cargo fmt -p photocraft-ui-base -p photocraft-ui-egui -- --check` **PASS**; `cargo check -p photocraft-ui-egui -j 1` **PASS (0 errors, 0 warnings, `49.98s`)**.
  - **Clean Branding & Compatibility:** Zero Mobde3 / Arabian AI School logos or assets; `--control 7878`, `--control-token-file`, `portable.txt`, `CRAFT_FONT_STORE`, and `scripts/studio-watcher.ps1` lifecycle preserved 100%.
- **Next Exact Step:** Trigger `.github/workflows/build-ms-photocraft.yml` (`workflow_dispatch`) on `feat/ms-studio-panel`, download `MS-PhotoCraft.exe`, place in `E:\Programs\PhotoCraft-Mobde3\`, and verify live launch + auto-shutdown via `launch-studio-silent.vbs`.

## Automatic transport

Windows defaults to `PHOTOCRAFT_MODE=auto`. Use live TCP when 127.0.0.1:7878 responds within 250 ms, otherwise use the one-shot CLI (`PHOTOCRAFT_CLI`, then `photocraft-cli.exe`, then `.local-bin/bin/photocraft-cli` under `PHOTOCRAFT_ROOT`). Check `studio_preflight.runtime.effective_mode` and `cli_available`. Rust fork build branch: `feat/ms-studio-panel-audit-cli`.

---

## Turn 17 — Studio v2 Rust-First Backend, Hybrid Claude Agent SDK Harness, 22-Tool MCP & Offline-Safe Hybrid Memory
- **Branch:** `feat/rust-first-claude-harness` (uncommitted pending Windows CI artifact verification & review).
- **Removed Legacy Bloat (`studio-panel/`):**
  - Removed 12 legacy React/Vite/iframe files (`index.html`, `vite.config.ts`, `tsconfig.json`, `src/*`), `/photocraft/` iframe serving, `resolveWebRoot()`, `CLIENT_DIST_DIR`, and `buildFontsManifestText()`.
  - Removed 8 npm packages: `@opencode-ai/sdk`, `react`, `react-dom`, `lucide-react`, `@types/react`, `@types/react-dom`, `@vitejs/plugin-react`, `vite`.
- **Hybrid Agent Harness (`studio-panel/server/`):**
  - Installed `@anthropic-ai/claude-agent-sdk` (`^0.3.358`), `@anthropic-ai/sdk` (`^0.93.0`), `ai` (`^7.1.20`), `@ai-sdk/openai` (`^4.0.144`), `@ai-sdk/google` (`^4.0.149`), `@ai-sdk/anthropic` (`^4.0.128`), `@modelcontextprotocol/sdk` (`^1.32.3`), `zod` (`^4.6.7`).
  - `claudeHarness.ts`: 4 switchable profiles (`opencode-go` default with `glm-5.3` / `kimi-k3.1-pro` / `hy4-flash`, `opencode-console`, `openrouter`, `local-claude` with `settingSources: ["user","project","local"]`); always spreads `{ ...process.env, ...profileEnv }`, blanks `ANTHROPIC_API_KEY: ""` on proxy profiles, strips `/v1/messages` from `ANTHROPIC_BASE_URL`, enforces `maxTurns=16` & `maxBudgetUsd=0.75`. Graphic designer sandbox loads `studio-brain/DESIGNER_AGENT.md`, disallows `["Bash","Edit","Write","NotebookEdit"]`, mounts `photocraft` (`stdio`) + external `stdio`/`http` MCPs + `PHOTOCRAFT_ROOT/plugins/`, defines native `haiku` subagents (`canvas-ops`, `assets-hunter`, `qa-auditor`), and attaches `PreToolUse` / `PostToolUse` / `Stop` hooks (fixed `stripMcpPrefix` regex).
  - `vercelSubagents.ts`: in-process `createSdkMcpServer({ name: "vercel-subagents" })` wrapping `vercel_fast_router`, `vercel_vision_forensics`, and `vercel_qa_reviewer` (`ai` v7, retry cap `<= 2`, `Jev` / OpenRouter free / Gemini Flash Lite / Helium).
  - `secretsStore.ts`: loopback-only masked GET / allowlisted POST writing solely to `PhotoCraftData/.env.local` (newline-injection safe, `0600` on POSIX).
  - `mcpManager.ts`, `pluginsManager.ts`, `assetsFallback.ts`, `chatEngine.ts`, `index.ts`: lean Express 5 backend on `127.0.0.1:8080` with minimal JSON `GET /`.
  - Updated `launch-photocraft-mcp.bat` (creates `plugins\`), `scripts/studio-watcher.ps1` (`PHOTOCRAFT_MODE=auto`, `STUDIO_PANEL_HOST=127.0.0.1`, `STUDIO_PANEL_PORT=8080`), and `studio-panel/mcp.servers.json`.
- **Rust Panel v2 Contract Fixes (`photocraft` `3f7b780c2f`):**
  - `GET /api/brain`: returns `projects: string[]` matching Rust `Vec<String>` (detailed entries moved to `projectDetails`).
  - `POST /api/chat`: returns `preflightSummary` as a `string` matching Rust `preflightSummary.as_str()` (structured object kept in `preflight`).
  - `POST /api/mcp/servers`: supports both full upsert (`stdio`/`http`) and partial `{ id, enabled }` checkbox toggle; protects built-in `photocraft` from deletion.
- **MCP & Studio Brain Expansion (`mcp/` + `studio-brain/`):**
  - Added `studio-brain/DESIGNER_AGENT.md` and `studio-brain/hybrid_memory.py` (local-cache-only `fastembed`, SQLite FTS5 + TF-IDF fallback, lightweight PIL visual signature `18.17 ms`).
  - Added `mcp/studio_extensions.py` & updated `mcp/server.py` to **22 tools** (`search_free_assets`, `insert_asset_layer`, `remove_masked_object`, `match_reference_memory`, `build_carousel_deck`; `init_design_project` now scaffolds `01_Assets_Materials`, `02_Reference`, `03_Brand_Logo`, `04_Exports`).
- **Verification Results:**
  - `studio-panel`: `npm run typecheck` **PASS**, `npm run build` **PASS**, `npm test` **14/14 PASS** (`0` failed); live E2E connected **22 tools**, `rssMb: 85.7`, `recipes: 11`, `actions: 4`, `brands: 16`, `fonts: 7`, `projectsIsStringArray: true`, `hasOpencode: false`.
  - `mcp/` + `studio-brain/`: `python3 -W error::DeprecationWarning -m unittest mcp/tests/test_studio_tools.py -v` **5/5 PASS** in `0.466s` (`visual_signature_ms=18.17`, `peak_rss_mb=16.5`). Combined Peak RSS ≈ `102 MB` (`<< 1.2 GB`).

---
name: photocraft-studio
description: Drive PhotoCraft 0.24.6 (PHOTOCRAFT_MODE=auto: live TCP 127.0.0.1:7878 or headless CLI) through photocraft-mcp (22 tools) and the Rust-first Claude Agent SDK + Vercel AI SDK backend (127.0.0.1:8080). Supports studio_preflight, Arabic RTL typography, offline-safe hybrid memory, free asset sourcing, object removal, and 11 layered recipes.
---

# PhotoCraft Studio Skill (Scoped — `ms-photocraft-studio`)

> **Constitution:** Always follow [`../../STUDIO_CONSTITUTION.md`](../../STUDIO_CONSTITUTION.md) and [`../../studio-brain/DESIGNER_AGENT.md`](../../studio-brain/DESIGNER_AGENT.md).

## Language & Size Rule
- **Owner replies:** Clear Arabic / Egyptian Arabic.
- **Internal files/code/MCP/logs:** **English only** (`SKILL.md` strictly `< 8 KB`).
- **Canvas text:** Arabic RTL supported (`direction: "rtl"`, `language: "ar"`).

## Guardrails
- **Windows (`E:\Programs\PhotoCraft-Mobde3\`):** Zero writes to `C:`; keep `portable.txt`; never overwrite `mobde3/mobde3_photo_helper.py` (use `PHOTOCRAFT_MOBDE3_HELPER`, rollback via `--vanilla`).
- **Linux/Docker (2 GB RAM safe):** Peak RSS `< 1.2 GB`; never import `torch`/`tensorflow`/`jax`; never run `cargo build --release -p photocraft` locally (use GitHub Actions).
- **Secrets:** Never print or commit `control.token`, `.env.local`, or `*higgsfield*.json`. Secrets live only in `PhotoCraftData/.env.local`.

## 22 MCP Tools (`photocraft-mcp`)
1. `studio_preflight(task, project_slug="", include_commands_filter="")` — **Mandatory Step #1.** Runtime mode/connectivity/RSS, top hybrid memory hits, `lessons_log.md`, `DESIGN.md`, and dynamic registries.
2. `get_state()` — Session, canvas size, layer tree, `CRAFT_FONT_STORE` summary.
3. `get_preview(output_path, mode="canvas", include_base64=false)` — Composite PNG (scoped `app.save` in live mode; `doc.render` headless) or `mode="ui"`.
4. `open_file(path)` / 5. `save_document(path)` — Open/save editable `.psd`/`.psb`/`.pcraft`.
6. `search_fonts(query, source="all")` — Local `CRAFT_FONT_STORE` + Arabic-priority Google Fonts.
7. `install_font(font_name, weights=["Regular","Bold"], target="custom")` — Validated TTF/OTF download into `fonts/custom/`.
8. `add_styled_text_layer(...)` — `type.create` -> `type.setStyle` (auto RTL) -> `stroke` & `dropShadow` + safe zones (`ig_3_4`, `ig_4_5`, `reel_9_16`, `yt_16_9`).
9. `photocraft_list_commands(filter, limit=80, refresh=false)` — Search 1,065 engine commands.
10. `photocraft_call(method, params={})` — Execute any engine command or verified protocol method.
11. `run_action(atn_file="", action_name="", set_name="", replace=false, list_only=false)` — Load/play `.atn` via base64 `actions.load`.
12. `run_recipe(recipe_name, params={})` — Run any of 11 recipes in `studio-brain/learned_recipes.json`.
13. `save_learned_recipe(name, steps, notes="", description="", defaults={})` — Atomically save recipe and auto-index into hybrid memory.
14. `init_design_project(slug, title, platform="ig_3_4", brand_profile="dark_emerald_neon", design_md_content="")` — Scaffold `projects/<slug>/` with `01_Assets_Materials`, `02_Reference`, `03_Brand_Logo`, `04_Exports`.
15. `sync_project_memory(slug, summary, design_md_update="", layers_snapshot=[], run_graphify=true)` — Sync docs, `project_state.yaml`, and Graphify.
16. `analyze_reference_image(image_path, n_colors=5, run_ocr=true, ocr_langs="ara+eng")` — KMeans `60/30/10` HEX + Tesseract `ara+eng` OCR coords.
17. `memory_search_and_learn(action, query_or_entry, top_k=5, ...)` — Offline-Safe Hybrid Memory (`studio-brain/hybrid_memory.py`: local-cache-only `fastembed`, SQLite FTS5 + TF-IDF fallback, PIL visual signature).
18. `search_free_assets(query, category, source, limit)` — Keyless Iconify & Openverse + optional Pexels & Pixabay (keys from `PhotoCraftData/.env.local`).
19. `insert_asset_layer(url_or_path, layer_name, auto_cutout=false)` — Safe sanitized download to `assets_library/`, layer insert, optional offline IS-Net cutout.
20. `remove_masked_object(image_path=null, mask_path=null, mode="auto")` — `lama_fp32.onnx` (`onnxruntime`/DirectML) with OpenCV/PIL fast-inpaint fallback.
21. `match_reference_memory(image_path_or_b64, top_k=3)` — Offline visual signature match returning top past recipes/references.
22. `build_carousel_deck(...)` — Multi-slide brand-consistent carousel manifest (safe zones, `60/30/10`, 1-2 fonts, RTL, Grid Anchors).

## Standard Workflow
1. **Call `studio_preflight(task, project_slug)` FIRST** (enforced by `PreToolUse` hook).
2. Entry mode: Brief Handoff / 8-Axis Reference Forensics (+ 3-point Anti-Copy) / From-Zero.
3. Build non-destructively (11 recipes, 4 `.atn` sets, `edit.undo` to revert).
4. Verify visually with `get_preview()` (enforced by `Stop` hook on multi-step edits).
5. Save validated sequences via `save_learned_recipe()` and sync memory via `sync_project_memory()`.

## Rust-First Backend & Hybrid Harness (`studio-panel/` v2.0)
- Lean Express 5/TS backend on `http://127.0.0.1:8080` serving the native 5-tab Rust `MS Studio Panel` (legacy React/Vite UI, `/photocraft/` iframe, and `@opencode-ai/sdk` removed).
- **Main Brain (`@anthropic-ai/claude-agent-sdk`):** 4 switchable profiles — `opencode-go` (**default**: `glm-5.3` / `kimi-k3.1-pro` / `hy4-flash`), `opencode-console`, `openrouter`, `local-claude` (`settingSources: ["user","project","local"]`). Always spreads `{ ...process.env, ...profileEnv }`, blanks `ANTHROPIC_API_KEY=""` on proxies, never appends `/v1/messages`.
- **Designer Sandbox:** `disallowedTools: ["Bash","Edit","Write","NotebookEdit"]`, permanently mounts `photocraft` (`stdio`) + `PhotoCraftData/external-mcp-servers.json` (`stdio`/`http`) + `PHOTOCRAFT_ROOT/plugins/`.
- **Hybrid Subagents:** Native Claude `haiku` subagents (`canvas-ops`, `assets-hunter`, `qa-auditor`) + in-process `createSdkMcpServer("vercel-subagents")` (`vercel_fast_router`, `vercel_vision_forensics`, `vercel_qa_reviewer`; `ai` v7, retry cap `<= 2`, `Jev` / OpenRouter free / Gemini Flash Lite / Helium).
- **Secrets API:** Loopback-only `GET /api/settings/secrets` (masked) & `POST` -> `PhotoCraftData/.env.local`.

## Automatic Transport & Quirks (`0.24.6`)
- `PHOTOCRAFT_MODE=auto` probes `127.0.0.1:7878` (250 ms), else uses `photocraft-cli` (`serve --no-gpu --automation-read-root ... --automation-write-root ...`). Check `studio_preflight.runtime.effective_mode` and `cli_available`.
- `file.export.quickExport` & `file.saveACopy` disabled in automation mode; use `get_preview()`.
- `Frequency-Separation.atn` requires `set_name="FS"` for `FS8-Auto`.
- `stroke`/`dropShadow` are separate `layer.layerStyle.*` commands.
- **Phase 3 QA, Research & Actions (27 MCP tools):** Use `studio_get_instructions`, `save_checkpoint` (before edits), `detect_overlaps`, `snap_to_safe_area`, `fit_text_to_box`, `scripts/validate_brand_consistency.py`, `@research-scout` (preflight-gated), and 16 verified `.atn` files (`MANIFEST.json`).
- References: `references/commands-reference.md` | `references/reference-to-layers.md` | `references/photoshop-workflows.md` | `references/research-qa.md`.

# Graph Report - PhotoCraft-Mobde3  (2026-12-26)

## Corpus Check
- 30 files · ~50,361 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 20 file(s) not represented in the graph (top: .ttf 7, (none) 6, .atn 4)
- WARNING: 20 of 76 files seen (26%) have no supported extractor and are missing from this graph entirely. It may look complete while representing only part of the codebase.

## Summary
- 506 nodes · 1042 edges · 14 communities (13 shown, 1 thin omitted)
- Extraction: 96% EXTRACTED · 4% INFERRED · 0% AMBIGUOUS · INFERRED: 37 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `c6fb9151`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- ms-photocraft-studio
- mobde3_custom_helper.py
- setup-remote-linux.sh
- index.ts
- server.py
- serve-web.py
- package.json
- App.tsx
- studio-operator.yaml
- with
- build-rust-release.yml
- compilerOptions
- compilerOptions

## God Nodes (most connected - your core abstractions)
1. `Failure` - 34 edges
2. `_n8n_dispatch()` - 14 edges
3. `_gemini_dispatch()` - 14 edges
4. `_comfyui_dispatch()` - 14 edges
5. `progress()` - 13 edges
6. `load_config()` - 13 edges
7. `hf_edit_higgsfield()` - 13 edges
8. `compilerOptions` - 13 edges
9. `images_search()` - 12 edges
10. `compilerOptions` - 12 edges

## Surprising Connections (you probably didn't know these)
- `SaveTasteDialogProps` --references--> `BrandProfileItem`  [EXTRACTED]
  studio-panel/src/components/SettingsDialog.tsx → studio-panel/src/types.ts
- `serveFontsManifest()` --calls--> `buildFontsManifestText()`  [EXTRACTED]
  studio-panel/server/index.ts → studio-panel/server/brainReader.ts
- `readProjectDesignMd()` --calls--> `ensureInsideRoot()`  [EXTRACTED]
  studio-panel/server/brainReader.ts → studio-panel/server/paths.ts
- `readProjectDesignMd()` --calls--> `sanitizeSlug()`  [EXTRACTED]
  studio-panel/server/brainReader.ts → studio-panel/server/paths.ts
- `writeProjectDesignMd()` --calls--> `ensureInsideRoot()`  [EXTRACTED]
  studio-panel/server/brainReader.ts → studio-panel/server/paths.ts

## Import Cycles
- None detected.

## Communities (14 total, 1 thin omitted)

### Community 0 - "ms-photocraft-studio"
Cohesion: 0.11
Nodes (18): context, dockerfile, CRAFT_FONT_STORE, PHOTOCRAFT_CLI, PHOTOCRAFT_MODE, PHOTOCRAFT_ROOT, PHOTOCRAFT_WEB_DIR, PHOTOCRAFT_WEB_PORT (+10 more)

### Community 1 - "mobde3_custom_helper.py"
Cohesion: 0.06
Nodes (74): _assets_root(), attribution_text(), auth_meta(), background_remove(), cache_thumb(), _comfyui_dispatch(), _default_comfy_workflow(), _default_config() (+66 more)

### Community 2 - "setup-remote-linux.sh"
Cohesion: 0.33
Nodes (6): check_py_mod(), CRAFT_FONT_STORE, PHOTOCRAFT_CLI, PHOTOCRAFT_MODE, PHOTOCRAFT_ROOT, setup-remote-linux.sh script

### Community 3 - "index.ts"
Cohesion: 0.05
Nodes (64): ActionFileSummary, BrandProfileSummary, buildFontsManifestText(), FontFileSummary, listActionFiles(), listBrandProfiles(), listLocalFonts(), listProjects() (+56 more)

### Community 4 - "server.py"
Cohesion: 0.06
Nodes (58): atomic_write_json(), _color_saturation(), compute_safe_zone_box(), compute_safe_zone_info(), ControlClient, _embed_texts(), ensure_inside_root(), _format_yaml_value() (+50 more)

### Community 5 - "serve-web.py"
Cohesion: 0.13
Nodes (5): _build_fonts_manifest(), main(), _resolve_web_root(), WasmHandler, main()

### Community 6 - "package.json"
Cohesion: 0.05
Nodes (51): ai, @ai-sdk/anthropic, @ai-sdk/google, @ai-sdk/openai, express, @modelcontextprotocol/sdk, @opencode-ai/sdk, react-dom (+43 more)

### Community 7 - "App.tsx"
Cohesion: 0.13
Nodes (32): lucide-react, react, api, App(), readFileAsBase64(), AgentChatPanel(), AgentChatPanelProps, triggerDownload() (+24 more)

### Community 8 - "studio-operator.yaml"
Cohesion: 0.18
Nodes (10): control_endpoint, language, canvas_text, internal_artifacts, user_output, mcp_server, name, role (+2 more)

### Community 9 - "with"
Cohesion: 0.06
Nodes (31): name, runs-on, steps, strategy, timeout-minutes, CARGO_TERM_COLOR, ext, label (+23 more)

### Community 11 - "build-rust-release.yml"
Cohesion: 0.08
Nodes (25): concurrency, cancel-in-progress, group, default, description, required, type, crate_name (+17 more)

### Community 12 - "compilerOptions"
Cohesion: 0.13
Nodes (14): compilerOptions, esModuleInterop, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+6 more)

### Community 13 - "compilerOptions"
Cohesion: 0.14
Nodes (13): compilerOptions, esModuleInterop, lib, module, moduleResolution, outDir, resolveJsonModule, rootDir (+5 more)

## Knowledge Gaps
- **4 isolated node(s):** `PHOTOCRAFT_ROOT`, `CRAFT_FONT_STORE`, `PHOTOCRAFT_MODE`, `PHOTOCRAFT_CLI`
  These have ≤1 connection - possible missing edges. (Counts symbols only; 173 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `lucide-react` connect `App.tsx` to `package.json`?**
  _High betweenness centrality (0.021) - this node is a cross-community bridge._
- **What connects `PHOTOCRAFT_ROOT`, `CRAFT_FONT_STORE`, `PHOTOCRAFT_MODE` to the rest of the system?**
  _4 weakly-connected nodes found - possible missing edges._
- **Should `ms-photocraft-studio` be split into smaller, more focused modules?**
  _Cohesion score 0.10526315789473684 - nodes in this community are weakly interconnected._
- **Why does `react` connect `App.tsx` to `package.json`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **Should `mobde3_custom_helper.py` be split into smaller, more focused modules?**
  _Cohesion score 0.06395960446034084 - nodes in this community are weakly interconnected._
- **Why does `zod` connect `package.json` to `index.ts`?**
  _High betweenness centrality (0.016) - this node is a cross-community bridge._
- **Should `index.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05128205128205128 - nodes in this community are weakly interconnected._
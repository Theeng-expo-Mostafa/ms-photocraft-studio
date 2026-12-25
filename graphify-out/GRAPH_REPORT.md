# Graph Report - PhotoCraft-Mobde3  (2026-12-25)

## Corpus Check
- 10 files · ~30,655 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 17 file(s) not represented in the graph (top: .ttf 7, (none) 5, .atn 4)

## Summary
- 216 nodes · 566 edges · 16 communities (15 shown, 1 thin omitted)
- Extraction: 93% EXTRACTED · 7% INFERRED · 0% AMBIGUOUS · INFERRED: 40 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- ms-photocraft-studio
- mobde3_custom_helper.py
- setup-remote-linux.sh
- login_page
- server.py
- serve-web.py
- tool_sync_project_memory
- progress
- studio-operator.yaml
- atomic_write_json
- Any
- progress
- _comfyui_dispatch
- _comfyui_dispatch
- Failure
- json

## God Nodes (most connected - your core abstractions)
1. `Failure` - 34 edges
2. `_n8n_dispatch()` - 14 edges
3. `_gemini_dispatch()` - 14 edges
4. `_comfyui_dispatch()` - 14 edges
5. `progress()` - 13 edges
6. `load_config()` - 13 edges
7. `hf_edit_higgsfield()` - 13 edges
8. `images_search()` - 12 edges
9. `get_secret()` - 11 edges
10. `hf_login()` - 11 edges

## Surprising Connections (you probably didn't know these)
- `hf_login()` --calls--> `emit()`  [EXTRACTED]
  custom/mobde3_custom_helper.py → custom/mobde3_custom_helper.py  _Bridges community 1 → community 17_
- `progress()` --calls--> `emit()`  [EXTRACTED]
  custom/mobde3_custom_helper.py → custom/mobde3_custom_helper.py  _Bridges community 1 → community 7_
- `background_remove()` --calls--> `progress()`  [EXTRACTED]
  custom/mobde3_custom_helper.py → custom/mobde3_custom_helper.py  _Bridges community 7 → community 14_
- `_comfyui_dispatch()` --calls--> `progress()`  [EXTRACTED]
  custom/mobde3_custom_helper.py → custom/mobde3_custom_helper.py  _Bridges community 7 → community 16_
- `_gemini_dispatch()` --calls--> `progress()`  [EXTRACTED]
  custom/mobde3_custom_helper.py → custom/mobde3_custom_helper.py  _Bridges community 7 → community 15_

## Import Cycles
- None detected.

## Communities (16 total, 1 thin omitted)

### Community 0 - "ms-photocraft-studio"
Cohesion: 0.11
Nodes (17): context, dockerfile, CRAFT_FONT_STORE, PHOTOCRAFT_CLI, PHOTOCRAFT_MODE, PHOTOCRAFT_ROOT, PHOTOCRAFT_WEB_DIR, PHOTOCRAFT_WEB_PORT (+9 more)

### Community 1 - "mobde3_custom_helper.py"
Cohesion: 0.12
Nodes (10): emit(), hf_balance(), hf_check(), iconify(), images_search(), thumb(), local_assets_search(), main() (+2 more)

### Community 2 - "setup-remote-linux.sh"
Cohesion: 0.33
Nodes (6): check_py_mod(), CRAFT_FONT_STORE, PHOTOCRAFT_CLI, PHOTOCRAFT_MODE, PHOTOCRAFT_ROOT, setup-remote-linux.sh script

### Community 4 - "server.py"
Cohesion: 0.22
Nodes (10): compute_safe_zone_box(), compute_safe_zone_info(), has_arabic(), list_local_font_files(), normalize_weight_name(), tool_add_styled_text_layer(), tool_get_state(), tool_install_font() (+2 more)

### Community 5 - "serve-web.py"
Cohesion: 0.15
Nodes (3): main(), WasmHandler, main()

### Community 6 - "tool_sync_project_memory"
Cohesion: 0.26
Nodes (10): _load_brand_profiles(), _read_simple_yaml_meta(), _render_project_map(), _resolve_graphify_cmd(), _resolve_headless_cli(), _run_project_graphify(), _scan_project_files(), tool_init_design_project() (+2 more)

### Community 7 - "progress"
Cohesion: 0.31
Nodes (9): find(), from_text(), job_of(), parse_json(), progress(), tool_failure(), upload(), wait_result() (+1 more)

### Community 8 - "studio-operator.yaml"
Cohesion: 0.18
Nodes (10): control_endpoint, language, canvas_text, internal_artifacts, user_output, mcp_server, name, role (+2 more)

### Community 9 - "atomic_write_json"
Cohesion: 0.22
Nodes (5): atomic_write_json(), load_recipes(), substitute_vars(), tool_run_recipe(), tool_save_learned_recipe()

### Community 10 - "Any"
Cohesion: 0.23
Nodes (9): ControlClient, ensure_inside_root(), read_control_token(), tool_get_preview(), tool_list_commands(), tool_open_file(), tool_photocraft_call(), tool_run_action() (+1 more)

### Community 14 - "progress"
Cohesion: 0.16
Nodes (17): _assets_root(), attribution_text(), background_remove(), cache_thumb(), fetch(), _file_url_to_path(), images_download(), _input_spatial_size() (+9 more)

### Community 15 - "_comfyui_dispatch"
Cohesion: 0.22
Nodes (15): flatten(), _gemini_dispatch(), hf_edit(), hf_edit_higgsfield(), hf_generate(), hf_generate_higgsfield(), img_to_png_bytes(), _n8n_dispatch() (+7 more)

### Community 16 - "_comfyui_dispatch"
Cohesion: 0.24
Nodes (10): _comfyui_dispatch(), _default_comfy_workflow(), _default_config(), get_first_secret(), get_secret(), load_config(), _load_env_local(), _parse_env_file() (+2 more)

### Community 17 - "Failure"
Cohesion: 0.28
Nodes (11): auth_meta(), Failure, hf_login(), load_login(), login_path(), Mcp, net(), refresh() (+3 more)

### Community 18 - "json"
Cohesion: 0.48
Nodes (6): _format_yaml_value(), handle_message(), log(), main(), send_json(), _write_project_state_yaml()

## Knowledge Gaps
- **4 isolated node(s):** `PHOTOCRAFT_ROOT`, `CRAFT_FONT_STORE`, `PHOTOCRAFT_MODE`, `PHOTOCRAFT_CLI`
  These have ≤1 connection - possible missing edges. (Counts symbols only; 56 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Failure` connect `Failure` to `mobde3_custom_helper.py`, `progress`, `progress`, `_comfyui_dispatch`, `_comfyui_dispatch`?**
  _High betweenness centrality (0.031) - this node is a cross-community bridge._
- **What connects `PHOTOCRAFT_ROOT`, `CRAFT_FONT_STORE`, `PHOTOCRAFT_MODE` to the rest of the system?**
  _4 weakly-connected nodes found - possible missing edges._
- **Should `ms-photocraft-studio` be split into smaller, more focused modules?**
  _Cohesion score 0.1111111111111111 - nodes in this community are weakly interconnected._
- **Why does `ControlClient` connect `Any` to `server.py`?**
  _High betweenness centrality (0.027) - this node is a cross-community bridge._
- **Should `mobde3_custom_helper.py` be split into smaller, more focused modules?**
  _Cohesion score 0.11688311688311688 - nodes in this community are weakly interconnected._
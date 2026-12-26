# Phase 3 research and decision record

Branch `002-research-scout-qa-atn` | Governance a025ad2 + harness 32d0f3a6 | Merge 12821c1

## Local evidence

- PLAN.md Phase 3 and .specify/memory/constitution.md I–V govern this increment. STUDIO_CONSTITUTION.md requires preflight, visual review and isolated storage. AGENT_HANDOFF.md describes the Rust-first split. Windows verification remains Phase 4. No Rust edits or automatic publication.
- mcp/server.py TOOLS and HANDLERS expose the following baseline. Freeze names, input defaults and successful responses before extension.
  - Canvas: get_state, get_preview, search_fonts, install_font, add_styled_text_layer, photocraft_list_commands, photocraft_call, open_file, save_document.
  - Workflow: run_action, run_recipe, save_learned_recipe, init_design_project, sync_project_memory, studio_preflight.
  - Intelligence: analyze_reference_image, memory_search_and_learn, search_free_assets, insert_asset_layer, remove_masked_object, match_reference_memory, build_carousel_deck.
- tool_studio_preflight (2251) accepts task, project_slug and include_commands_filter. It reports runtime, memory_hits, lessons_summary, project_context and capabilities including flat action filenames and recipe names. No authoritative gap flag. Inspect local results in a trusted service. PHOTOCRAFT_MODE defaults to auto on Windows and live elsewhere. Auto probes 127.0.0.1:7878 then falls back to one-shot CLI. Never assume continuity between CLI calls.
- tool_run_action (1031) prefers ACTIONS_DIR for bare names, permits root-contained alternatives, base64 loads via actions.load, then actions.list and optional actions.play with set/index resolution. Even list-only with a file loads it. Listing failure can be nested inside success. Keep untrusted bytes out of the root loader. save_document calls app.save for .pcraft/.psd/.psb and can report zero bytes. Checkpoint must verify a separate copy.
- handle_message (2750) uses JSON text in content, isError false for normal returns even on domain failure, true with ok false and error on exceptions. Unknown tools use JSON-RPC -32601. Normalize known failures centrally.
- studio-panel/server/claudeHarness.ts buildClaudeQueryOptions merges external servers with vercel-subagents and wildcard MCP permissions plus Agent. buildNativeSubagents defines roles. stripMcpPrefix (239) accepts hyphens but discards server identity. PreToolUse guards paths and edits. PostToolUse currently sets flags based on names and logs args. Stop blocks once after two edits without preview. Require trusted identity, successful results and a fresh preview.
- studio-panel/server/vercelSubagents.ts createVercelSubagentsMcpServer wraps vercel_fast_router, vercel_vision_forensics and vercel_qa_reviewer with createSdkMcpServer, Zod and JSON text. Retry cap 2. Keep SDK tools outside Python count.
- studio-panel/server/index.ts POST /api/mcp/call defaults serverId to photocraft and args to {} and forwards mcp.callTool. Contract suite is studio-panel/tests/harness.test.ts (14 cases), not server/tests. Cross-checked [Rust models](https://github.com/Theeng-expo-Mostafa/photocraft/blob/3f7b780c2f/crates/ui-egui/src/panels/ms_studio_panel/models.rs) and sibling http_worker.rs via GitHub contents API. Preserve health, project strings, chat strings, MCP and project routes. No desktop client migration.
- studio-brain/DESIGNER_AGENT.md sections 2–7 define eight axes, three adaptations, shared grade and anchor rules. brand_profiles.json v2 profiles include canvas_background, primary_text, secondary_text, accent. learned_recipes.json v2 recipes store steps/defaults. tool_save_learned_recipe replaces by name, atomically writes then indexes recipe:<name>. hybrid_memory.py HybridMemoryEngine uses SQLite unique key_slug, FTS5, TF-IDF and optional local vectors. Add provenance explicitly and reconcile interrupted writes through _memory_reindex_brain.
- skills/photocraft-studio/SKILL.md measures 6,793 bytes. Strict ceiling permits 1,398 additional bytes. ATTRIBUTION.md describes upstream corpus/atn, while studio-brain/actions has four flat files and README.md. The four hashes match upstream after Bjango space normalization.

## External evidence

GitHub repository pages, recursive HEAD trees, license metadata and pinned raw bytes. Links pin tree revisions. Sizes below are bytes. License scope must be checked again if revisions change.
- [adobe/skills](https://github.com/adobe/skills/tree/0617824691fde1fc7c63556f0858fffb1afbc51d) — Apache-2.0, LICENSE
- [higgsfield-ai/skills](https://github.com/higgsfield-ai/skills/tree/27000402070db19d958789d05b3b52b6f4718d7c) — MIT, LICENSE
- [alisaitteke/photoshop-mcp](https://github.com/alisaitteke/photoshop-mcp/tree/75c0f416216f726247b2213723fc29430b91b19f) — MIT, LICENSE
- [francisanderson/photoshop-mcp](https://github.com/francisanderson/photoshop-mcp/tree/8481d7bf00502489c53fac753d9d2abfa2113d8e) — MIT, LICENSE
- [Immersive-Media-Technologies/photoshop-mcp-imt](https://github.com/Immersive-Media-Technologies/photoshop-mcp-imt/tree/fb6f5ba40e0f0acb6419fd922918f7b550ace2e8) — Apache-2.0, LICENSE
- [mikechambers/adb-mcp](https://github.com/mikechambers/adb-mcp/tree/afe5d09cdbdd4cc60434dce6b3f46fdafe15a21c) — MIT, LICENSE.md
- [storytold/photocraft](https://github.com/storytold/photocraft/tree/3f0f2be1e4a9a596791a318ee94b9f6b81182415) — MIT OR Apache-2.0, LICENSE-MIT and LICENSE-APACHE
- [sbaril/Photoshop-Scripts](https://github.com/sbaril/Photoshop-Scripts/tree/622493c9c617c9d2ff38500e8e512c0ad421eed9) — MIT, LICENSE
- [bjango/Bjango-Actions](https://github.com/bjango/Bjango-Actions/tree/0fdc790b4931fd36816e6056dd84c2aa0d3ff054) — BSD three-clause terms, Help/License.md
- [BKWLD/photoshop-actions](https://github.com/BKWLD/photoshop-actions/tree/d1a5d24e02bf23f78659106473ef7d8c747bea00) — MIT, LICENSE
- [damsmcfly/photoshop-cleaner-trimmer](https://github.com/damsmcfly/photoshop-cleaner-trimmer/tree/fd3814df2a625ed7a015633eb91d8fe2f5bbe9a0) — Unlicense, LICENSE
- [overbyte/photoshop-gif-creator-script](https://github.com/overbyte/photoshop-gif-creator-script/tree/9fb78e8c09a21678afc84ccb31a435bd242894df) — MIT, LICENSE
- [uclagamelab/AlphaUtilityAdditions](https://github.com/uclagamelab/AlphaUtilityAdditions/tree/7bdae950a7db4c6c2224bcaf08f4c17ec18958cb) — BSD-2-Clause, LICENSE
- [mrijk/atntools](https://github.com/mrijk/atntools/tree/529db30b631f32bc7970121af0393853c2154fa0) — MIT, LICENSE

### Reference interfaces

- adobe plugins/creative-cloud/adobe-for-creativity/skills/adobe-stock-search-and-license/SKILL.md separates discovery from licensing. higgsfield-ai higgsfield-brandkit/SKILL.md v0.14.0 describes brand context. alisaitteke skills/photoshop-recipes/SKILL.md routes requests to recipes. Treat these as design references only. No bundled scripts, stock purchases or credential flows.
- francisanderson server.js lines 609, 698, 1065, 1574 accept optional document:string throughout. fit_text_to_box requires layerName:string, maxWidth and maxHeight positive numbers, minFontSize positive default 8. detect_overlaps accepts optional ignoreLayers:string[]. snap_to_safe_area requires layerName and nonnegative safeMargin default 90. save_checkpoint requires name:string. Replace name ambiguity and symmetric margins with stable IDs and platform boxes.
- mikechambers mcp/ps-mcp.py:1515 registers config://get_instructions as a no-argument resource returning str. Expose a bounded tool locally. IMT src/errors/envelope.ts PhotoshopErrorEnvelope has optional suggested_next_tool and suggested_args. Require a nullable local tool hint and omit arbitrary suggested arguments.
- storytold crates/engine/tests/it/corpus_atn.rs is parser evidence. Exclude unrelated crates/engine/tests/fixtures/atn/v12-commands.atn (404 bytes). Parser coverage cannot establish playback safety.

### Pinned action inventory

16 files, 838,476 bytes. SHA-256 computed over downloaded bytes after checking tree sizes. Owner maps to the pinned repository above.

Owner | Exact upstream path | Bytes | SHA-256
---|---|---:|---
BKWLD|Save layers for web.atn|3797|8f550c2b77d6ba8348c23092bb2d6df7fd27195c3f6218f7fa27feccf7516e74
bjango|Bjango Actions.atn|29960|3401a0d51699c8c9b19b3b228078ed7adc21385250b6bf23c1b5ea57662cd19f
bjango|Bjango Adjustment Actions.atn|2753|b240cd0aa441071fbdba2898f3f6c72f1e1be2117a8c80f673d937ecae65510c
bjango|Bjango Scale Actions.atn|17573|f35e6109187fcab10a08d64a5eb58e147678643d4bd3225c43e6d80e00499da5
damsmcfly|Trimmer.atn|8711|418ec00d0c732c70d328f271cb79823af850514a746c8ff78df95e230522449e
mrijk|test.atn|940|6421c4001e6fc0f3593f55a523c5ec973eff56521cfeb2943c45a2e79ec584bf
overbyte|BannerActions.atn|1951|3d6b254532ec231f26145d62ecde018bab3ac7ba6c2380304e875158d787e689
sbaril|Actions/Dimension-v01.atn|7469|057374895b523bc1b9bf1f7a7b4fcd1bf4e66467fd783d8dc667a9a15b8939fe
sbaril|Actions/Firefly-Actions.atn|48944|9b8ae4c7f0ebf103f9f45f1c051dffdfb67fc9c083d291be9c29b740023d85f2
sbaril|Actions/Frequency-Separation.atn|5022|56ea2003be73018b81dfee524e0a5bc3c31b5b110045430793e2dd03406e66a3
sbaril|Actions/Generative-Upscale-Bypass-4096px-Limit/Generative-Upscale-Bypass-4096px-Limit.atn|324395|7e1dd8db08e98b74020fd61bc20cfecb25100062a723c4367de4eaa903ea1e29
sbaril|Actions/Generative-Upscale-Bypass-4096px-Limit/Generative-Upscale-Bypass-4K-Limit-Topaz.atn|362631|46f372beac54a565cf7dde30afe9c2a247c43a991635823c68b91e378c863b61
sbaril|Actions/Harmonize-Enhancement.atn|12548|1fed6e67ce15623d02e543aeffb76c2c14165eecfb4e363611a6e0ec3982d592
sbaril|Actions/Photo-v01.atn|4366|76a2704d6cc2269293e1aa221724fd769b0e77b5c8731777d7f06991f8c85366
sbaril|Actions/Quick-Object-Extraction.atn|3688|9b47dec313d23b342b668a85ac3d10fef953bc0c7c50d980de3025b6d861c12e
uclagamelab|AlphaUtilityAdditions.atn|3728|8b778f618f0219e18a1bf3994561c1d428acba42c4b3fc499bf8a7e334483d9a

## Threat model and decisions

A compromised maintainer, hostile document, forged session or redirected request could leak briefs, inject instructions, overwrite recipes or load executable action descriptors. Restrict outbound destinations, bind preflight to the job, parse only inert typed data and isolate curated offline imports from live discovery. Never use model output to authorize promotion. Prefer local deterministic QA over a provider verdict. Use bounded queues, hashes and atomic replacement to handle duplicate requests, concurrent writers and crashes.

## Unverified / To Verify During Execution

No external domain was blocked. Bjango's root license API returned 404. Help/License.md was retrieved directly and contains attribution, disclaimer and non-endorsement clauses. Verify selected search provider availability, runtime command schemas, editable copy semantics, Arabic shaping and actual playback on the target build. No provider query, action execution or production test was performed for this specification.

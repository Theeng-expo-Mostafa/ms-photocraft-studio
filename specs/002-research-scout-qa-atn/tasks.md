# Implementation tasks — 002-research-scout-qa-atn

Antigravity execution only. Read spec.md, plan.md and research.md first. Run commands from repository root. Use disposable project copies and offline fixtures. Preserve user edits. Apply Constitution v1.1.0 Principle VI and both bundled Clean Architecture and DDIA skills before T001. Capture failing test evidence before implementing each behavior.

## Phase 1 — Setup and foundations

- [ ] T001 Confirm branch, clean baseline, provider policy and verified backups of studio-brain/learned_recipes.json, studio-brain/actions/ and affected memory records outside Git.
- [ ] T002 [P] Capture the 22 schemas, defaults and success fixtures from mcp/server.py in mcp/tests/fixtures/legacy_tools.json and assert compatibility in mcp/tests/test_contracts.py.
- [ ] T003 [P] Freeze Rust 3f7b780c2f field types and legacy routes in studio-panel/tests/harness.test.ts including prefixed names and malformed results.
- [ ] T004 Record supported commands, shaped measurement, document identity and isolated copy capabilities in mcp/tests/fixtures/runtime.json using trusted read-only probes. Mark absent capabilities explicitly.

- [ ] T004a [P] Define immutable DTOs, inward ports and pure policies in studio-panel/server/researchPolicy.ts, studio-panel/server/researchScout.ts, mcp/design_qa.py and studio-brain/research_policy.py. Keep MCP, HTTP, GitHub, filesystem and SQLite adapters as Humble Objects. Enforce SOLID and private implementation boundaries.
- [ ] T004b [P] Add import DAG, forbidden dependency and fake-port substitution tests in studio-panel/tests/architecture.test.ts and mcp/tests/test_architecture.py. Include mcp/qa_io.py and verify startup-only wiring as modules land.

Verify `git branch --show-current`, `git status --short`, `(cd studio-panel && npm test)` and `python3 -m unittest discover -s mcp/tests -v`.

## Phase 2 — Pillar A, visual scout (P1, FR01–02)

- [ ] T005 [P] [US1] Add gate, spoofed origin, timeout, priority and anti-copy fixtures to studio-panel/tests/scout.test.ts.
- [ ] T006 [P] [US1] Implement bounded search transport and exact sequential fallback in studio-panel/server/searchProvider.ts.
- [ ] T007 [US1] Implement job binding, local tag resolution, denial reasons and compact profile adaptation in studio-panel/server/researchScout.ts. Bind raw job context in studio-panel/server/chatEngine.ts.
- [ ] T008 [US1] Add session bearer checks, quotas, request validation and POST /api/research/scout in studio-panel/server/index.ts.
- [ ] T009 [US1] Register research_scout in studio-panel/server/vercelSubagents.ts and restrict research-scout delegation and trusted result checks in studio-panel/server/claudeHarness.ts.

Verify `(cd studio-panel && npm run typecheck && node --import tsx --test tests/scout.test.ts tests/harness.test.ts)`. Demonstrate local hit with zero outbound calls and fallback with exact queries.

## Phase 3 — Pillar A, watchlist and learning (P1, FR03–04)

- [ ] T010 [P] [US2] Seed nine reviewed repositories and paths in studio-brain/github_watchlist.json from research.md.
- [ ] T011 [P] [US2] Add malicious tree, response, quota and duplicate fixtures in studio-panel/tests/watchlist.test.ts.
- [ ] T012 [P] [US2] Add interrupted promotion, lock contention, stale preview and project separation cases in mcp/tests/test_research_store.py.
- [ ] T013 [US2] Enforce compiled policy, pinned metadata, body caps and inert candidate extraction in studio-panel/server/watchlist.ts.
- [ ] T014 [US2] Add project-scoped filtering and stable key reconciliation to studio-brain/hybrid_memory.py.
- [ ] T015 [US2] Implement validated stdin promotion, shared writer lock, pending journal and atomic persistence in studio-brain/research_store.py.
- [ ] T016 [US2] Integrate scoped save, replay, preflight, search and reindex in mcp/server.py and filter listings in studio-panel/server/brainReader.ts.
- [ ] T017 [US2] Bind local step allowlist, revision, review and preview hash to automatic promotion in studio-panel/server/researchPromotion.ts.
- [ ] T018 [US2] Wire watchlist_sync and promotion callbacks in studio-panel/server/vercelSubagents.ts and studio-panel/server/claudeHarness.ts. Add POST /api/research/watchlist/sync in studio-panel/server/index.ts.
- [ ] T019 [US2] Exercise ten syncs, review denial, restart recovery and both delivery paths in studio-panel/tests/watchlist.test.ts.

- [ ] T019a [US2] Implement v1 compatibility in studio-panel/server/watchlist.ts and studio-brain/research_store.py. Test defaulted fields, nested unknown-field retention and incompatible-version refusal for github_watchlist.json and imported_skills/ in studio-panel/tests/watchlist.test.ts and mcp/tests/test_research_store.py.
- [ ] T019b [US2] Enforce request IDs, scoped cache bounds, monotonic deadlines and retry caps in studio-panel/server/researchScout.ts, searchProvider.ts and watchlist.ts in the same directory. Test cancellation, changed HEAD, replay and conflicting IDs in studio-panel/tests/watchlist.test.ts.
- [ ] T019c [US2] Derive SQLite and FTS from approved generations in studio-brain/hybrid_memory.py and studio-brain/research_store.py. Inject lock exhaustion, stale replay and interrupted indexing in mcp/tests/test_research_store.py.

Verify `(cd studio-panel && npm test)` and `python3 -m unittest discover -s mcp/tests -p 'test_research_store.py' -v`. Inspect approved keys and assert no raw payload survives.

## Phase 4 — Pillar B, QA and reliability (P1, FR05–09)

- [ ] T020 [P] [US3] Cover all tool schemas, edge intersections, RTL, invalid boxes and absence of mutation in mcp/tests/test_design_qa.py.
- [ ] T021 [P] [US3] Add clean, incomplete and five single-rule invalid deck cases in mcp/tests/test_brand.py with mcp/tests/fixtures/brand-clean.json.
- [ ] T022 [P] [US3] Test checkpoint isolation, disk failure, corruption, engine change and restore in mcp/tests/test_checkpoint.py.
- [ ] T023 [US3] Implement bounded primer and deterministic visible pair enumeration in mcp/design_qa.py.
- [ ] T024 [US3] Implement verified checkpoint copy, edit chain and restore in mcp/design_qa.py.
- [ ] T024a [US3] Implement snapshot I/O in mcp/qa_io.py. Test atomic directory publication, fsync failure, process loss before and after rename, receipt replay and rollback in mcp/tests/test_checkpoint.py.
- [ ] T025 [US3] Implement safe region projection and exclusion handling in mcp/design_qa.py.
- [ ] T026 [US3] Implement shaped RTL size search, effects measurement and atomic application in mcp/design_qa.py.
- [ ] T027 [US3] Register five tool pairs and normalize known failures in mcp/server.py. Update count and exact set in mcp/tests/test_studio_tools.py.
- [ ] T028 [US3] Verify all failure shapes and unchanged protocol errors in mcp/tests/test_contracts.py.
- [ ] T029 [US3] Enforce mutation, checkpoint, preview freshness, log redaction and Stop rules in studio-panel/server/claudeHarness.ts and studio-panel/tests/harness.test.ts.
- [ ] T030 [US3] Implement deterministic five-rule CLI and exit codes in scripts/validate_brand_consistency.py.

Verify `python3 -m unittest discover -s mcp/tests -v`, `python3 scripts/validate_brand_consistency.py --input mcp/tests/fixtures/brand-clean.json --json` and `(cd studio-panel && npm test)`. Inspect a mixed-direction preview and compare restored layers.

## Phase 5 — Pillar C, curated actions (P2, FR10)

- [ ] T031 [P] [US4] Add exact inventory, tamper, unsafe descriptor, duplicate, missing notice and byte limit tests in mcp/tests/test_actions_manifest.py.
- [ ] T032 [P] [US4] Retrieve seven pinned license texts into studio-brain/actions/licenses/ and review attribution obligations against research.md.
- [ ] T033 [US4] Verify four existing hashes and import only twelve missing pinned binaries into studio-brain/actions/ after digest and format checks.
- [ ] T034 [US4] Record isolated parse/load/list results and all required fields in studio-brain/actions/MANIFEST.json. Flag fixture and unsupported entries.
- [ ] T034a [US4] Validate studio-brain/actions/MANIFEST.json v1 in the loader adapter in mcp/server.py. Test forward-compatible round trips, incompatible versions and migration rollback in mcp/tests/test_actions_manifest.py.
- [ ] T035 [US4] Guard managed load and playback by filename, set, name and index in mcp/server.py including generic dispatch.
- [ ] T036 [US4] Reconcile actual locations, notices, provenance and compatibility in ATTRIBUTION.md and studio-brain/actions/README.md.

Verify `python3 -m unittest discover -s mcp/tests -p 'test_actions_manifest.py' -v` and `find studio-brain/actions -iname '*.atn' -type f -printf '%s\n' | awk '{s+=$1} END {print NR,s; exit !(NR==16 && s==838476)}'` on Linux.

## Phase 6 — Integration and release evidence (NFR01–02)

- [ ] T037 [P] Document contracts in skills/photocraft-studio/references/research-qa.md and add a short pointer in skills/photocraft-studio/SKILL.md. Align studio-brain/DESIGNER_AGENT.md with review order.
- [ ] T038 [P] Add a bounded process-tree RSS sampler and worst-case scenario assertions in mcp/tests/test_runtime_budget.py using OS counters. Fail explicitly if evidence is unavailable on the target.
- [ ] T039 Run full gates below on isolated fixtures, record baseline deltas and remaining platform limits against specs/002-research-scout-qa-atn/checklists/requirements.md. Leave independent audit boxes open.
- [ ] T040 Verify diff, branch alignment, hygiene and exact-head .github/workflows/ci-spec-gate.yml conclusion after authorized feature push. Hand off SHA, logs and rollback evidence for independent audit.

Verify:
```bash
(cd studio-panel && npm run typecheck && npm run build && npm test)
git ls-files -z --cached --others --exclude-standard -- mcp studio-brain scripts | grep -zE '\.py$' | xargs -0 -r python3 -m py_compile
python3 -m unittest discover -s mcp/tests -v
test "$(wc -c < skills/photocraft-studio/SKILL.md)" -lt 8192
git diff --check
git diff --cached --check
gh run list --workflow ci-spec-gate.yml --branch "$(git branch --show-current)" --commit "$(git rev-parse HEAD)"
```

## Dependencies and execution order

T001 precedes all work. Complete T002–004 and T004a–b before feature work. Execute lettered tasks immediately after their numbered parent and before the next number. Within each phase /swarm may run the initial [P] tasks together, then execute remaining tasks in order. Example: T010, T011 and T012 use disjoint files. Serialize shared server and harness edits. Run each group gate before advancing. T017–019 use existing preview hooks and must be retested after T029. No production rollout or main merge.

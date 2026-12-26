# Independent post-implementation audit — 002-research-scout-qa-atn

Audit base `daac146ea41ee9bd59703924866e6f7cb28566c2`. Resolve the audited revision with `git log -1 --format=%H --grep='^fix(002-research-scout-qa-atn): complete independent'` and match its push run. Checked items cover source review and Cloud fixtures against the expectations below. External providers and native rendering use test doubles. Open items block release until Phase 4.

## A — Discovery and learning

- [x] CHK001 FR01 / T005–009: Deny forged preflight, wrong MCP server, stale project, warning, failed tool and local match across agent and both REST routes. Assert zero network calls.
  - scout.test.ts and harness.test.ts rejected aliases, stale task/project evidence and local hits before search.
- [x] CHK002 FR02 / T005–009: Trace Pinterest-only success, Pinterest then Behance, both then Google, complete miss, timeout and quota stop. Check exact site prefixes and no parallel or later calls.
  - Sequential provider traces stopped at first hit or quota and advanced on stage timeout.
- [x] CHK003 FR02: Validate ≤4,096 UTF-8 bytes, actual HTTPS source, composition, three profile HEX values, 60/30/10 remap, original assets and repositioned safe layout. Inspect outbound query for client data.
  - Scout fixtures enforced the byte cap, safe source and three adaptation fields. Reviewed query construction.
- [x] CHK004 FR03 / T010–013: Compare nine exact repositories and file policies. Reject spoofed hosts, redirects, traversal, links, unsafe modes, suffix tricks, oversized or truncated responses and license drift before content use.
  - watchlist.test.ts rejected unsafe trees and changed license blobs even with matching SPDX.
- [x] CHK005 FR03: Inject Markdown instructions, scripts, malformed JSON and hostile ATN. Prove GET-only metadata and allowed .md/.json/.atn bodies, zero execution, no raw persistence, no action load and no remote tool calls from payloads.
  - Hostile fixtures yielded no executable content. Reviewed GET transport and digest-only action handling.
- [x] CHK006 FR04 / T014–019: Fail preview, edit after preview, spoof review and cross projects. Confirm no promotion. Then validate approved source URL, license, revision, timestamp, hashes, local steps and searchable isolated key.
  - Harness and promotion fakes required project, edited revision and exact review verdict. No live model call.
- [x] CHK007 FR04: Replay ten times with concurrent writers, crash between replace and index, restart offline and verify one key, intact unrelated recipes, clean journal and project sync.
  - Ten syncs produced one candidate. Store fixtures recovered pending indexing and preserved scoped recipes.

## B — QA, rollback and compatibility

- [x] CHK008 FR05 / T002, T020–028: Diff 22 baseline contracts and count exactly 27 unique Python schema/handler pairs. Verify compact instructions, hidden/background exclusions, edge contact and exact overlap areas.
  - Baseline contract and geometry suites passed with 27 pairs and 22 preserved schemas.
- [x] CHK009 FR06: Test every SAFE_ZONES preset, timestamp exclusion, oversize and locked layers, minimum translation, repeat no-op and dry-run state equality.
  - test_audit.py exercised all presets and repeat placement. Geometry suite covered timestamp avoidance.
- [ ] CHK010 FR06: Inspect shaped Arabic RTL, mixed digits, Latin, marks, multiline, font fallback failure, shadow and stroke at minimum fit. Verify largest feasible size, no clipping, preserved logical text and no partial edits.
  - Mixed RTL and minimum-size fixtures passed. Inspect actual Windows glyphs, fallback and effects.
- [ ] CHK011 FR07 / T022–029: Force collision, disk full, corrupt snapshot, stale revision and engine transition. Confirm original unchanged, rollback fingerprint and preview. Verify explicit restore failure and retained backup.
  - Corruption, stale revision and engine-switch fixtures passed. Verify live save binding and native restore preview on Windows.
- [x] CHK012 FR07: Exercise raw and prefixed hooks, blocked coding tools, path escape, failed edit, stale QA and repeated Stop. Require fresh review before completion or learning.
  - Harness fixtures rejected stale reviews and unauthorized tool calls. Reviewed Stop and promotion wiring.
- [x] CHK013 FR08: Force exceptions and returned failures for all 27. Assert isError, ok:false, code, sanitized message, suggested_next_tool and legacy alias. Preserve unknown-tool -32601. Verify new HTTP error mapping and access controls.
  - All 27 error contracts and unknown-method handling passed. REST auth and status tests passed.
- [x] CHK014 FR09 / T021, T030: Exercise clean deck, five isolated defects, combined defects, missing evidence, ±5 percentage points, 1–2 families, grade order, 2 px anchors and platform boundaries. Check exits 0/1/2.
  - Clean CLI returned zero findings. Defect, threshold and missing-evidence fixtures passed.

## C — Provenance

- [x] CHK015 FR10 / T031–036: Independently compare all 16 paths, pins, SHA-256 values and sizes to research.md. Four original hashes unchanged, 12 additions, 838,476 bytes total and strictly below 900,000.
  - Independent research pins matched all 16 byte streams, totaling 838,476 bytes.
- [x] CHK016 FR10: Check seven full notices, BSD conditions, MIT and Unlicense coverage, MANIFEST.json and ATTRIBUTION.md agreement. Reject tampered, fixture and unsupported playback via direct and generic calls.
  - Manifest and notice checks passed. Nested dispatch denied fixture playback and failed listings remained failures.

## Release gates

- [x] CHK017 NFR01 / T001–004, T037–040: Confirm Rust 3f7b780c2f contracts, all original 14 TS and five Python cases plus new tests, typecheck, build and py_compile across mcp/, studio-brain/ and scripts/.
  - Panel typecheck, build, 39 TS tests, Python compilation and 61 Python tests passed. Rust interface comparison was static.
- [ ] CHK018 NFR01: Verify auto live and CLI fallback, E: isolation, font store, offline search, helper rollback, DirectML guard, unchanged Rust repository and no main writes.
  - Cloud auto-mode and offline fixtures passed. Exercise installed E: paths, live fallback, DirectML and helper rollback.
- [ ] CHK019 NFR02: Record SKILL.md bytes (<8,192, pointer growth ≤512), combined process peak (<1,200,000,000 bytes), sampling coverage and zero heavy ML dependencies.
  - 7,126 bytes (+333). Concurrent test trees peaked at 675,946,496 bytes across 91 samples at 50 ms intervals. Measure installed engine plus panel on Windows.
- [x] CHK020 NFR02: Inspect tracked and staged files for secrets, tokens, local configuration, databases, executable binaries and forbidden paths using current CI patterns. Require zero findings.
  - CI hygiene scan checked tracked paths and content including staged additions. No findings.
- [x] CHK021 NFR01–02: Verify one matching branch/spec, English artifacts, clean diff checks and successful ci-spec-gate.yml for the exact implementation SHA. Recheck after every fix. No release on skipped or pending checks.
  - Use the push run for the audit commit identified above. Branch and specification match. Require success before handoff.

## Constitution v1.1.0 Principle VI — Clean Architecture and DDIA

- [x] CHK022 T004a–b: Inspect resolved Python and TypeScript import graphs for cycles and outward edges. Verify SOLID ports, private implementations, startup-only injection and immutable DTOs. Run policy suites with fakes and no network, disk or SQLite. Confirm MCP, HTTP, GitHub and filesystem Humble Objects contain no policy.
  - Architecture tests and import review covered policy dependencies. Review and action decisions use pure modules with injected evidence.
- [x] CHK023 T019a, T034a: Round-trip github_watchlist.json, actions/MANIFEST.json and imported_skills/ v1 fixtures through old and new readers. Verify defaults, nested unknown fields, large IDs, unchanged permissions, unsupported-version refusal and backup restoration.
  - Watchlist, manifest and store compatibility fixtures retained extension data and refused incompatible versions.
- [x] CHK024 T019b: Fake clock jumps, cancellation, 5xx, rate limits and lost replies. Trace request IDs through final receipts. Assert monotonic budgets, no nested retries, cache expiry, size bounds, project isolation, HEAD invalidation and denial of conflicting reuse.
  - Fake providers exercised one transient retry, cancellation, rate stop, replay conflict, expiry and HEAD changes.
- [x] CHK025 T019c: Hold SQLite locks beyond two seconds, replay duplicate and older generations and crash between JSON publication and indexing. Verify bounded retries, transaction rollback, pending recovery, one matching FTS row and no stale cache reads. Record retry counts, lag and p95/p99.
  - Real lock exhausted two retries within two seconds. Replay produced one FTS row. Separate 100-write sample had 0 pending, 0 ms pending age, p95 5.838 ms and p99 16.905 ms.
- [x] CHK026 T024a: Kill save_checkpoint before flush, before rename and after publication before acknowledgment. Simulate disk full and failed sync. Require intact prior state, no visible partial checkpoint, verified restore and one durable receipt on replay.
  - Linux child exits at three publication boundaries plus sync failure and replay fixtures preserved complete snapshots. Native checks remain under CHK011.

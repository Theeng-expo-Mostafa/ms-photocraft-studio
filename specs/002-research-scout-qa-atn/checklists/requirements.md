# Independent post-implementation audit — 002-research-scout-qa-atn

Owner: Codex after Antigravity handoff. All checks pending. For each item record exact SHA, fixture, expected and observed result and redacted evidence. Missing evidence blocks sign-off. Reproduce each defect, add a failing regression, fix on the authorized feature branch and rerun affected checks plus full gates.

## A — Discovery and learning

- [ ] CHK001 FR01 / T005–009: Deny forged preflight, wrong MCP server, stale project, warning, failed tool and local match across agent and both REST routes. Assert zero network calls.
- [ ] CHK002 FR02 / T005–009: Trace Pinterest-only success, Pinterest then Behance, both then Google, complete miss, timeout and quota stop. Check exact site prefixes and no parallel or later calls.
- [ ] CHK003 FR02: Validate ≤4,096 UTF-8 bytes, actual HTTPS source, composition, three profile HEX values, 60/30/10 remap, original assets and repositioned safe layout. Inspect outbound query for client data.
- [ ] CHK004 FR03 / T010–013: Compare nine exact repositories and file policies. Reject spoofed hosts, redirects, traversal, links, unsafe modes, suffix tricks, oversized or truncated responses and license drift before content use.
- [ ] CHK005 FR03: Inject Markdown instructions, scripts, malformed JSON and hostile ATN. Prove GET-only metadata and allowed .md/.json/.atn bodies, zero execution, no raw persistence, no action load and no remote tool calls from payloads.
- [ ] CHK006 FR04 / T014–019: Fail preview, edit after preview, spoof review and cross projects. Confirm no promotion. Then validate approved source URL, license, revision, timestamp, hashes, local steps and searchable isolated key.
- [ ] CHK007 FR04: Replay ten times with concurrent writers, crash between replace and index, restart offline and verify one key, intact unrelated recipes, clean journal and project sync.

## B — QA, rollback and compatibility

- [ ] CHK008 FR05 / T002, T020–028: Diff 22 baseline contracts and count exactly 27 unique Python schema/handler pairs. Verify compact instructions, hidden/background exclusions, edge contact and exact overlap areas.
- [ ] CHK009 FR06: Test every SAFE_ZONES preset, timestamp exclusion, oversize and locked layers, minimum translation, repeat no-op and dry-run state equality.
- [ ] CHK010 FR06: Inspect shaped Arabic RTL, mixed digits, Latin, marks, multiline, font fallback failure, shadow and stroke at minimum fit. Verify largest feasible size, no clipping, preserved logical text and no partial edits.
- [ ] CHK011 FR07 / T022–029: Force collision, disk full, corrupt snapshot, stale revision and engine transition. Confirm original unchanged, rollback fingerprint and preview. Verify explicit restore failure and retained backup.
- [ ] CHK012 FR07: Exercise raw and prefixed hooks, blocked coding tools, path escape, failed edit, stale QA and repeated Stop. Require fresh review before completion or learning.
- [ ] CHK013 FR08: Force exceptions and returned failures for all 27. Assert isError, ok:false, code, sanitized message, suggested_next_tool and legacy alias. Preserve unknown-tool -32601. Verify new HTTP error mapping and access controls.
- [ ] CHK014 FR09 / T021, T030: Exercise clean deck, five isolated defects, combined defects, missing evidence, ±5 percentage points, 1–2 families, grade order, 2 px anchors and platform boundaries. Check exits 0/1/2.

## C — Provenance

- [ ] CHK015 FR10 / T031–036: Independently compare all 16 paths, pins, SHA-256 values and sizes to research.md. Four original hashes unchanged, 12 additions, 838,476 bytes total and strictly below 900,000.
- [ ] CHK016 FR10: Check seven full notices, BSD conditions, MIT and Unlicense coverage, MANIFEST.json and ATTRIBUTION.md agreement. Reject tampered, fixture and unsupported playback via direct and generic calls.

## Release gates

- [ ] CHK017 NFR01 / T001–004, T037–040: Confirm Rust 3f7b780c2f contracts, all original 14 TS and five Python cases plus new tests, typecheck, build and py_compile across mcp/, studio-brain/ and scripts/.
- [ ] CHK018 NFR01: Verify auto live and CLI fallback, E: isolation, font store, offline search, helper rollback, DirectML guard, unchanged Rust repository and no main writes.
- [ ] CHK019 NFR02: Record SKILL.md bytes (<8,192, pointer growth ≤512), combined process peak (<1,200,000,000 bytes), sampling coverage and zero heavy ML dependencies.
- [ ] CHK020 NFR02: Inspect tracked and staged files for secrets, tokens, local configuration, databases, executable binaries and forbidden paths using current CI patterns. Require zero findings.
- [ ] CHK021 NFR01–02: Verify one matching branch/spec, English artifacts, clean diff checks and successful ci-spec-gate.yml for the exact implementation SHA. Recheck after every fix. No release on skipped or pending checks.

## Constitution v1.1.0 Principle VI — Clean Architecture and DDIA

- [ ] CHK022 T004a–b: Inspect resolved Python and TypeScript import graphs for cycles and outward edges. Verify SOLID ports, private implementations, startup-only injection and immutable DTOs. Run policy suites with fakes and no network, disk or SQLite. Confirm MCP, HTTP, GitHub and filesystem Humble Objects contain no policy.
- [ ] CHK023 T019a, T034a: Round-trip github_watchlist.json, actions/MANIFEST.json and imported_skills/ v1 fixtures through old and new readers. Verify defaults, nested unknown fields, large IDs, unchanged permissions, unsupported-version refusal and backup restoration.
- [ ] CHK024 T019b: Fake clock jumps, cancellation, 5xx, rate limits and lost replies. Trace request IDs through final receipts. Assert monotonic budgets, no nested retries, cache expiry, size bounds, project isolation, HEAD invalidation and denial of conflicting reuse.
- [ ] CHK025 T019c: Hold SQLite locks beyond two seconds, replay duplicate and older generations and crash between JSON publication and indexing. Verify bounded retries, transaction rollback, pending recovery, one matching FTS row and no stale cache reads. Record retry counts, lag and p95/p99.
- [ ] CHK026 T024a: Kill save_checkpoint before flush, before rename and after publication before acknowledgment. Simulate disk full and failed sync. Require intact prior state, no visible partial checkpoint, verified restore and one durable receipt on replay.

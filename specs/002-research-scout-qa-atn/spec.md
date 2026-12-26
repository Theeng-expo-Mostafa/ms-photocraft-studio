# Feature specification — Research Scout, design QA and action corpus

**Branch** `002-research-scout-qa-atn` · **Status** Ready for implementation · **Input** PLAN.md Phase 3

## User Scenarios & Testing

### US1 (P1) — Find inspiration only for a missing local technique

As a designer I want relevant visual guidance without disclosing client work or copying a reference. Independent test: use a fake search adapter and recorded preflight.
1. Given a local match or failed preflight, when either route or the agent runs, then no outbound request occurs.
2. Given a confirmed gap and empty Pinterest results, when Behance provides a usable reference, then only those two sites are queried in order and all three adaptations are returned.
3. Given unusable responses from both sites, when Google also fails, then return an actionable failure without inventing sources.

### US2 (P1) — Learn a verified workflow

As a studio operator I want discoveries to become reusable only after visual validation. Independent test: replay a pinned tree against a disposable brain.
1. Given a missing workflow, when sync finds safe notes and a hostile file, then isolate the rejected entry and stage only inert candidates.
2. Given a verified local adaptation, when preview review succeeds twice, then one durable record and one searchable key exist. A failed preview leaves no approved entry.

### US3 (P1) — Protect layouts and recover edits

As an Arabic designer I need readable text, aligned elements and rollback. Independent test: use a layered fixture with mixed Arabic, Latin, digits and diacritics.
1. Given an overlap and a clipped headline, when QA runs, then report intersections, checkpoint before mutation, fit and snap without altering logical text and inspect a fresh preview.
2. Given an impossible box, locked layer or unsupported runtime, then fail without partial changes. Restore a verified checkpoint after a simulated second-step failure.
3. Given a deck with palette, font, grade, anchor and zone violations, then return all five categories with slide IDs.

### US4 (P2) — Select attributable actions

As an operator I want a complete, small corpus with explicit compatibility. Independent test: reconstruct manifest totals and hashes offline. A renamed, unlicensed, corrupt or unsupported action must never silently play.

### Edge cases

Handle stale sessions, cross-project collisions, no configured provider, redirects, truncated trees, unsafe file descriptors, duplicate filenames, interrupted indexing, concurrent sync, tiny canvases, edge contact, hidden backgrounds, missing fonts, checkpoint disk failure and live-to-headless transitions.

## Requirements

- FR01 [US1] Require trusted, job-specific studio_preflight evidence of an unmet need before either research track. Fail closed on incomplete knowledge.
- FR02 [US1] Provide @research-scout and POST /api/research/scout. Search site:pinterest.com then site:behance.net then Google sequentially, stop on first usable result and return compact linked notes, brand HEX roles and all three anti-copy changes.
- FR03 [US2] Provide POST /api/research/watchlist/sync and a reviewed nine-repository allowlist. Read only .md, .json and .atn content. Treat remote data as untrusted and never execute it.
- FR04 [US2] Automatically persist reviewed local adaptations with provenance, preview evidence, deduplication and recoverable Hybrid Memory indexing.
- FR05 [US3] Add studio_get_instructions and detect_overlaps as read-only tools and preserve the 22 existing Python tools.
- FR06 [US3] Add snap_to_safe_area and fit_text_to_box with planning mode, platform exclusions, shaped RTL measurements and safe failure.
- FR07 [US3] Add save_checkpoint before multi-step changes and support verified rollback. Require fresh visual QA after edits.
- FR08 [US3] Standardize domain failures across all 27 tools and new research routes while preserving successful payloads and protocol errors.
- FR09 [US3] Validate brand palette proportions, one or two font families, uniform grading, fixed grid anchors and safe zones across slides.
- FR10 [US4] Curate the seven pinned packs, record file provenance, license notices and compatibility, and reconcile attribution.
- NFR01 [All] Preserve Rust 3f7b780c2f contracts, designer restrictions, portable E: storage, offline operation, project isolation and existing recovery paths. No provider switch or paid fallback.
- NFR02 [All] Keep combined peak RSS below 1,200,000,000 bytes, SKILL.md below 8,192 bytes and total action payload below 900,000 bytes. No heavy ML frameworks, secrets or forbidden binaries.

### Key entities

A preflight belongs to one job and project. A candidate binds one immutable source to an adaptation. A review binds a candidate to a rendered revision. A checkpoint belongs to one document revision. A manifest row identifies one binary and notice. A brand audit groups slide findings by rule.

## Success Criteria

- SC01 (FR01–02) All fallback permutations and gate-denial fixtures produce exactly the expected call sequence. Every successful result has three adaptations and fits 4,096 UTF-8 bytes.
- SC02 (FR03–04) Zero disallowed content reads, remote execution or unreviewed promotions in attack fixtures. Ten repeated syncs plus a crash/retry yield one approved key per unique adaptation.
- SC03 (FR05–08) Exactly 27 unique schema/handler pairs. All 22 baseline contracts pass. Every known failure fixture has four required fields. Every feasible RTL case fits with no clipping or reordered text. Restored layer state matches the snapshot.
- SC04 (FR09) Clean deck passes. Five independently corrupted decks each flag the expected rule and slide. Missing data never passes.
- SC05 (FR10) Exactly 16 unique pinned files totaling 838,476 bytes with 16 verified hashes and complete notices.
- SC06 (NFR01–02) All baseline and added tests, size and memory checks, secret scan and branch CI pass. No Rust changes or direct main writes.

## Assumptions

Use an explicitly configured search service and an authorized local workspace. Offline research may return unavailable. Unsupported commands remain visible as limitations. Windows end-to-end release qualification stays in Phase 4.

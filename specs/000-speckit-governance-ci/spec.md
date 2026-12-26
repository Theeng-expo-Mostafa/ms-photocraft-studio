# Feature Specification: Spec Kit Governance, Constitution & CI Spec Gate

**Feature Branch**: `000-speckit-governance-ci`  
**Created**: 2026-12-26  
**Status**: Completed (Verified)  
**Input**: Phase 0 governance bootstrap to install GitHub Spec Kit (`specify-cli` + bundled `git` extension), mirror studio laws into `.specify/memory/constitution.md`, persist the binding Master Roadmap in `PLAN.md`, and enforce automated checks via `.github/workflows/ci-spec-gate.yml`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Standardized Spec-Driven Workflow (Priority: P1)

As a maintainer or AI coding agent (`claude`, `codex`, `agy`, `opencode`), I want GitHub Spec Kit initialized with sequential branch numbering and a single authoritative constitution so every future feature follows a predictable 1:1 spec-to-branch workflow without overwriting existing repository files.

**Why this priority**: All subsequent phases (`001-*`, `002-*`, `003-*`) depend on consistent spec structure, branch validation, and constitutional guardrails.

**Independent Test**: Run `specify --version`, inspect `.specify/extensions/git/git-config.yml` for `branch_numbering: sequential`, inspect `.specify/memory/constitution.md` for all mandatory rules, and validate the active branch matches `specs/000-speckit-governance-ci/spec.md`.

**Acceptance Scenarios**:

1. **Given** a clean checkout of `origin/main` on branch `000-speckit-governance-ci`, **When** Spec Kit is initialized and the `git` extension is added, **Then** `.specify/` and `.claude/skills/speckit-*` exist with no existing repository files overwritten.
2. **Given** `.specify/extensions/git/git-config.yml`, **When** inspected, **Then** `branch_numbering` is set to `sequential`.
3. **Given** `.specify/memory/constitution.md`, **When** reviewed, **Then** it enforces 1:1 spec-to-branch English kebab-case naming, zero direct commits to `main`, mandatory green CI, Windows `E:` isolation, `< 1.2 GB` Peak RSS, no `torch`/`tensorflow`/`jax`, `SKILL.md < 8,192` bytes, secret hygiene, and designer-only sandbox + Visual Review Loop (`get_preview`).

---

### User Story 2 - Automated CI Spec & Quality Gate (Priority: P1)

As a repository owner, I want GitHub Actions (`.github/workflows/ci-spec-gate.yml`) to automatically validate every push to numbered (`[0-9][0-9][0-9]-*`) and `feat/**` branches as well as pull requests targeting `main` so violations cannot silently land on `main`.

**Why this priority**: Governance rules without automated CI enforcement drift under parallel agent work.

**Independent Test**: Push `000-speckit-governance-ci` to `origin` and confirm `.github/workflows/ci-spec-gate.yml` triggers and finishes with `conclusion == success`.

**Acceptance Scenarios**:

1. **Given** a push to a numbered branch `<NNN-slug>`, **When** CI runs, **Then** it verifies `specs/<NNN-slug>/spec.md` exists.
2. **Given** any commit containing `.env.local`, hardcoded API key patterns (`sk-ant-...`, `sk-or-...`, `AIza...`), or Python imports of `torch`/`tensorflow`/`jax`, **When** CI runs, **Then** the audit step fails.
3. **Given** `skills/photocraft-studio/SKILL.md` is `>= 8,192` bytes, **When** CI runs, **Then** the audit step fails.
4. **Given** `studio-panel/package.json` on both `origin/main` and future Studio v2 branches, **When** CI runs, **Then** it executes `npm ci`, runs `typecheck` (or `npx tsc --noEmit`), runs `npm run build`, and runs `npm test` only when a `test` script is defined.
5. **Given** Python sources under `mcp/` and `studio-brain/`, **When** CI runs, **Then** it compiles Python files with `py_compile` and runs `unittest discover -s mcp/tests -v` if `mcp/tests` contains test files.

---

### User Story 3 - Binding Master Roadmap (Priority: P2)

As an owner or incoming agent, I want `PLAN.md` at the repository root to record the complete Spec-Driven Roadmap (Section 0 governance rules + Phases 0 through 5+) so context stays aligned across sessions and agents.

**Why this priority**: Provides one canonical entry point mapping governance rules to every planned branch and milestone.

**Independent Test**: Verify `PLAN.md` exists in English and documents Section 0 plus Phases 0, 1, 2, 3, 4, and 5+.

**Acceptance Scenarios**:

1. **Given** `PLAN.md`, **When** inspected, **Then** it documents `000-speckit-governance-ci`, `feat/ms-studio-panel-audit-cli`, `001-rust-first-claude-harness`, `002-research-scout-qa-atn`, `003-windows-e2e-deployment`, and Phase 5+ Continuous Future Evolution Protocol.

---

### Edge Cases

- `studio-panel/package.json` on `origin/main` has `typecheck` and `build` scripts but no `test` script; CI MUST skip `npm test` cleanly when absent and run it when present on future branches.
- `mcp/tests/` may be absent on `origin/main` or contain no `test_*.py` files; CI MUST handle this cleanly without failing with "no tests discovered" when the directory is missing or empty of test modules.
- Workflow file `.github/workflows/ci-spec-gate.yml` references secret prefixes in regex checks and MUST NOT trigger false positives against itself.
- All checks must run well within GitHub runner limits and never install `torch`, `tensorflow`, or `jax`.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The repository MUST include initialized GitHub Spec Kit scaffolding under `.specify/` and Claude integration skills under `.claude/skills/speckit-*` without overwriting existing repository files.
- **FR-002**: `.specify/extensions/git/git-config.yml` MUST configure `branch_numbering: sequential`.
- **FR-003**: `.specify/memory/constitution.md` MUST mirror the mandatory rules from `STUDIO_CONSTITUTION.md` and `AGENT_HANDOFF.md` plus Spec Kit 1:1 branch governance, zero direct commits to `main`, CI gate requirements, and designer-only sandbox + Visual Review Loop (`get_preview`).
- **FR-004**: `PLAN.md` MUST document Section 0 governance rules and Phases 0–5+ strictly in English.
- **FR-005**: `specs/000-speckit-governance-ci/spec.md` MUST exist and match branch `000-speckit-governance-ci` 1:1.
- **FR-006**: `.github/workflows/ci-spec-gate.yml` MUST trigger on `push` to `['[0-9][0-9][0-9]-*', 'feat/**']` and `pull_request` to `['main']`, enforcing secret/forbidden-file audits, `SKILL.md < 8,192` bytes, 1:1 spec verification for numbered branches, `studio-panel` checks, and Python MCP/brain checks.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: `specify --version` executes and reports an installed `specify-cli` version.
- **SC-002**: `skills/photocraft-studio/SKILL.md` size is strictly under `8,192` bytes.
- **SC-003**: Local dry-run checks for secret audit, 1:1 spec check, `studio-panel` typecheck/build, and Python `py_compile` all exit `0`.
- **SC-004**: GitHub Actions run of `.github/workflows/ci-spec-gate.yml` on branch `000-speckit-governance-ci` finishes with `conclusion == success`.

# `ms-photocraft-studio` Project Constitution

> **Status:** Active & Binding (Synced with `STUDIO_CONSTITUTION.md` and `AGENT_HANDOFF.md`)  
> **Scope:** Every Spec Kit run, AI agent (`claude`, `codex`, `agy`, `opencode`, Remote Agents, `studio-panel/` harness), CLI tool, and human contributor working in `Theeng-expo-Mostafa/ms-photocraft-studio`.

---

## Core Principles

### I. Spec-Driven 1:1 Branch Governance
- Every feature, refactor, or governance change **MUST** follow the GitHub Spec Kit workflow using sequential numbering (`branch_numbering: sequential` in `.specify/extensions/git/git-config.yml`).
- **1:1 Spec-to-Branch Rule:** Every numbered branch **MUST** use an English kebab-case `--short-name` so the Git branch name `<NNN-slug>` matches its specification directory `specs/<NNN-slug>/` (`specs/<NNN-slug>/spec.md`) exactly.
- **Agent Compatibility:** `.specify/` templates, constitution, and scripts are agent-agnostic and support `claude` (`.claude/skills/speckit-*`), `codex`, `agy`, and `opencode` workflows.
- Validate branch alignment with `speckit.git.validate` before opening any Pull Request.

### II. Zero Direct Commits to `main` & Mandatory Green CI Gate
- **No direct commits or pushes to `main`** in either repository:
  - `Theeng-expo-Mostafa/ms-photocraft-studio` — all work lands on `<NNN-slug>` or approved `feat/*` branches and merges only through Pull Requests.
  - `Theeng-expo-Mostafa/photocraft` — `main` remains untouched for upstream syncs; Windows Rust desktop/CLI work lives on feature branches (e.g., `feat/ms-studio-panel-audit-cli`).
- **Mandatory Green CI:** `.github/workflows/ci-spec-gate.yml` **MUST** pass (`conclusion == success`) on every feature branch before opening/merging a PR into `main`.
- **Dual-Repo Boundary:** `photocraft` is read-only reference by default unless explicitly scoped to a Rust core task. Full Rust release binaries build exclusively on GitHub Actions `windows-latest` runners (never locally on 2 GB RAM Linux containers).

### III. Language, Documentation & Skill Size Law
- **Internal Artifacts (Strictly English):** All source code, MCP tool schemas, specs (`specs/*/spec.md`), `PLAN.md`, `.specify/`, `studio-brain/`, `skills/photocraft-studio/`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, workflow files, logs, and commit messages **MUST** be written in **English only**.
- **Owner Communication:** Reply to the owner (Mostafa) in clear Arabic / Egyptian Arabic.
- **Canvas Typography:** Arabic canvas text is first-class with RTL shaping (`"direction": "rtl"`, `"language": "ar"`) and explicit newlines before mixed Latin brand tokens when needed.
- **Skill Size Cap:** `skills/photocraft-studio/SKILL.md` **MUST** remain strictly under **`8,192` bytes (`8 KB`)**. Move long schemas and playbooks into `skills/photocraft-studio/references/`.

### IV. Strict Isolation, Security & Resource Envelope
- **Windows Portable (`E:\Programs\PhotoCraft-Mobde3\`) — 100% `E:` Isolation:**
  - Never write configs, caches, fonts, Python packages, or project data to `C:`. Keep `portable.txt` next to the desktop executable.
  - Load Arabic fonts via `CRAFT_FONT_STORE` (`fonts/` and recursive `fonts/custom/`).
  - Never overwrite `mobde3/mobde3_photo_helper.py` in place; route extensions via `PHOTOCRAFT_MOBDE3_HELPER=custom/mobde3_custom_helper.py` and keep `--vanilla` rollback working.
  - Preserve the DirectML guard in `requirements-studio.txt` (`onnxruntime>=1.18.0; sys_platform != "win32"`).
- **Resource Budget (`< 1.2 GB` Peak RSS):**
  - Combined runtime memory MUST stay strictly under **`1.2 GB` Peak RSS**.
  - **Forbidden Heavy Frameworks:** Never install or import `torch`, `tensorflow`, or `jax` in any runtime, MCP server, or dependency file.
  - Load `fastembed` lazily as a singleton only when locally cached (never crash offline).
  - On 2 GB RAM Linux hosts, never run `cargo build --release -p photocraft`; restrict Rust checks to `cargo fmt --check` and single-threaded `cargo check -p <small-crate> -j 1` with `CARGO_BUILD_JOBS=1 CARGO_INCREMENTAL=0 RUSTFLAGS="-C debuginfo=0"`.
- **Secret & Forbidden-File Hygiene:**
  - Never commit, print, or log `PhotoCraftData/.env.local`, `PhotoCraftData/control.token`, `*higgsfield*.json`, API keys (`sk-ant-...`, `sk-or-...`, `oc_sk_...`, `AIza...`), or private tokens.
  - Never commit `.local-bin/`, `.local-web/`, `studio-brain/vector-memory/models/`, `studio-brain/vector-memory/*.sqlite*`, `node_modules/`, `studio-panel/dist/`, `PhotoCraftData/`, `mobde3/`, `PhotoCraft-Mobde3.exe`, or `projects/*` (except `.gitkeep`).

### V. Designer-Only Sandbox & Visual Review Loop
- **Mandatory Pre-Flight:** Every design/editing workflow begins with `studio_preflight(task, project_slug)` to read intent, recall memory, verify live runtime capabilities (`PHOTOCRAFT_MODE=auto`: live TCP `127.0.0.1:7878` vs one-shot `photocraft-cli`), and choose non-destructive layers.
- **Designer-Only Sandbox:** The Studio agent harness operates as a graphic designer inside PhotoCraft tools only—generic coding/shell execution tools remain blocked in designer mode.
- **Visual Review Loop:** Before claiming completion on any canvas or layout task, call `get_preview()` (or inspect the live canvas / exported PNG) and verify composition, safe zones, RTL text shaping, contrast, and shadow direction.
- **Design Integrity:**
  - Apply 8-axis Reference Forensics and the 3-Point Anti-Copy Rule (60/30/10 brand palette, original subject/assets, repositioned layout within platform safe zones).
  - Respect platform safe zones (`ig_3_4`, `ig_4_5`, `reel_9_16`, `yt_16_9` keeping bottom-right clear of timestamps).
  - Prefer non-destructive layers (adjustment layers, neutral gray `softLight` Dodge & Burn, layer masks, separated subject cutout + clean background).
  - Persist validated workflows via `save_learned_recipe()` and `sync_project_memory()`.

### VI. Clean Architecture & Data-Intensive Engineering Discipline
- **Bundled Engineering Skills:** Two core reference skills are committed directly into this repository across `skills/`, `.agents/skills/`, and `.claude/skills/` so every agent (`agy`, `claude`, `codex`, `opencode`, and CLI/Remote agents) can load and enforce them:
  - **`clean-architecture`** *(mandatory priority for all Studio & Rust architecture)* — Enforce the Dependency Rule (dependencies point strictly inward toward domain/use-case policies), SOLID boundaries, acyclic crate/module graphs (DAG), Humble Objects (thin UI/HTTP/TCP/IPC adapters around testable core logic), plain boundary DTOs, compiler-enforced visibility, and segregated mutability across both `ms-photocraft-studio` (`mcp/`, `studio-panel/`, `custom/`) and the Rust `photocraft` workspace (`crates/*`, `apps/*`, `ms_studio_panel`).
  - **`designing-data-intensive-applications`** — Apply DDIA invariants to persistence, SQLite/vector memory (`studio-brain/vector-memory/`), JSON/protocol schema evolution (backward/forward compatibility without stripping unknown fields), local HTTP/TCP/MCP retries & idempotency, monotonic timeouts, and avoiding uncoordinated dual writes.

---

## Governance

- **Supersedes:** Informal ad-hoc commits without specs or CI verification.
- **Coexists With:** `STUDIO_CONSTITUTION.md` (operational studio law) and `AGENT_HANDOFF.md` (topology & runtime handoff). When a rule is updated, keep `.specify/memory/constitution.md` and `STUDIO_CONSTITUTION.md` aligned in the same PR.
- **Amendment Process:** Propose changes on a numbered Spec Kit branch (`<NNN-slug>`), update `spec.md`, pass `.github/workflows/ci-spec-gate.yml`, and merge via Pull Request.
- **CI Enforcement:** Automated checks in `.github/workflows/ci-spec-gate.yml` verify secrets, forbidden files, `SKILL.md < 8,192` bytes, 1:1 numbered branch-to-spec mapping, `studio-panel` typecheck/build/test, and Python syntax/unit tests on every push to numbered/`feat/**` branches and PRs to `main`.

**Version:** 1.1.0 | **Ratified:** 2026-12-26 | **Last Amended:** 2026-12-26

# STUDIO_CONSTITUTION — `ms-photocraft-studio`

> **Authority:** Mandatory engineering, design, isolation, and memory law for every agent working in this repository (Antigravity, Remote Agents, OpenCode, `studio-panel/`, CLI agents, and human contributors).  
> **Scope:** Applies strictly inside `ms-photocraft-studio/`.

---

## 1. Dual-Repo Rule

| Repository | Role | Write Policy |
|---|---|---|
| `Theeng-expo-Mostafa/ms-photocraft-studio` | **Active Studio Layer** — MCP server (`17` tools), `studio-panel/`, `studio-brain/`, `skills/`, `custom/`, scripts, Docker, docs. Synced to Windows Portable via `git pull origin main`. | Active commits & pushes (after E2E + security audit). |
| `theeng-expo-mostafa/photocraft` | **Upstream Rust Core Reference** — inspect algorithms (`crates/algo/src/matting.rs`, `crates/algo/src/inpaint.rs`, `crates/algo/src/content_aware.rs`), CLI (`apps/photocraft-cli/`), and protocol behavior. | **Read-only reference by default.** Never modify or commit inside it unless explicitly instructed. Rust release builds run exclusively via `.github/workflows/build-rust-release.yml` (`workflow_dispatch`, 16 GB RAM GitHub runners). |

---

## 2. Mandatory Pre-Flight Workflow (`studio_preflight`)

Before executing **any** design, editing, refactoring, or asset task, every agent **MUST** call `studio_preflight(task, project_slug)` as step #1:

1. **Read Intent & Spec:** Parse the user request and active `projects/<slug>/DESIGN.md` (if present).
2. **Recall Memory:** Query `studio-brain/vector-memory/memory.sqlite` (via `memory_search_and_learn`), check `studio-brain/lessons_log.md`, and read recent `PROJECT_MEMORY.md` entries.
3. **Inspect Live Capabilities:** Confirm OS (`windows` / `linux`), runtime mode (`live` vs `headless`), PhotoCraft reachability, dynamic MCP tool registry (`17+`), saved recipes (`11+`), `.atn` action packs (`4+`), and `60/30/10` brand profiles (`16+`).
4. **Execute Cleanly:** Prefer non-destructive layers, verified recipes, and rollback-safe steps (`edit.undo` / `--vanilla`).
5. **Verify Visually:** Call `get_preview()` (or inspect the live `/photocraft/` canvas / exported PNG) before claiming completion.
6. **Sync Memory:** Persist validated workflows via `save_learned_recipe()` (auto-indexes into `memory.sqlite`) and update `DESIGN.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, and `projects/<slug>/graphify-out/` via `sync_project_memory()`.

---

## 3. Language & Skill Size Law

- **Internal Artifacts (Strictly English):** All source code, MCP tool names/schemas, JSON files, `studio-brain/`, `skills/photocraft-studio/`, `STUDIO_CONSTITUTION.md`, `README.md`, `PROJECT_MAP.md`, `PROJECT_MEMORY.md`, logs, and commit messages MUST remain in **English only** for accuracy and token efficiency across all models.
- **Owner Communication:** Always reply to the owner (Mostafa) in clear **Arabic / Egyptian Arabic**.
- **Canvas Typography:** Arabic canvas text is first-class with RTL shaping (`"direction": "rtl"`, `"language": "ar"`). Insert an explicit newline before mixed Latin brand tokens when needed to prevent mid-phrase wrapping.
- **Skill Size Cap:** Keep `skills/photocraft-studio/SKILL.md` strictly **under `8 KB` (`8,192` bytes)**. Place long schemas and playbooks inside `skills/photocraft-studio/references/`.

---

## 4. Isolation, Security & Resource Law

### Windows Portable (`E:\Programs\PhotoCraft-Mobde3\`)
- **100% `E:` Isolation:** Never write configs, caches, fonts, Python packages, or project data to `C:`. Keep `portable.txt` next to `PhotoCraft-Mobde3.exe`.
- **Fonts:** Load local Arabic fonts via `CRAFT_FONT_STORE` (`fonts/` and recursive `fonts/custom/`).
- **Helper Safety:** Never overwrite `mobde3/mobde3_photo_helper.py` in place. Route extensions via `PHOTOCRAFT_MOBDE3_HELPER=custom/mobde3_custom_helper.py` and keep `--vanilla` rollback working.
- **Secret Hygiene:** Never commit, print, or log `PhotoCraftData/control.token`, `PhotoCraftData/.env.local`, `*higgsfield*.json`, API keys, or private tokens.

### Linux Remote & Docker (`2 GB RAM` Safe Envelope)
- **Peak RSS Ceiling:** Keep combined runtime memory strictly **`< 1.2 GB` Peak RSS**.
- **Singleton ONNX Rule:** Load `fastembed` (`sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`, 384-dim) lazily **once per process** as a singleton.
- **Forbidden Heavy Frameworks:** Never import `torch`, `tensorflow`, or `jax` in any persistent server or MCP process.
- **Rust Build Guardrail:** Never run `cargo build --release -p photocraft` inside 2 GB RAM hosts. Only `rustc --version`, `cargo fmt`, and `cargo check -p <small-crate> -j 1` (with `CARGO_BUILD_JOBS=1`, `CARGO_INCREMENTAL=0`, `RUSTFLAGS="-C debuginfo=0"`) are allowed locally; full release binaries build in GitHub Actions.
- **Git Hygiene:** Never commit `.local-bin/`, `.local-web/`, `studio-brain/vector-memory/models/`, `studio-brain/vector-memory/*.sqlite*`, `node_modules/`, `studio-panel/dist/`, `PhotoCraftData/`, or `projects/*` (except `.gitkeep`).

---

## 5. Design, Forensics & Anti-Copy Law

1. **8-Axis Reference Forensics:** Before building layers from any reference, run `analyze_reference_image()` and document: *Shot, Lens, Subject, Scene, Visual Details, Cinematography (match shadow angle), Text, Style*.
2. **3-Point Anti-Copy Rule:** Never replicate a reference 1:1. Always change all three:
   - **Brand Palette (`60/30/10`):** Map to an isolated profile in `studio-brain/brand_profiles.json` (`primary_60` canvas, `secondary_30` support/type, `accent_10` highlight/CTA).
   - **Original Subject & Assets:** Use the owner's photos/cutouts or newly sourced/generated assets.
   - **Layout & Safe Zone:** Reposition copy inside the target platform preset.
3. **Platform Safe Zones:**
   - `ig_3_4`: `1080×1440` (margins: top 10%, right 8%, bottom 12%, left 8%)
   - `ig_4_5`: `1080×1350` (margins: top 10%, right 8%, bottom 12%, left 8%)
   - `reel_9_16`: `1080×1920` (margins: top 14%, right 14%, bottom 22%, left 8%)
   - `yt_16_9`: `1280×720` (margins: top 9%, right 10%, bottom 18%, left 8%; **keep bottom-right `x >= 80%, y >= 82%` clear of the timestamp badge**).
4. **Non-Destructive Default:** Prefer adjustment layers (`colorLookup`, `vibrance`, `curves`), 50% neutral gray `softLight` Dodge & Burn, layer masks, and separate `Subject Cutout` + `Clean Background` layers over destructive pixel edits.

---

## 6. Mandatory Auto-Sync & Push Law

- **Push Immediately After Local Changes:** After **any** local modification or recorded update on the Windows machine — especially `launch-photocraft-mcp.bat`, `launch-studio-silent.vbs`, `.graphifyignore`, `requirements-studio.txt`, `PROJECT_MEMORY.md`, `PROJECT_MAP.md`, `studio-brain/*`, or `mcp/server.py` — the local agent **MUST** immediately:
  1. Run a **security audit** (zero secrets, zero tokens, zero forbidden/binary files staged).
  2. Create a clean **`git commit`** in English.
  3. Execute **`git push origin main`** immediately so `origin/main` stays synchronized in real time and Remote Agents always see every local change without merge conflicts.
- **Pull First on Every Session:** Every agent (local or remote) **MUST** start its session with **`git pull origin main`** before inspecting or modifying any repository file.

---

## 7. Engineering Architecture & Data Systems Law

- **Bundled Reference Skills (`skills/`, `.agents/skills/`, `.claude/skills/`):**
  - **`clean-architecture`** *(mandatory priority for Studio & Rust development)*: Enforce inward-pointing dependencies, SOLID module boundaries, acyclic component/crate graphs, Humble Objects for UI/HTTP/TCP/IPC adapters, plain boundary DTOs, and strict visibility across both `ms-photocraft-studio` and the Rust `photocraft` codebase.
  - **`designing-data-intensive-applications`**: Enforce backward/forward-compatible schema evolution, monotonic timeouts, idempotent IPC/HTTP/MCP boundaries, SQLite/vector memory integrity, and zero uncoordinated dual writes.

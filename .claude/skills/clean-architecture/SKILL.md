---
name: clean-architecture
description: Software architecture and modular design reference distilled from Robert C. Martin's "Clean Architecture" (Chapters 1-34 & Appendix A). Use whenever designing new modules, services, packages, or features; refactoring coupled code; drawing architectural boundaries; isolating frameworks, UI, databases, or external SDKs; reviewing PRs for SOLID, component coupling/cohesion, or testability; or planning incremental evolution without breaking existing pipelines.
---
# Clean Architecture Reference Skill

Grounds architectural design, code reviews, refactoring, and boundary decisions in Robert C. Martin's *Clean Architecture: A Craftsman's Guide to Software Structure and Design* (Ch. 1–34 & Appendix A).

## Core Invariants (Apply on Every Design & Refactor)

1. **The Dependency Rule (Ch. 22):** Source-code dependencies (`import`/`using`/`require`) MUST point **only inward**, toward higher-level policies (farther from I/O). No inner circle (Entities, Use Cases) may mention any symbol, annotation, row type, or class from an outer circle (UI, DB, Web, Frameworks, SDKs).
2. **Structure Keeps Software Soft (Ch. 1–2):** Minimize lifetime human effort. Change cost must scale with **scope**, not **shape**. Going cleanly is the only reliable way to go fast; never defer structure behind "urgent but unimportant" noise.
3. **Policy vs. Details — Keep Options Open (Ch. 15, 17, 30–32):**
   - **Database, Web/GUI, Frameworks, and external SDKs are details**—treat them as outer-circle plugins behind narrow interfaces owned by higher-level policy.
   - "Date frameworks, don't marry them": use outer-circle **proxies/adapters** instead of inheriting framework base classes; keep DI wiring strictly in `Main` (Ch. 26, 32).
4. **SOLID Discipline Across Scales (Ch. 7–11):**
   - **SRP:** One module = responsible to **one actor** (source of change), not merely "one function."
   - **OCP:** Protect higher-level policy from lower-level churn so new delivery channels/providers extend by adding code, not editing core logic.
   - **LSP:** Preserve behavioral substitutability across subtypes, interfaces, and service/API contracts without caller-side vendor `if` hacks.
   - **ISP:** Never force callers to depend on methods, features, or transitive SDKs they do not use.
   - **DIP:** Depend on abstractions, never volatile concretions; use Abstract Factories or `Main` for instantiation.
5. **Component Health & Metrics (Ch. 12–14):**
   - Balance **REP** (reuse = release), **CCP** (change together), and **CRP** (no unused deps).
   - **ADP:** Strictly **acyclic** component dependency graph (DAG); break cycles via DIP or extracting a shared component.
   - **SDP + SAP:** Depend toward lower Instability $I = \text{Fan-out} / (\text{Fan-in} + \text{Fan-out})$ and higher Abstractness $A = N_a / N_c$; keep Distance from Main Sequence $D = |A + I - 1|$ small (watch volatile components in the Zone of Pain near $I=0, A=0$ and dead abstractions in the Zone of Uselessness near $I=1, A=1$).
6. **Clean Boundary Crossing & Humble Objects (Ch. 18, 20, 22–24):**
   - Cross boundaries only with **plain, isolated DTOs** shaped for the inner circle—never leak Entities, ORM rows, or HTTP types across boundaries.
   - **Humble Object Pattern:** Keep Views, DB Gateways, ORMs/Data Mappers, and wire listeners thin and pass-through; put formatting/logic in testable **Presenters** and **Interactors**.
   - **True vs. Accidental Duplication (Ch. 16):** Eliminate true duplication; **keep accidental duplication separate** (e.g., DB record vs. UI ViewModel or two independent use-case screens).
   - **Partial Boundaries (Ch. 24–25):** Avoid over-engineering; choose full boundaries, skip-the-last-step, Strategy, or Facade deliberately at the cost inflection point—and police against backchannels.
7. **Screaming Architecture & Compiler-Enforced Encapsulation (Ch. 21, 34):**
   - Top-level structure screams domain/use cases, not frameworks.
   - **Never make every class `public`:** Use compiler-enforced visibility (`package-private`, `internal`, library-private, module exports) so controllers cannot bypass domain logic to call repositories (avoiding Relaxed Layered & the Peripherique anti-pattern).
8. **Services & Test Boundaries (Ch. 27–28):**
   - Services are not an architecture—design SOLID/OCP plugin components *inside* services to survive cross-cutting features (the Kitty Problem).
   - Decouple business-rule tests from volatile GUIs and 1-to-1 class mirroring via a dedicated **Testing API** (never deployed to production).
9. **Segregate Mutability (Ch. 6):** Push logic into pure/immutable components; isolate mutable state behind minimal guarded seams or append-only event logs.

## Architecture Review Checklist

Before finalizing any non-trivial feature, boundary, or refactor, verify:
- [ ] **Dependency Direction:** Do all `import` edges cross boundaries strictly inward toward higher-level policy, with zero cycles (DAG)?
- [ ] **Detail Isolation:** Are Entities and Use Cases 100% free of SQL/ORM rows, HTTP/UI framework types, DI annotations, and concrete external SDKs?
- [ ] **Actor & Axis Separation:** Are changes driven by different actors or changing at different rates separated along clean seams?
- [ ] **Boundary Payloads:** Are cross-boundary Request/Response/ViewModel types plain DTOs with no leaked Entities or framework classes?
- [ ] **Encapsulation:** Are implementation classes and internal adapters hidden via compiler/module visibility rather than left `public`?
- [ ] **Testability:** Can all core business rules and presenters be unit-tested fast without booting a GUI, web server, or live database?
- [ ] **Right-Sizing:** Does the decoupling mode (monolith module -> deployable component -> service) match actual scale without premature ceremony?

## Detailed Chapter References (Load On Demand)

Use `get_skill_resources` when deep guidance, formulas, or examples are needed:

- `references/part1-4-foundations-solid-components.md` — **Parts I–IV (Ch. 1–14):** Design vs. Architecture, Two Values & Eisenhower Matrix, Structured/OO/Functional paradigms, exact SOLID definitions & failure modes, Component Cohesion (REP/CCP/CRP tension triangle), Component Coupling (ADP/SDP/SAP, $I$, $A$, $D$, Main Sequence, Exclusion Zones).
- `references/part5-architecture-boundaries.md` — **Part V (Ch. 15–29):** Keeping options open, 2D Independence & accidental duplication, Drawing Boundaries & Plugin Architecture, Boundary Anatomy & costs, Policy & Level, Entities vs. Use Cases, Screaming Architecture, Clean Architecture layers & crossing flow, Presenters & Humble Objects, Partial Boundaries, Inflection-Point timing, `Main` component, Services & Kitty Problem, Test Boundary & Testing API, Clean Embedded Architecture (HAL/PAL/OSAL).
- `references/part6-details-packaging.md` — **Part VI (Ch. 30–34) & Appendix A:** Database/Web/Frameworks as Details, Video Sales 2D component case study, Simon Brown's Missing Chapter (Package by Layer vs. Feature vs. Ports & Adapters vs. Component, `public`-everywhere collapse, Peripherique anti-pattern), and enduring Architecture Archaeology lessons.
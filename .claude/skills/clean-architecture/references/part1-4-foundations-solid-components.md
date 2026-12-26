# Clean Architecture Reference — Parts I–IV: Foundations, Paradigms, SOLID & Components (Ch. 1–14)

Distilled directly from Robert C. Martin's *Clean Architecture* (Chapters 1–14).

---

## Part I: Introduction (Ch. 1–2)

### Chapter 1 — What Is Design and Architecture?
- **No Distinction:** Architecture (high-level structure) and design (low-level details) form a single continuum of mutually supporting decisions.
- **Primary Objective:** Minimize the human effort required to build and maintain the required system over its entire lifetime.
- **Quality Metric:** Effort per comparable feature/release. Flat effort = sound architecture; rising effort = architectural decay.
- **The Hare's Fallacy ("Clean It Up Later"):** Market pressure never stops; messy code is slower on **every** timescale (even short-term). **Going cleanly is the only reliable way to go fast.** Greenfield rewrites fail when the same habits reproduce the mess.

### Chapter 2 — A Tale of Two Values
- **Behavior vs. Structure ("Soft"-ware):** Behavior makes the system work today; Structure keeps change cost proportional to **scope** (size), not **shape** (structural mismatch).
- **Structure Outranks Behavior:** A working system that cannot be changed dies when requirements change; a broken system that is easy to change can always be fixed and evolved.
- **Eisenhower Matrix Priority Order:**
  1. Urgent & Important (critical behavior + critical architecture)
  2. **Not Urgent & Important (Architecture)**
  3. Urgent & Not Important (routine feature noise — commonly misclassified as #1, starving #2)
  4. Not Urgent & Not Important
- **The Fight for Architecture:** Engineers are stakeholders whose professional duty is to advocate for structure alongside business stakeholders.

---

## Part II: Programming Paradigms (Ch. 3–6)

All three paradigms (1958–1968) are **restrictive disciplines** removing hazardous capabilities:

| Paradigm | Capability Removed | Discipline Imposed On | Architectural Concern |
|---|---|---|---|
| **Structured** (Ch. 4) | Unrestrained `goto` | Direct transfer of control (sequence, selection, iteration) | **Function** — recursive decomposition into small, falsifiable (testable) units |
| **Object-Oriented** (Ch. 5) | Raw function pointers | Indirect transfer of control (safe polymorphism) | **Component Separation** — inverting source dependencies across boundaries (Plugin Architecture) |
| **Functional** (Ch. 6) | Variable assignment | Mutation of state | **Data Management** — eliminating concurrency hazards via immutability |

- **Structured Programming (Ch. 4):** Software engineering is empirical—tests cannot prove correctness, only **falsify** bugs. Functional decomposition makes units small enough to falsify reliably.
- **Object-Oriented Programming (Ch. 5):** Encapsulation and inheritance already existed in C; **safe polymorphism** is OO's true architectural power—giving absolute control over every source-code dependency direction so UI and DB depend on business rules (independent deployability -> independent developability).
- **Functional Programming (Ch. 6):** Every race condition, deadlock, and concurrent update anomaly stems from mutable state. Two practical architectural compromises:
  1. **Segregation of Mutability:** Maximize pure/immutable components; isolate mutable state into minimal components protected by transactional memory / CAS / explicit concurrency guards.
  2. **Event Sourcing:** Append immutable events instead of mutating state in place (CR instead of CRUD), using periodic snapshots for read speed.

---

## Part III: SOLID Design Principles (Ch. 7–11)

Mid-level principles for grouping functions and data into modules (paradigm-agnostic).

### Chapter 7 — SRP: Single Responsibility Principle
- **Exact Book Definition:** **A module should be responsible to one, and only one, actor** (a cohesive group of users/stakeholders requiring the same changes — active corollary of Conway's Law). *Not* "a function does one thing."
- **Failure Symptoms:** (1) *Accidental duplication / coupled helpers* (e.g., CFO's `calculatePay()` and COO's `reportHours()` sharing `regularHours()` so a CFO tweak corrupts HR reports); (2) *Merge conflicts* when unrelated actors edit the same file.
- **Solutions:** Separate data (`EmployeeData`) from actor-specific classes (`PayCalculator`, `HourReporter`, `EmployeeSaver`), optionally fronted by a thin `EmployeeFacade` (or keeping the most important rule in `Employee` as facade).

### Chapter 8 — OCP: Open-Closed Principle
- **Definition:** Software artifacts should be **open for extension, closed for modification** (extend behavior by adding new code, targeting 0 edits to existing core code).
- **Mechanism (SRP + DIP):** Partition by change axes and enforce a **unidirectional dependency hierarchy** where **all arrows point toward the component being protected**.
  - *Rule:* If `A` must be protected from changes in `B`, then `B` must depend on `A`.
  - *Hierarchy:* `Interactor` (most protected) <- `Controller` <- `Presenters` <- `Views` / `Database`.
  - Use narrow boundary interfaces to block **transitive dependencies**.

### Chapter 9 — LSP: Liskov Substitution Principle
- **Definition:** Subtypes must preserve all behavioral invariants assumed by consumers of the base type without requiring caller-side type/vendor `if` checks (classic violation: `Square` breaking `Rectangle`'s independent width/height invariant).
- **Architectural Extension:** Applies to interfaces, duck-typed contracts, and **REST/service APIs**. Even one vendor renaming a REST field (`dest` instead of `destination`) forces ugly conditionals or complex URI-template dispatch infrastructure.

### Chapter 10 — ISP: Interface Segregation Principle
- **Rule:** **Do not depend on modules/interfaces containing operations or features you do not use.**
- **Class Level:** Split fat `OPS` classes behind narrow client-specific interfaces (`U1Ops`, `U2Ops`) so changes to unused ops don't force recompilation/redeployment in static languages.
- **Architectural Level (All Languages):** If `S -> Framework F -> Database D`, unused features in `D` can still trigger redeployments or runtime failures in `S`.

### Chapter 11 — DIP: Dependency Inversion Principle
- **Rule:** Depend only on **abstractions**, never **volatile concretions** (stable platform types like `String` are safe to depend on directly).
- **Four Coding Rules:**
  1. Never refer to volatile concrete classes (refer to abstract interfaces).
  2. Never derive from volatile concrete classes.
  3. Never override concrete functions (declare abstract and implement separately).
  4. Never mention the name of anything concrete and volatile in high-level code.
- **Object Creation:** Delegate concrete instantiation across boundaries via **Abstract Factory** (`ServiceFactory` interface on abstract side; `ServiceFactoryImpl` instantiating `ConcreteImpl` on concrete side), gathering remaining concrete wiring in **`Main`**.

---

## Part IV: Component Principles (Ch. 12–14)

### Chapter 12 — Components
- **Definition:** Units of deployment (JAR, DLL, shared lib, Gem, package) that remain **independently deployable** and **independently developable** even when bundled together.

### Chapter 13 — Component Cohesion
1. **REP (Reuse/Release Equivalence Principle):** *The granule of reuse is the granule of release.* Reusable components must share a coherent theme and formal versioned release tracking.
2. **CCP (Common Closure Principle — Component SRP):** *Gather classes that change for the same reasons and at the same times; separate classes that change at different times or for different reasons.* Minimizes change blast radius.
3. **CRP (Common Reuse Principle — Component ISP):** *Do not force component users to depend on things they do not need.* Exclude loosely related classes so unused edits don't force re-releases.

- **Cohesion Tension Triangle:** REP + CCP pull components larger; CRP splits them smaller:
  - Neglect **CRP** (REP+CCP) -> too many unneeded releases for consumers.
  - Neglect **CCP** (REP+CRP) -> simple changes touch too many components.
  - Neglect **REP** (CCP+CRP) -> hard to reuse/version cleanly.
  - *Lifecycle drift:* Early projects prioritize **CCP + CRP** (developability); mature shared projects shift toward **REP** (reusability).

### Chapter 14 — Component Coupling & Metrics

1. **ADP (Acyclic Dependencies Principle):** Allow **no cycles** in the component dependency graph (must be a **DAG**). Eliminates "Morning After Syndrome" and enables bottom-up builds and isolated testing.
   - *Two cycle-breaking techniques:* (a) Apply **DIP** (invert an edge via an interface); (b) **Extract a new shared component** holding mutually used types.
   - *Anti-pattern:* Designing the component graph top-down before writing classes; let it evolve as closure/reuse axes clarify.

2. **SDP (Stable Dependencies Principle):** **Depend in the direction of stability** ($I$ must strictly decrease along every dependency $X \to Y$: $I(X) > I(Y)$).
   - Stability = *work required to change* (high incoming dependents `Fan-in`, low outgoing `Fan-out`).
   - **Instability Metric ($I$):**
     $$I = \frac{\text{Fan-out}}{\text{Fan-in} + \text{Fan-out}}, \quad I \in [0, 1]$$
     - $I = 0$: maximally stable (responsible & independent). $I = 1$: maximally unstable (irresponsible & dependent).
   - *Fix SDP violations* (`Stable -> Flexible`): extract an **Abstract Component** ($I = 0$, interfaces only) so both `Stable` and `Flexible` depend on it via DIP.

3. **SAP (Stable Abstractions Principle):** **A component should be as abstract as it is stable** (so stable high-level policies stay extensible via OCP, while unstable components stay concrete and easy to edit).
   - **Abstractness Metric ($A$):**
     $$A = \frac{N_a}{N_c}, \quad A \in [0, 1]$$
     ($N_a$ = abstract classes & interfaces; $N_c$ = total classes).

4. **Main Sequence & Distance Metric ($D$):**
   - Ideal endpoints: $(I=0, A=1)$ (stable & abstract) and $(I=1, A=0)$ (unstable & concrete).
   - **Main Sequence:** $A + I = 1$.
   - **Distance from Main Sequence:**
     $$D = |A + I - 1|, \quad D \in [0, 1]$$
     ($D = 0$ is ideal; flag outliers e.g. $D > 0.1$ or $Z > 1$).
   - **Exclusion Zones:**
     - **Zone of Pain** near $(I=0, A=0)$: stable & concrete — rigid if volatile (e.g., DB schemas); harmless only if truly nonvolatile (e.g., `String`).
     - **Zone of Uselessness** near $(I=1, A=1)$: abstract with no dependents — dead code.

---

## SOLID -> Component -> Architecture Continuity Map

| Mid-Level (SOLID) | Component-Level | System-Level Architecture |
|---|---|---|
| **SRP** (one actor) | **CCP** (change together) | Axes of change / Architectural Boundaries |
| **ISP** (no unused ops) | **CRP** (no unused classes) | Narrow cross-boundary DTOs & ports |
| **DIP** (depend on abstractions) | **SDP + SAP** ($I \downarrow, A \uparrow$) | **The Dependency Rule** (arrows point inward) |
| **OCP** (extend, don't modify) | Directional protection hierarchy | Plugin architecture (UI/DB/Frameworks outside) |
| **LSP** (substitutability) | Substitutable component contracts | Clean service/API contracts without vendor hacks |

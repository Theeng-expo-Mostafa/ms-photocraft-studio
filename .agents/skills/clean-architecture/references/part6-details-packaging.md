# Clean Architecture Reference — Part VI: Details (Ch. 30–34) & Appendix A

Distilled directly from Robert C. Martin's *Clean Architecture* (Chapters 30–33, Chapter 34 by Simon Brown, and Appendix A).

---

## Chapter 30: The Database Is a Detail

### Core Architectural Principle
- **Data Model != Database:** The organizational structure of data *within the application* (the **data model**) is architecturally significant. The **database** is merely a low-level utility/mechanism that moves bits between persistent storage and RAM.
- **RDBMS Is Still a Detail:** Although Codd's relational model is mathematically sound, arranging data into rows and tables has zero architectural significance. Knowledge of tabular structure and SQL must stay confined to the lowest-level outer-circle adapters.
- **Historical Root Cause:** Rotating magnetic disks (~1,000,000x slower than CPU cycle times) forced indexes, caches, and query optimizers—splitting storage into file systems (whole documents by name) and RDBMS (records by content). In RAM, applications use trees, hash tables, linked lists, stacks, and queues via references; the core architecture should not acknowledge disk mechanics.
- **Performance vs. Architecture:** Data-storage performance *is* an architectural concern, but it can be completely encapsulated inside outer-circle data-access mechanisms without leaking into business rules.
- **Handling Commercial/External DB Mandates:** If external requirements force an RDBMS where another structure fits better, do **not** inject the RDBMS into the core. Bolt it onto the side behind a narrow, safe data-access channel.

### Anti-Patterns & Checklist
- **Anti-Patterns:** Passing ORM/DB row objects directly into use cases, entities, or UI; forcing business rules to conform to SQL joins or vendor quirks.
- **Checks:**
  - Use cases and entities contain zero SQL, table/column names, or ORM row types.
  - Relational mapping, indexing, caching, and query optimization live strictly in outer-circle adapters.
  - The domain data model reflects business operations, not storage tables.

---

## Chapter 31: The Web Is a Detail

### Core Architectural Principle
- **Syllogism:** The GUI is a detail -> The Web is a GUI -> **The Web is a detail** (an I/O delivery mechanism behind boundaries).
- **The Endless Pendulum:** Compute constantly swings between server and client (mainframes -> smart terminals -> client-server -> thin browsers -> applets -> server-rendered pages -> heavy SPAs -> server-side JS). Keep execution-location swings outside the business-rule core.
- **Device Independence for "Chatty" GUIs:** Unlike simple byte streams, web/desktop UIs perform rich platform-specific "chatty dances" (validation hints, drag-and-drop, AJAX/widget state).
  - **The True Boundary:** Model business logic as **use cases** defined by **(1) complete plain input data**, **(2) processing**, and **(3) plain output data**. Let the UI complete its chatty dance, pass plain input data across the boundary, and render the plain output data.

### Anti-Patterns & Checklist
- **Anti-Patterns:** Embedding HTTP request/response objects, HTML/DOM state, or session state inside use cases; over-abstracting a lowest-common-denominator UI widget layer instead of placing the boundary at use-case input/output DTOs.
- **Checks:**
  - Every use case takes transport/UI-agnostic input data and returns plain output data.
  - Delivery mechanism could swap (Web / Desktop / Mobile / CLI) without editing business rules.

---

## Chapter 32: Frameworks Are Details

### Core Architectural Principle
- **Frameworks Are Tools, Not Architectures:** Framework authors solve their own problems; utility exists only where your needs overlap.
- **The Asymmetric Marriage:** Frameworks push you to wrap your architecture around them, subclass their base classes, and import their APIs into business objects. You make a huge long-term commitment; the author makes zero commitment to you.
- **Four Risks of Marrying a Framework:**
  1. **Dependency Rule Violation:** Framework inheritance inside innermost Entities makes extraction nearly impossible.
  2. **Outgrowing the Framework:** Helpful early, increasingly obstructive as complexity grows.
  3. **Breaking/Unhelpful Evolution:** Forced upgrades or deprecations of features you depend on.
  4. **Migration Lock-In:** Inability to move to better tools later.
- **Rule — "Date the Framework, Don't Marry It":**
  - Keep frameworks in outer circles behind boundaries as plugins.
  - **Proxy over Inheritance:** Never have core Entities/Interactors extend framework base classes; derive **proxies** in outer plugin components instead.
  - **DI Container Rule:** Do **not** sprinkle `@Autowired` / DI annotations across business objects. Keep domain code ignorant of the DI container; confine wiring strictly to **`Main` / composition root**.
  - Treat unavoidable foundational marriages (e.g., language standard library) as explicit, deliberate decisions.

---

## Chapter 33: Case Study — Video Sales

### 4-Step Architectural Design Process
1. **Actor & Use Case Analysis (SRP):** Identify every distinct actor (*Viewer, Purchaser, Author, Administrator*) as a primary source of change. Factor shared high-level policy into abstract use cases (e.g., abstract `View Catalog`) only where justified.
2. **Two-Dimensional Component Partitioning:**
   - *Axis 1 — Actor Separation (SRP):* Separate Views, Presenters, Interactors, Controllers by actor so changes for one actor do not break another.
   - *Axis 2 — Policy-Level Separation (Dependency Rule):* Draw boundaries separating `Controllers | Interactors | Presenters | Views | Utilities` by rate of change.
3. **Dependency Direction (OCP + Dependency Rule):**
   - Control flows `Controllers -> Interactors -> Presenters -> Views`.
   - Source-code dependencies point **strictly toward higher-level policy** (open using arrows follow control flow; closed inheritance/implementation arrows invert against control flow).
4. **Deferred, Flexible Deployment Packaging:** Keep compile-time boundaries fine-grained so deployables can later be bundled flexibly (per-component, 5-layer, or 2-tier) without rewriting code.

---

## Chapter 34: The Missing Chapter (by Simon Brown)

### Core Thesis
Clean diagrams collapse in code if **packaging**, **access modifiers**, and **compiler-enforced encapsulation** are neglected.

### Four Code Organization Styles

| Style | Structure | Required `public` Surface | Strengths | Weaknesses / Traps |
|---|---|---|---|---|
| **1. Package by Layer** | `web`, `service`, `repository` | `OrdersService`, `OrdersRepository` must be `public` | Fast start | Giant horizontal buckets; hides domain; enables **Relaxed Layered Architecture** (controllers calling repositories directly, bypassing service auth/rules) |
| **2. Package by Feature** | Single `orders` package (controller + service + repo) | Only `OrdersController` is `public` | Screams domain; tight package hiding | Other packages cannot reuse order domain logic without coupling to `OrdersController` |
| **3. Ports & Adapters (Hexagonal)** | Inside: `domain` (`OrdersService`, `Orders` in ubiquitous language). Outside: `web`, `data` | Inbound/outbound port interfaces (`OrdersService`, `Orders`) must be `public` | Strict domain decoupling; ubiquitous language | Public ports require module/build discipline to prevent bypasses |
| **4. Package by Component** (C4-aligned hybrid) | UI separate (`web`: `OrdersController`). Coarse-grained `orders` component bundles service + repo (`OrdersComponent` interface + hidden impl & repo) | **Only `OrdersComponent` is `public`**; impl + repo are package-private / `internal` | Screams domain; single entry point; **compiler physically blocks** controller -> repo bypass; clean stepping stone to microservices | Requires discipline not to leak internals |

### Critical Encapsulation Rules
- **The `public`-Everywhere Collapse:** Making all classes `public` turns packages into mere folders (organization without encapsulation). All four styles collapse into an unenforced horizontally layered mess.
- **Enforcement Hierarchy (Weakest -> Strongest):**
  1. Code review / trust (fails under deadline pressure).
  2. Post-compile static analysis (NDepend, Structure101, Checkstyle — slower, fallible).
  3. **Compiler-enforced visibility** (`package-private` / `internal` / Dart library-private `_` & explicit `export` barrels / Rust `pub(crate)` / TS package `exports`) — makes architectural bypasses a compile error.
- **Note on Hierarchical Packages:** In Java (and similar languages), subpackages do **not** get privileged access to parent package-private members.
- **The Peripherique Anti-Pattern (2-Tree Ports & Adapters):** Putting `domain` in one build module and all `infrastructure` (`web` + `data`) in one outer module lets `web` call `data` around the outside, bypassing `domain` completely—especially if types are `public`. Split adapters into separate modules or enforce visibility boundaries.

---

## Appendix A: Enduring Lessons from Architecture Archaeology

- **Boundaries Don't Require OOP:** Even assembly can enforce dependency-normal and dependency-inverted polymorphic boundaries.
- **Isolate Hardware, Vendor SQL, and UI Always:** Smearing modem/hardware bits, UI formatting, or vendor SQL (UNIFY) across business logic creates catastrophic lock-in.
- **Polymorphic Indirection Enables Independent Deployment:** Vector/plugin boundaries let individual components ship or hot-patch without redeploying the monolith.
- **Beware "The Grand Redesign in the Sky":** Total greenfield rewrites stall because legacy maintenance and new features keep moving the target.
- **Avoid Divergent Customer/Regional Forks:** Isolate regional/customer variations behind plugins and configuration rather than code forks.
- **Right-Size Architecture (Avoid Over-Architecture):** Strict layers pointing with control flow still decay, hyped tech (OODB) adds friction, and excessive layers/ceremony can kill delivery speed.
- **Reusable Frameworks Cannot Be Built Up Front:** Build a *usable* framework first, and develop *reusable* frameworks simultaneously alongside **multiple** reusing applications obeying the Dependency Rule.

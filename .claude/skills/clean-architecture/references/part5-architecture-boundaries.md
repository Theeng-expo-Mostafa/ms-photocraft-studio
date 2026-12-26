# Clean Architecture Reference — Part V: Architecture & Boundaries (Ch. 15–29)

Distilled directly from Robert C. Martin's *Clean Architecture* (Chapters 15–29, including Ch. 29 by James Grenning).

---

## Chapter 15: What Is Architecture?

- **Core Strategy:** Architecture shapes component divisions, arrangement, and communication to minimize lifetime cost across **development, deployment, operation, and maintenance** by **leaving as many options open as possible, for as long as possible**—separating high-level **policy** from low-level **details** (I/O, DB, web, frameworks).
- **Architects Must Code:** Active coding lets architects experience the maintenance friction their boundaries impose.
- **Lifecycle Cost Hierarchy:**
  - *Maintenance* is highest cost, driven by **spelunking** (finding where to change) and **risk** (regressions). Clear boundaries and visible use cases reduce both.
  - *Development* structure must match team scale (small team -> clean monolith; multi-team -> well-isolated components).
  - *Deployment* should aim for **single-action deployment** without fragile startup choreography.
  - *Operation* relies on making use cases and runtime intent obvious as first-class landmarks.
- **Pretend Pre-Made Decisions Aren't Made:** Even when management mandates a DB/framework, draw boundaries so the choice stays deferrable and replaceable.
- **Device & Storage Independence:** Abstract physical I/O and disk geometry into linear/logical interfaces (early OCP).

---

## Chapter 16: Independence

- **Four Pillars:** Independent **Use Cases** (visible top-level intent), **Operation** (freedom to move across monolith / threads / processes / services), **Development** (isolated components avoiding Conway's Law collisions), and **Deployment** (immediate single-action drop-in deployment).
- **2D Decoupling (SRP + CCP):**
  - *Horizontal layers:* UI | application-specific business rules | application-independent domain rules | database.
  - *Vertical slices:* Separate use cases (`AddOrder` vs. `DeleteOrder`) cleanly across all layers.
- **True vs. Accidental Duplication:**
  - *True duplication:* Changes always move in lockstep -> **eliminate**.
  - *Accidental duplication:* Looks identical today (e.g., DB row vs. UI ViewModel, or two similar screens) but belongs to different use cases/layers and will diverge -> **keep separate**.
- **Reversible Decoupling Modes:**
  1. **Source-level (Monolith):** Controlled source deps, single address space.
  2. **Deployment-level:** Independently buildable binaries (JAR/DLL/shared lib).
  3. **Service-level:** Network-coupled execution units.
  - *Preferred path:* Decouple cleanly at source level first; stay in-process as long as possible; promote to deployables/services only when real scale or org pressure demands it—and stay able to collapse back down.

---

## Chapter 17: Boundaries: Drawing Lines

- **Plugin Architecture:** Draw boundary lines along **axes of change** (between what matters—core business rules—and what does not—GUI, DB, web, frameworks).
- **Mechanics (DIP + SAP):** Define `DatabaseInterface` inside `BusinessRules`; implement `DatabaseAccess` in the outer `Database` component. Every dependency arrow points away from details toward `BusinessRules`, turning GUI/DB/frameworks into **change-firewall plugins** (like ReSharper -> Visual Studio).
- **Lessons:**
  - *FitNesse:* Deferred web server and DB choices for 18+ months (`MockWikiPage` -> `InMemoryPage` -> `FileSystemWikiPage`; later added `MySqlWikiPage` in 1 day without touching core rules).
  - *Anti-patterns:* Premature physical 3-tier distribution ("3-tier" is a deployment topology, not an architecture) and premature enterprise SOA with coarse domain-object services.

---

## Chapter 18: Boundary Anatomy

| Boundary Type | Communication | Runtime Cost / Chattiness | Key Dependency Rule |
|---|---|---|---|
| **Monolith (Source-level)** | In-process function calls | Very low; chatty OK | High->Low calls use **dynamic polymorphism** (interface + `<DS>` on caller side) to invert compile-time deps. |
| **Deployment Components** | In-process calls across DLL/JAR/shared lib | Very low; chatty OK | Static polymorphism (templates/generics) cannot prevent recompilation cascades; use **dynamic polymorphism**. |
| **Threads** | Scheduling/concurrency only | N/A | **Not an architectural boundary or deployment unit.** |
| **Local Processes** | IPC, sockets, queues, shared memory | Moderate; limit chattiness | High-level process code must never hard-code physical names/addresses/registry keys of lower-level processes. |
| **Services** | Network protocols (HTTP/RPC/messaging) | High (ms–s); minimize chattiness | High-level service code must never embed downstream URIs/physical locations; lower-level services plug into higher-level ones. |

- **Data Structure (`<DS>`) Ownership Rule:** Always define boundary data structures on the **higher-level** side of the boundary.

---

## Chapter 19: Policy and Level

- **Strict Definition of Level:** **Distance from inputs and outputs.**
  - *Lowest level:* Closest to I/O (UI, DB, network, hardware).
  - *Highest level:* Farthest from inputs and outputs ("Central Transform" / core domain rules).
- **Dependency DAG Rule:** Source dependencies (`import`/`using`/`require`) must form a DAG pointing **from lower-level toward higher-level policies**, independent of data flow.
- **Why:** High-level policies change rarely for important reasons; low-level details change frequently for urgent/trivial reasons.
- **Pattern (`Encryption`):** Place `Encrypt` + `CharReader` + `CharWriter` interfaces in the high-level component; place `ConsoleReader` / `ConsoleWriter` in the low-level I/O component plugging inward.

---

## Chapter 20: Business Rules

- **Entities (Enterprise-Wide Critical Business Rules + Critical Business Data):** Rules and data that would exist even manually on paper (e.g., loan interest calculation). Standalone modules completely free of DB, UI, and frameworks.
- **Use Cases (Application-Specific Business Rules):** Automation-specific rules specifying inputs, outputs, and orchestration—**controlling the dance of the Entities**—agnostic to delivery mechanism.
- **Dependency Direction:** `Use Cases -> Entities` (never reverse).
- **Request & Response Models:** Plain, dependency-free data structures.
  - **Never inherit from framework types** (`HttpRequest`, ORM models).
  - **Never embed Entity objects** inside Request/Response models (prevents tramp data and SRP/CCP coupling).

---

## Chapter 21: Screaming Architecture

- Top-level directory and package structure must scream the **business domain and use cases**, never the framework (`models/`, `views/`, `controllers/`).
- **Testability Proof:** Entities and Use Cases must be unit-testable in situ with **no running web server and no connected database**.

---

## Chapter 22: The Clean Architecture

### The Dependency Rule
**Source-code dependencies may point ONLY inward, toward higher-level policies.** No name declared in an outer circle may be mentioned by an inner circle.

### Concentric Layers
1. **Entities (Innermost):** Enterprise-wide Critical Business Rules.
2. **Use Cases:** Application-specific orchestration (`UseCaseInteractor`, `InputBoundary`, `OutputBoundary`, `DataAccessInterface`).
3. **Interface Adapters:** Translators between inner formats and outer formats — GUI MVC (`Controller`, `Presenter`, `View`), `Database Gateways` (all SQL stays here), external API adapters.
4. **Frameworks & Drivers (Outermost):** Web servers, DB engines, UI toolkits, minimal glue code.

### Canonical Boundary Crossing Flow
1. Outer driver -> `Controller` builds plain `InputData` DTO -> calls `InputBoundary` (implemented by `UseCaseInteractor`).
2. `UseCaseInteractor` loads via `DataAccessInterface` (implemented by outer DB gateway), orchestrates `Entities`, builds plain `OutputData` DTO.
3. `UseCaseInteractor` calls `OutputBoundary` (implemented by outer `Presenter`).
4. `Presenter` formats dates/currencies/labels/flags into a plain `ViewModel` DTO (strings, booleans, enums).
5. `View` renders `ViewModel` directly with almost zero logic.

- **Boundary Payload Rule:** Pass only simple isolated DTOs shaped for the **inner circle's convenience**—never raw DB rows or Entity objects.

---

## Chapter 23: Presenters and Humble Objects

Separate hard-to-test I/O code (**Humble Object** — bare pass-through) from easy-to-test logic at every boundary:
1. **GUI Boundary:** `View` (humble, zero branching/formatting) vs. `Presenter` (testable, populates `ViewModel` with display-ready strings/booleans/enums).
2. **Persistence Boundary:** Polymorphic `Database Gateway` interfaces (owned by Use Cases) vs. humble SQL/DB implementations (in Database layer).
3. **ORM / Data Mappers:** Objects hide data behind behavior; data structures expose public data. ORMs are **Data Mappers** and belong strictly inside the **Database layer**, never inside Entities or Use Cases.
4. **Service Boundary:** Humble service listeners (deserialize wire -> DTO) and outbound senders (DTO -> wire).

---

## Chapter 24: Partial Boundaries

When full boundaries (reciprocal ports + DTOs + independent artifacts) conflict with YAGNI, choose deliberately among three partial boundaries:

| Strategy | Mechanics | Trade-off |
|---|---|---|
| **1. Skip the Last Step** | Full reciprocal interfaces & DIP, compiled in **one deployable unit** | Avoids multi-artifact release overhead; requires discipline so wrong-way deps don't creep back. |
| **2. One-Dimensional (Strategy)** | Single-direction `Client -> ServiceBoundary <- ServiceImpl` | Lower setup cost; risk of backchannel reverse dependencies. |
| **3. Facade** | Concrete `Facade` delegating to service classes (no DIP) | Minimal code; `Client` inherits **transitive compile-time dependencies** on all service classes. |

---

## Chapter 25: Layers and Boundaries

- Real systems have **many orthogonal axes of change** (e.g., Hunt the Wumpus: `TextDelivery` -> `Language` -> `GameRules`; `Network` -> `GameRules`; `MoveManagement` -> `PlayerManagement`).
- **API Ownership Rule:** Boundary interfaces are **defined and owned by the upstream (higher-level) policy**, never by the downstream implementer.
- **Inflection-Point Timing Rule:** Neither over-engineer on Day 1 nor ignore coupling forever; monitor change friction continuously and introduce boundaries right when the cost of building becomes less than the cost of ignoring.

---

## Chapter 26: The Main Component

- `Main` is the **dirtiest, lowest-level outer-circle component** acting as composition root / plugin.
- **Nothing in the application depends on `Main`.**
- Confine all DI container bootstrapping, factory wiring, and environment config strictly inside `Main`.
- Support multiple `Main` plugins (`Dev`, `Test`, `Prod`, per-tenant/jurisdiction) without touching business logic.

---

## Chapter 27: Services: Great and Small

- **Services Are Not an Architecture:** Services are just process/network function calls.
- **Two Service Fallacies:**
  1. *Decoupling Fallacy:* Services still couple tightly through shared data schemas and network/compute resources.
  2. *Independent Dev/Deploy Fallacy:* Cross-cutting features break independence whenever services share flows or schemas.
- **The Kitty Problem & Component-Based Services:** Functional microservices fail on cross-cutting features (e.g., adding *kitten delivery* forces coordinated edits across UI, Finder, Selector, Dispatcher). **Solution:** Design each service internally with SOLID/OCP/DIP component boundaries (Template Method / Strategy + inward-pointing feature plugins like `Rides`, `Kittens`) so new cross-cutting features deploy by dropping in new components without editing core service code.

---

## Chapter 28: The Test Boundary

- **Tests Are Outermost System Components:** Depend inward; nothing in production depends on tests; always independently deployable.
- **Fragile Tests Problem -> System Rigidity:** Coupling business-rule tests to volatile details (GUI layouts, login flows) breaks tests en masse and makes engineers fear refactoring.
- **Break 1-to-1 Structural Coupling via a Testing API:**
  - Never mirror every production class/method 1-to-1 in test classes (tests grow more concrete while production grows more abstract).
  - Route business-rule tests through a dedicated **Testing API** (superset of interactors/adapters with superpowers like bypassing auth/DB and forcing states).
  - **Security Isolation:** Package the Testing API in a separate component **never deployed to production**.

---

## Chapter 29: Clean Embedded Architecture (James Grenning)

- **Firmware vs. Software:** Firmware is defined by **hardware dependency**, not Flash storage. Maximize hardware-independent software; minimize hardware-bound firmware.
- **Eliminate the Target-Hardware Bottleneck:** Make core logic compile and unit-test **off-target and off-OS** on developer hosts.
- **Fractal Isolation Layers:**
  1. **HAL (Hardware Abstraction Layer):** Express application services (`Indicate_LowBattery()`, name/value store), never raw GPIO pins or Flash page geometry.
  2. **PAL (Processor Abstraction Layer) & Standard Types:** Ban vendor C extensions/registers from portable code; use standard `<stdint.h>` (wrap vendor type headers behind a target-only shim if needed).
  3. **OSAL (OS Abstraction Layer):** Isolate RTOS/OS threading and message-passing APIs.
- **Header & Build Hygiene:** Keep `.h` files minimal (public contracts only—no private structs/constants); replace scattered `#ifdef` board checks with link-time or runtime HAL substitution.

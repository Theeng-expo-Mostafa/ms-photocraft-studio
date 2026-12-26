# DDIA Reference — Part III: Derived Data (Ch. 10–12) & Glossary

Distilled directly from Martin Kleppmann's *Designing Data-Intensive Applications* (Chapters 10–12 and Glossary).

---

## Core Premise: Systems of Record vs. Derived Data

| Dimension | System of Record (Source of Truth) | Derived Data System |
|---|---|---|
| **Authority** | Canonical state; discrepancies resolve in its favor | Redundant view regenerated from upstream source |
| **Structure** | Usually normalized (each fact stored once) | Denormalized for read patterns (indexes, caches, materialized views, search) |

**Three Processing Archetypes:** Online Services (low latency, high availability) | Batch Processing (bounded input, high throughput) | Stream Processing (unbounded events, low-latency continuous processing).

---

## Chapter 10: Batch Processing

### 1. Unix Philosophy & Single-Machine Batch
- **Uniform Interface & Separation of Logic/Wiring:** Read `stdin`, write `stdout`, compose via shell pipes (late binding / inversion of control). Schema-aware binary formats (Avro, Parquet) fix fragile untyped text parsing.
- **Immutability & Transparency:** Inputs are read-only; inspect intermediate steps, checkpoint, and rerun safely without damaging source data.
- **In-Memory Hash vs. External Merge Sort:** Hash tables fail once distinct keys exceed RAM; external merge sort (like GNU `sort` / LSM-trees) spills sorted runs and merges sequentially beyond RAM.

### 2. Distributed Filesystems (HDFS) & MapReduce
- **HDFS:** Shared-nothing storage on commodity local disks coordinated by a NameNode. Block replication enables compute-to-data locality; erasure coding lowers storage overhead but loses single-node locality.
- **MapReduce Stages:** Split -> Map (stateless, emits `(k, v)`) -> Shuffle (hash-partition, sort on mapper disk, transfer, merge-sort on reducer) -> Reduce (streams values per key to HDFS). Chain multi-stage jobs via DAG schedulers (Airflow, Luigi, Oozie).

### 3. Batch Joins & Skew Mitigation
- **Anti-Pattern — Remote OLTP Lookups in Batch:** Destroys throughput, overloads live DBs, and breaks determinism. **Rule:** Snapshot/ETL dimension tables into distributed storage and join locally.
- **Reduce-Side Sort-Merge Join:** Emit join key from both inputs; use **secondary sort** so dimension record arrives before fact records; reducer streams facts with minimal RAM. Same pattern drives `GROUP BY` and sessionization.
- **Hot Key / Skew Mitigation:**
  - *Skewed/Sharded Join:* Sample or declare hot keys; randomly spray large-side hot records across multiple reducers and **replicate** small-side hot records to all of them.
  - *Skewed GROUP BY:* **Two-stage aggregation** (Stage 1 partial aggregation on random reducers; Stage 2 merge by real key).
- **Map-Side Joins (Zero Shuffle/Sort — Faster When Layout Matches):**
  - *Broadcast Hash Join:* Small input fits in RAM/local index and loads into every mapper.
  - *Partitioned Hash Join:* Same partition count, join key, and hash function on both sides.
  - *Map-Side Merge Join:* Same partitioning **and** same sort order on both sides.

### 4. Outputs of Batch Workflows & Beyond MapReduce
- **Building Serving Stores Offline (Immutable Cutover):** Build search indexes (Lucene) or read-only KV files offline in batch jobs, copy to serving nodes, and **atomically swap**—never write record-by-record into live OLTP DBs (breaks all-or-nothing guarantees and risks speculative-execution duplicates). Immutable outputs give instant human-error rollback.
- **Data Lake (Schema-on-Read / Sushi Principle):** Preserve raw data first; decouple collection from modeling across teams.
- **Dataflow Engines (Spark, Flink, Tez):** Execute multi-stage workflows as a single **operator DAG** (avoiding MapReduce's stage barriers, redundant mappers, and HDFS materialization of ephemeral state).
  - **Fault Tolerance & Determinism Rule:** Recompute lost state via lineage (Spark RDDs) or restore operator checkpoints (Flink). **Operators must be strictly deterministic** (seeded RNGs, no wall-clock reads, deterministic iteration order) or cascading restarts are required.
- **Iterative Graphs (Pregel / BSP):** Vertex-centric supersteps passing edge messages. Benchmark single-machine RAM/disk (e.g., GraphChi) first—arbitrary partitioning creates massive cross-node chatter.

---

## Chapter 11: Stream Processing

### 1. Event Streams & Messaging Systems
An **event** is a small, immutable, timestamped record pushed by producers to topics for consumers. Always decide explicitly: (1) what happens when producers outpace consumers (**drop**, **buffer**, or **backpressure/flow control**), and (2) durability vs. latency on crashes.

| Mechanism | Examples | Storage & Ordering | Best Fit / Key Hazard |
|---|---|---|---|
| **Direct** | UDP, ZeroMQ, Webhooks | No broker; direct push | Ultra-low latency / approximate metrics; crashes lose buffered events |
| **Message Broker (AMQP/JMS)** | RabbitMQ, ActiveMQ | Transient; deletes on consumer ack | Task queues / async RPC. **Hazard:** Load balancing + crash redelivery **reorders** messages |
| **Partitioned Log-Based Broker** | Kafka, Kinesis | Durable append-only disk segments; consumer **offsets** | Ordered streams, CDC, event sourcing, replayable fan-out. **Constraints:** Total order only *within* a partition; max parallelism = partition count; slow msg blocks partition |

### 2. Databases, CDC, Event Sourcing & CQRS
- **Dual-Writes Anti-Pattern:** Writing to DB + search + cache from app code causes silent **ordering race conditions** (`A->B` vs. `B->A`) and **partial failures**.
- **Change Data Capture (CDC):** Make one DB the single leader and stream its write log (WAL/binlog/oplog via Debezium/Kafka Connect) to derived stores. Bootstrap new stores via **consistent initial snapshot + log offset** or **log compaction** (retain latest per key + null **tombstones** for deletes).
- **Event Sourcing vs. CDC:** CDC emits low-level row diffs; Event Sourcing writes immutable domain-intent facts (retaining full history; uses periodic state snapshots instead of key compaction).
  - **Commands vs. Events:** Validate a **command** synchronously (e.g., uniqueness check) *before* appending an immutable **event**, or split into `tentative` + `confirmed` events.
- **State-Stream Duality & CQRS:** State is the time integral of the event stream; changelog is the time derivative of state. Separate write event log from read-optimized derived views (**CQRS**). Remember privacy/legal deletion ("excision") is hard in immutable logs.

### 3. Time, Windows, Stream Joins & Fault Tolerance
- **Event Time vs. Processing Time:** Always window analytics by **event time** (processing time corrupts replays and creates false spikes during catch-up).
  - *Stragglers:* Drop past watermark + monitor dropped count, OR emit **corrections/retractions**.
  - *Offline Mobile/Client Clocks:* Record **3 timestamps** (`t_event_device`, `t_send_device`, `t_recv_server`); estimate offset = `t_recv_server - t_send_device` and adjust `t_event_device`.
- **Window Types:** **Tumbling** (fixed non-overlapping) | **Hopping** (fixed size + fixed overlap) | **Sliding** (continuous delta around events) | **Session** (inactivity gap timeout).
- **Three Stream Joins:**
  1. **Stream-Stream (Window Join):** Indexed bounded-window state on both streams (e.g., search + click by `session_id`).
  2. **Stream-Table (Enrichment):** Local table replica updated via CDC changelog (infinite window; avoids remote DB calls).
  3. **Table-Table (Materialized View):** Subscribe to both changelogs (`(u*v)' = u'v + uv'`).
  - *Determinism / SCD:* Assign every dimension change a unique **version ID** referenced by fact events (restores replay determinism, disables key compaction).
- **Fault Tolerance ("Effectively-Once"):**
  - *Microbatching* (Spark Streaming) or *distributed barrier checkpointing* (Flink) protect internal state, **not** external side effects.
  - Combine **scoped atomic commit** (offset + state + output) with **idempotent sinks** (store monotonic input offset alongside output) + **deterministic replay** + **fencing tokens** against zombie failover tasks.

---

## Chapter 12: The Future of Data Systems

### 1. Data Integration, Ordering & Unified Architectures
- **Log-Derived Data vs. 2PC/XA:** Distributed transactions amplify faults (one dead participant blocks/aborts everything); async ordered logs contain faults locally while sacrificing synchronous timeliness.
- **Limits of Total Order:** Total order broadcast = consensus (single-leader bottleneck); breaks across partitioned logs, multi-leader datacenters, independent services, and offline clients. Capture cross-entity causality via logical timestamps or logging read-state event IDs.
- **Lambda vs. Unified (Kappa/Flink/Beam):** Avoid Lambda's duplicate business logic across separate batch + stream codebases; unify using replayable historical logs + exactly-once checkpoints + event-time windowing.

### 2. Unbundling Databases & Reactive Dataflow ("Database Inside-Out")
- Organization-wide CDC + stream/batch pipelines mirror how a single database maintains secondary indexes and materialized views.
- Prefer **unbundling writes via durable logs** over federated read-only wrappers when bridging disparate stores—but **never unbundle prematurely** if one integrated database suffices.
- Replace synchronous microservice RPC chains with local **stream-table joins** over subscribed changelogs (*the fastest, most reliable RPC is no RPC*).
- **Extend Write Path to Clients (Reactive UI / Offline-First):** Treat local device storage as a replica/cache and UI as a materialized view over client state; push updates via WebSockets/SSE with **consumer offsets** so offline clients catch up cleanly.
- Model read queries as events joined against state partitions when provenance/causality matters.

### 3. End-to-End Correctness, Integrity vs. Timeliness & Auditing
- **The End-to-End Argument:** Low-level TCP/ACID/2PC/stream exactly-once guarantees **cannot** stop duplicate client retries on flaky networks.
  - **Mandatory Pattern:** Generate a unique **client-side idempotency / request ID**, propagate it end-to-end, and enforce deduplication atomically at final storage (`UNIQUE(request_id)`).
- **Uniqueness & Multi-Partition Atomicity Without 2PC:**
  - Partition the log by the unique key (`hash(username)`) for single-threaded deterministic acceptance/rejection.
  - Model multi-partition transfers as: atomic single-event request log (keyed by `request_id`) -> deterministic `debit(payer, request_id)` + `credit(payee, request_id)` -> deduplicated account processors.
- **Integrity Outranks Timeliness:**
  - *Timeliness violation* = temporary staleness (eventual consistency).
  - *Integrity violation* = permanent corruption/loss (perpetual inconsistency).
  - Reserve synchronous coordination strictly for irreversible high-cost constraints; handle loosely enforceable constraints asynchronously with **compensating/apology workflows** (needed for physical-world faults anyway).
- **Trust, But Verify (Continuous Auditing):** Silent disk/RAM bit-flips, DB bugs, and app bugs happen. Continuously scrub replicas, drill **backup restores**, audit derived state from immutable logs, and use cryptographic proofs (Merkle trees / hash chains) where high assurance is required.

### 4. Ethics, Bias, Privacy & Data as a Toxic Asset
- Audit automated decisions for proxy-feature bias, feedback loops, and individual appeal/recourse (avoid creating an "algorithmic prison").
- Privacy is a **decision right**, not secrecy; beware hollow consent under lock-in.
- Treat personal data as a **toxic/hazardous asset**: minimize collection, plan retention/deletion lifecycles, and enforce cryptographic access control.

---

## Core DDIA Glossary (Quick Lookup)

- **Atomic:** Concurrency: appears instantaneous; Transactions: all-or-nothing commit/abort despite faults.
- **Backpressure (Flow Control):** Slowing/blocking an upstream producer when downstream cannot keep pace.
- **Byzantine Fault:** Arbitrary, contradictory, or malicious node misbehavior.
- **Causality:** *Happens-before* dependency between events.
- **Consensus:** Distributed nodes reaching durable agreement on a single decision despite faults.
- **Derived Data:** Dataset generated via repeatable transformation from a System of Record; rebuildable if lost.
- **Deterministic:** Pure function producing identical output for identical input (no clocks, unseeded RNG, external I/O).
- **Idempotent:** Repeated execution yields the exact same end state as executing once.
- **Linearizable:** Recency guarantee making distributed copies behave like one atomic single copy in real time.
- **Log:** Append-only sequence on disk (WAL, LSM segment, replication stream, event broker).
- **OLTP vs. OLAP:** Low-latency indexed small-record queries vs. large-volume analytical scans/aggregations.
- **Quorum:** Minimum nodes required to agree/respond for an operation to succeed.
- **Serializable:** Strongest isolation: concurrent transactions yield the same result as *some* serial order.
- **Shared-Nothing:** Independent nodes with private CPU/RAM/disk communicating only over a network.
- **Skew:** Uneven load concentration (hot spots) or unexpected ordering/timing anomalies (read/write/clock skew).
- **Split Brain:** Two nodes simultaneously acting as leader, risking conflicting writes and broken safety.
- **System of Record:** Authoritative source-of-truth datastore where facts are first recorded.
- **Timeout:** Inferring a possible fault from missing response—fundamentally ambiguous vs. slow network.
- **Total Order:** Complete ranking of any two events (unlike *partial order* where concurrent events are incomparable).
- **2PC vs. 2PL:** 2PC = coordinator atomic commit across nodes; 2PL = pessimistic locking for single/multi-node serializability.

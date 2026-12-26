---
name: designing-data-intensive-applications
description: Data systems, storage, distributed reliability, and architecture reference distilled from Martin Kleppmann's "Designing Data-Intensive Applications" (Chapters 1-12 & Glossary). Use whenever designing or reviewing databases, schemas, data models, encoding/evolution, APIs/RPCs, replication, partitioning, transactions/isolation, distributed failure handling, timeouts, retries/idempotency, caches, queues, CDC, event sourcing, batch/stream pipelines, or offline-first/sync architectures.
---
# Designing Data-Intensive Applications (DDIA) Reference Skill

Grounds data modeling, storage, networking, concurrency, reliability, and distributed systems engineering in Martin Kleppmann's *Designing Data-Intensive Applications* (Parts I–III, Chapters 1–12 & Glossary).

## Core Engineering Laws (Apply on Every Design & Review)

1. **Design for Partial Failures, Human Errors & Tail Latency (Ch. 1, 8):**
   - Separate **faults** from **failures**; inject faults to verify error-handling paths; build fast rollbacks, sandboxes, and data recomputation paths (human misconfig is the #1 outage cause).
   - Measure **client-side p50/p95/p99/p999** using open-loop load tests and aggregatable histograms (**never average percentiles**); beware **head-of-line blocking** and **tail-latency amplification**.
   - **Never** use wall clocks (`CLOCK_REALTIME`) for timeouts, durations, or write ordering—use **monotonic clocks** for local durations and **logical clocks / sequence numbers** for ordering.
   - Treat every distributed lock/lease as unsafe unless paired with **storage-enforced monotonic fencing tokens** (any process can freeze in GC/VM pause right after checking a lease).
2. **Choose Data Models & Storage Engines by Access Pattern (Ch. 2–3):**
   - Match model to structure: uniform M:1/M:N joins -> **Relational**; bounded 1:N trees fetched whole -> **Document**; dense variable-hop M:N -> **Graph**. Normalize human-meaningful strings behind immutable IDs.
   - Understand index write amplification: **LSM-trees** (RocksDB/Cassandra) excel at sequential writes & density but risk **compaction stalls** and write-overload disk fills (enable Bloom filters & monitor compaction lag); **B-trees** excel at predictable read latency and transactional range locks.
   - Isolate **OLAP** scans from **OLTP** via ETL into **column-oriented** storage (Parquet/warehouse) sorted by primary range predicate + high RLE compression.
3. **Evolve Schemas & Dataflows Safely Without Downtime (Ch. 4):**
   - **Ban language-specific serializers** (`pickle`, `Serializable`, `Marshal`) from storage, RPC, and queues (security RCE + versioning lock-in).
   - Maintain **backward + forward compatibility** across rolling upgrades: in Protobuf/Thrift keep new fields `optional`/defaulted and never change/reuse tags; in Avro require defaults on add/remove; in JSON encode 64-bit IDs as strings ($>2^{53}$ precision loss).
   - Guard against **read-modify-write stripping unknown fields** in DBs and message consumers.
   - **RPC != Local Function Call:** Design every network call for drops, ambiguous timeouts, variable latency, and **idempotent retries**.
4. **Never Assume Stronger Consistency/Isolation Than Your Engine Delivers (Ch. 5–7, 9):**
   - Async replication has unbounded lag: explicitly design **Read-Your-Writes**, **Monotonic Reads**, or **Consistent Prefix Reads** where UX requires them.
   - Never assume leaderless quorums ($w+r>n$) imply linearizability, and **never use LWW on mutable keys** unless silent data loss is acceptable.
   - Never use `hash(key) mod N` or non-deterministic language hashes for sharding; guard automatic rebalancing against cascading failures.
   - Verify vendor isolation semantics (**MySQL `REPEATABLE READ` allows lost updates; Oracle `SERIALIZABLE` is only Snapshot Isolation**). Guard against **lost updates** (atomic ops / `SELECT FOR UPDATE`) and **write skew / phantoms** (true `SERIALIZABLE` via SSI or 2PL with indexed predicates).
   - Pay the latency/availability tax of **linearizability / consensus** (ZooKeeper/etcd, never DIY) only for locks, leader election, hard uniqueness/balance invariants, and cross-channel storage+queue races; avoid heterogeneous **2PC/XA** where possible.
5. **Eliminate Dual Writes — Derive State via Ordered Logs & End-to-End Idempotence (Ch. 10–12):**
   - **Never dual-write** to DB + search + cache from app code (silent ordering races & partial failure). Derive secondary stores from one **System of Record** via **CDC** or **Event Sourcing** over partitioned durable logs (Kafka/Kinesis) or atomic offline batch cutovers.
   - Window stream analytics by **event time** (not processing time) with explicit straggler policies and 3-timestamp adjustment for offline clients.
   - **End-to-End Argument:** Network/DB/stream "exactly-once" cannot stop client retry duplicates—generate a **client-side idempotency / request ID**, carry it end-to-end, and enforce deduplication at final storage.
   - **Integrity Outranks Timeliness:** Preserve strong integrity (atomic single-event writes, deterministic derivation, continuous auditing, backup-restore drills) while decoupling synchronous coordination via compensating workflows wherever domain tolerances allow.
   - Treat personal data as a **hazardous asset**: minimize collection, plan deletion/retention, audit models for proxy bias & feedback loops.

## Data Systems Design & Review Checklist

Before approving any storage, API, concurrency, sync, or pipeline design, verify:
- [ ] **Failure & Retry Safety:** Are all network calls, retries, and sinks protected by **end-to-end client request/idempotency IDs** and bounded timeouts using monotonic clocks?
- [ ] **Concurrency & Isolation:** Are multi-row invariants protected against lost updates, write skew, and phantoms under the *actual* DB engine's isolation semantics?
- [ ] **No Dual Writes:** Are caches, indexes, and secondary stores derived asynchronously via CDC/event log or rebuilt atomically—never updated via uncoordinated dual writes?
- [ ] **Schema Evolution:** Are encodings backward- and forward-compatible across rolling upgrades without read-modify-write stripping unknown fields or truncating 64-bit integers?
- [ ] **No Silent Data Loss:** Are LWW, sloppy quorums, unmonitored LSM compaction, and unfenced distributed leases eliminated from integrity-critical paths?
- [ ] **Observability & Verification:** Are client-side p95/p99 histograms, replication/consumer lag, backup-restore drills, and integrity audits planned?

## Detailed Chapter References (Load On Demand)

Use `get_skill_resources` when deep mechanics, comparison tables, or edge cases are needed:

- `references/part1-foundations-storage-encoding.md` — **Part I (Ch. 1–4):** Reliability/Faults/Chaos, Load & Percentiles/Tail Latency Amplification, Relational vs. Document vs. Graph & Query Languages, Hash/LSM-Tree/B-Tree trade-offs, Secondary/Multi-Column/Full-Text/In-Memory Indexes, OLTP vs. OLAP & Columnar Compression, Protobuf/Thrift/Avro schema evolution rules, REST vs. RPC vs. Async Messaging.
- `references/part2-distributed-data.md` — **Part II (Ch. 5–9):** Single-Leader/Multi-Leader/Leaderless Replication, Failover & Lag Guarantees, Quorums/Sloppy Quorums/Version Vectors, Partitioning & Secondary Indexes & Rebalancing, ACID/MVCC/Isolation Anomaly Matrix (Read Committed, SI, Lost Updates, Write Skew, Phantoms, 2PL, SSI), Unreliable Networks/Clocks/Pauses/Fencing Tokens, Linearizability/CAP/Causality/Lamport/Total Order Broadcast, 2PC/XA vs. Raft/Paxos/Zab & ZooKeeper/etcd.
- `references/part3-derived-data-glossary.md` — **Part III (Ch. 10–12) & Glossary:** Systems of Record vs. Derived Data, Unix Philosophy, MapReduce/Joins/Skew/Dataflow Engines/Pregel, Messaging Brokers vs. Log-Based Brokers, CDC/Event Sourcing/CQRS, Event Time/Windows/Stream Joins/Effectively-Once, Unbundling Databases/Reactive Offline-First UI, End-to-End Argument/Integrity vs. Timeliness/Auditing/Ethics, and Core Glossary.
# DDIA Reference — Part I: Foundations, Storage & Encoding (Ch. 1–4)

Distilled directly from Martin Kleppmann's *Designing Data-Intensive Applications* (Part I, Chapters 1–4).

---

## Chapter 1: Reliable, Scalable, and Maintainable Applications

### 1. Reliability: Faults vs. Failures
- **Fault** (one component deviates) != **Failure** (whole system stops serving users). Build **fault-tolerant** systems that stop faults from escalating into failures (except **security compromises**, which must be prevented up front).
- **Chaos Testing:** Deliberately inject faults (e.g., killing processes) so error-handling paths stay verified.

| Fault Class | Traits | Key Mitigations |
|---|---|---|
| **Hardware Faults** | Mostly uncorrelated; ~1 disk/day in 10k-disk clusters; cloud VMs terminate unexpectedly | Hardware redundancy + **multi-machine software fault tolerance** enabling zero-downtime rolling upgrades |
| **Software Errors** | **Systematic & correlated** across nodes (poison pills, leap seconds, cascading slowdowns) | Audit hidden assumptions, process isolation, crash-only restarts, runtime invariant self-checks, telemetry |
| **Human Errors** | #1 cause of outages (misconfigs dominate; hardware is ~10–25%) | Ergonomic APIs, realistic non-prod sandboxes, thorough tests, **fast rollback**, gradual rollouts, data recomputation tools |

### 2. Scalability: Load, Percentiles & Tail Latency
- Quantify scalability with explicit **load parameters** (read/write ratio, payload size, fan-out skew — e.g., Twitter hybrid: push fan-out on write for normal users, pull-merge at read time for celebrities with 30M+ followers).
- **Online = Response Time; Batch = Throughput.** Never trust arithmetic mean; measure **client-side** **p50 / p95 / p99 / p999** using open-loop load generators (avoid coordinated omission).
- **Head-of-Line Blocking:** Slow requests saturate concurrency and stall fast requests behind them.
- **Tail Latency Amplification:** Parallel backend fan-out waits for the **slowest** call, multiplying tail slowdowns.
- **Aggregation Rule:** Compute rolling percentiles via **t-digest / HdrHistogram / forward decay**; **never average percentiles** — merge raw histograms.
- **Vertical vs. Horizontal Scaling:** Start vertical for stateful DBs until cost/HA forces horizontal shared-nothing distribution; expect re-architecture at every ~10x load order of magnitude.

### 3. Maintainability
- **Operability** (telemetry, sane defaults + overrides, predictable mental model, zero single-machine dependency)
- **Simplicity** (eliminate accidental complexity via clean abstractions)
- **Evolvability** (make architectural and schema changes safe and cheap)

---

## Chapter 2: Data Models and Query Languages

### 1. Relational vs. Document vs. Graph

| Dimension | Relational (SQL) | Document (JSON/BSON) | Graph (Property / Triple-Store) |
|---|---|---|---|
| **Best Fit** | Uniform records, moderate M:1 / M:N joins, OLTP | Self-contained 1:N trees fetched whole | Highly interconnected heterogeneous M:N networks |
| **Joins** | First-class + query optimizer | Weak/absent; denormalization pushes sync to app | First-class variable-hop traversals (`*0..`) |
| **Schema** | **Schema-on-write** (static) | **Schema-on-read** (dynamic — still has an implicit schema!) | Flexible vertices & typed edges |
| **Locality** | Multi-table seeks (unless interleaved/cluster tables) | High locality for whole doc; bad for partial reads or growing docs | Adjacency index locality |

- **Normalize Human Strings Behind Immutable IDs:** Avoids duplication drift, enables localization and single-place updates.
- **Schema Migration Trap:** `ALTER TABLE ADD COLUMN` is fast metadata-only in most RDBMSes, **except** older/standard MySQL full-table copies — use `gh-ost` / `pt-online-schema-change`. Leave backfills nullable/lazy when rewriting every row is too costly.
- **Data Locality Rule:** Keep documents small and bounded; unbounded arrays or size-growing updates force full document rewrites.

### 2. Query Languages
- **Prefer Declarative (SQL, Cypher, SPARQL, Datalog, aggregation pipelines) over Imperative Loops:** Concise, hides physical storage layout so indexes/optimizers evolve freely, and naturally parallelizable.
- **MapReduce Querying:** Pure `map` + `reduce` functions allow retries/reordering, but are harder to optimize than declarative pipelines.
- **Graph Queries:** **Cypher** (property graphs, `WITHIN*0..` beats verbose SQL `WITH RECURSIVE`), **SPARQL** (RDF triples `(subject, predicate, object)`), **Datalog** (composable recursive rules).

---

## Chapter 3: Storage and Retrieval

Every **index** speeds reads at the unavoidable cost of **slowing writes**.

### 1. OLTP Storage Engines
- **Hash Indexes (Bitcask):** Append-only segmented log + in-memory hash map + background compaction + tombstones + checksums. Fast sequential writes, **but all keys must fit in RAM and range queries are impossible**.
- **SSTables & LSM-Trees (RocksDB, LevelDB, Cassandra, HBase, Lucene):**
  - Write -> WAL + in-memory balanced tree (**memtable**) -> sequential flush to sorted immutable **SSTable** -> background compaction (**size-tiered** vs. **leveled**).
  - Use **Bloom filters** to skip absent keys without reading every SSTable; sparse in-memory index + compressed blocks.
- **B-Trees (RDBMSes):** Fixed-size pages (4 KB) updated **in place**; protected by **WAL** (crash recovery) and **latches** (concurrency); optional Copy-on-Write (LMDB) or B+ tree key abbreviation.

| Dimension | LSM-Tree | B-Tree |
|---|---|---|
| **Writes** | Faster sequential writes; lower write amp on write-heavy workloads | Random page overwrites; >=2x write amp (WAL + full page) |
| **Reads** | Slower / higher variance (checks memtable + multiple SSTables) | Faster & predictable single $O(\log n)$ lookup |
| **Space** | Higher density (block compression, no half-full split pages) | Internal page fragmentation |
| **Key Hazards** | **Compaction I/O stalls** (p99/p999 spikes) & **sustained write overload** filling disk if compaction lags (monitor compaction lag!) | Lower write throughput on random writes |
| **Transactions** | Harder (key spans segments) | Ideal for attaching range locks directly to canonical tree nodes |

### 2. Secondary, Multi-Column, Full-Text & In-Memory Indexes
- **Heap File** (pointer to unordered row; size-growing move needs forwarding pointer/index updates) vs. **Clustered Index** (whole row stored inside PK leaf, e.g. InnoDB) vs. **Covering Index** (index-only reads with extra write/storage cost).
- **Concatenated Index `(A, B)`:** Works for `A` and `(A, B)`, **useless for `B`-only**. For 2D/geospatial ranges, use **R-trees** (PostGIS/GiST) or space-filling curves.
- **Full-Text (Lucene):** SSTable-like term dictionary + in-memory FST / Levenshtein automaton for typo-tolerant fuzzy search.
- **In-Memory DBs:** Faster primarily by **avoiding disk encoding/decoding CPU overhead** and enabling rich in-memory structures (sets, queues), not merely avoiding disk reads (OS page cache already caches hot blocks). Use **anti-caching** when data exceeds RAM.

### 3. OLTP vs. OLAP & Column-Oriented Storage
- **OLTP** (few rows by index, disk-seek bottleneck, latest state) vs. **OLAP** (scan billions of rows across 4–5 of 100+ columns, disk/memory bandwidth bottleneck, historical events). Isolate OLAP via **ETL** into a **Star/Snowflake** warehouse.
- **Column-Oriented Storage (Parquet, Vertica, Redshift):** Stores each column in separate aligned files so queries read only referenced columns. *(Note: Bigtable/Cassandra "column families" are NOT column-oriented!)*
- **Compression & Vectorization:** Low-cardinality columns compress via **bitmap encoding + RLE**, enabling direct bitwise `AND`/`OR` filtering and tight **SIMD/L1-cache vectorized loops**.
- **Sort Order:** Sort entire rows by primary + secondary keys (e.g., `date_key`, `product_sk`) for range pruning + max RLE compression on the first sort key. Writes buffer in an LSM-style in-memory store before merging into sorted column files. Always keep raw facts alongside **materialized views / OLAP data cubes**.

---

## Chapter 4: Encoding and Evolution

To support **rolling upgrades** and un-upgraded clients, enforce:
- **Backward Compatibility:** New code reads old data.
- **Forward Compatibility:** Old code reads new data (safely skipping unknown fields).

### 1. Format Rules & Hazards
- **Ban Language-Specific Serializers** (`java.io.Serializable`, Python `pickle`, Ruby `Marshal`) from durable storage, RPC, queues, and actors: language lock-in, **critical RCE security risk**, poor versioning, slow/bloated.
- **JSON / XML / CSV:** Great for cross-org interchange, but JSON lacks int vs. float and truncates integers $> 2^{53}$ in JS (send 64-bit IDs as strings!), lacks binary strings (Base64 = +33% bloat), and CSV escaping is fragile.
- **Protocol Buffers & Thrift (Tag-Based Binary):**
  - Renaming fields is **safe**; changing tag numbers is **forbidden**.
  - Added fields **must be `optional` or defaulted** (never `required`).
  - Only `optional` fields may be removed; **never reuse a deleted tag number**.
  - Widening `int32` -> `int64` breaks forward compatibility if old code truncates.
- **Apache Avro (Writer's vs. Reader's Schema by Field Name):**
  - Best for dynamically generated schemas; zero tags on wire.
  - Adding or removing fields is **only safe if the field has a default value**; nullable unions must list the default's type first (`union { null, long } = null`).
  - Renaming via aliases & adding union branches are **backward-compatible only**.
  - Deliver writer's schema via container file headers (batch), per-record schema-registry IDs (DBs/Kafka), or connection handshake (RPC).

### 2. Three Modes of Dataflow
1. **Via Databases:** Requires **both backward & forward compatibility**.
   - **Critical Bug — Read-Modify-Write Stripping Unknown Fields:** Old code decodes a record written by new code into a rigid object, modifies one field, and writes it back—silently erasing new fields! Preserve unknown fields or use partial updates.
2. **Via Services (REST vs. RPC):**
   - Servers usually upgrade before clients -> need **backward compat on requests** and **forward compat on responses**. Use REST/JSON for public/external APIs; schema-backed binary RPC (gRPC/Protobuf) for high-throughput internal traffic.
   - **6 Reasons RPC != Local Call:** (1) Unpredictable network/node drops; (2) Timeout ambiguity (did it execute?); (3) Duplicate execution on retry (requires **idempotence**); (4) Wildly variable latency; (5) Pass-by-value encoding cost; (6) Cross-language type mismatches.
3. **Via Async Message-Passing (Brokers & Distributed Actors):**
   - Brokers buffer spikes, auto-redeliver, decouple discovery, and enable fan-out. Use backward+forward compatible payloads; watch out for republishing consumers stripping unknown fields and actor defaults (swap Akka's Java serializer for Protobuf).

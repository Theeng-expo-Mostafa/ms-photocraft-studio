# DDIA Reference — Part II: Distributed Data (Ch. 5–9)

Distilled directly from Martin Kleppmann's *Designing Data-Intensive Applications* (Part II, Chapters 5–9).

**Shared-Nothing Premise:** Horizontal scale combines **Replication** (redundancy, read scaling, geo-latency — Ch. 5) and **Partitioning** (storage & write scaling — Ch. 6) across independent commodity nodes over an unreliable network.

---

## Chapter 5: Replication

### 1. Single-Leader Replication
- **Sync vs. Semi-Sync vs. Async:** Fully sync stalls globally on any single follower outage; **semi-sync** (1 sync follower + async rest) guarantees >=2 copies; **fully async** risks losing unreplicated writes on leader loss.
- **Zero-Downtime Follower Setup:** Consistent MVCC snapshot -> copy -> stream log from exact **LSN / binlog offset** -> catch up.
- **Failover Hazards:**
  1. Unreplicated write loss under async failover.
  2. **Cross-system inconsistency** (promoted lagging DB reuses autoincrement PKs already referenced in Redis/search).
  3. **Split brain** (two leaders accept conflicting writes) -> defend with fencing/STONITH (careful not to shoot both).
  4. **Timeout trap:** Too short causes spurious failover storms during load spikes.
- **Replication Logs:** Avoid statement-based (`NOW()`, `RAND()`, UDFs break); WAL shipping couples versions and blocks rolling upgrades; **logical (row-based) logs** decouple storage versions and feed CDC cleanly; triggers add high overhead.

### 2. Replication Lag Guarantees (Eventual Consistency Is Unbounded)
| Guarantee | Anomaly Prevented | Implementation Pattern |
|---|---|---|
| **Read-Your-Writes** | User edits profile, reloads lagging follower, thinks edit vanished | Route own-editable reads to leader; read from leader for $T$ sec after write; or pass client write timestamp/LSN and wait/reroute. *(Cross-device needs centralized timestamp & same-DC routing.)* |
| **Monotonic Reads** | Refresh hits fresh follower then lagging follower ("time goes backward") | Pin each user to the same replica (`hash(user_id)`), rerouting only on failure. |
| **Consistent Prefix Reads** | Observer sees answer before question across differently lagging partitions | Co-locate causally related writes in one partition, or track causal dependencies explicitly. |

### 3. Multi-Leader & Leaderless Replication
- **Multi-Leader:** Justified for **multi-DC local write latency**, **offline-capable clients**, and **collaborative editing** (not single-DC). Breaks autoincrement keys, triggers, and constraints.
  - *Conflict handling:* Prefer **conflict avoidance** (route a record to its home DC). Otherwise use convergent resolution: **CRDTs**, mergeable Git-like structures, **OT**, or explicit sibling preservation. **Avoid LWW** (silent data loss). In **all-to-all** topologies, writes can overtake earlier writes (`UPDATE` before `INSERT`) -> needs **version vectors**.
- **Leaderless (Dynamo-Style — Riak, Cassandra, Voldemort):** Parallel client/coordinator reads & writes + **read repair** (hot keys) + **anti-entropy** (cold keys).
  - **Quorum $w + r > n$ Does NOT Guarantee Linearizability or Zero Stale Reads:** Broken by (1) **sloppy quorums / hinted handoff** (write availability only, not freshness), (2) concurrent writes + LWW clock skew, (3) concurrent read/write, (4) partial failed writes ($<w$ acks are *not* rolled back), (5) node restored from stale backup, (6) strict-quorum timing races without sync read repair.
  - **Concurrency Tracking:** Track *happens-before* via **version vectors** (Dotted Version Vectors) and **tombstones** for deletes (preventing cart resurrection). LWW is safe **only** for immutable write-once keys (UUID per write).

---

## Chapter 6: Partitioning (Sharding)

### 1. Primary-Key Partitioning
- **Key-Range:** Efficient range queries, **high hot-spot risk on monotonic keys** (timestamps -> prefix with high-cardinality dimension like `sensor_id:timestamp`).
- **Hash of Key:** Uniform distribution (use deterministic MD5/FNV — **never** Java `hashCode()` / Ruby `#hash`), loses range queries, still vulnerable to single celebrity hot key (mitigate via salted keys `00..99` + fan-out read merge).
- **Compound Key (Cassandra):** Hash partition key + sorted clustering columns -> fast range scans within one entity.

### 2. Secondary Indexes & Rebalancing & Routing
- **Local (Document-Partitioned) Secondary Index:** Fast single-partition writes; **expensive scatter-gather reads** with tail-latency amplification.
- **Global (Term-Partitioned) Secondary Index:** Fast single-partition reads; slower multi-partition writes, typically **asynchronously updated**.
- **Rebalancing:** **NEVER use `hash(key) mod N`** (moves almost all data when $N$ changes). Use:
  - *Fixed partitions* (e.g., 1,000 partitions across 10 nodes — size carefully for growth),
  - *Dynamic splitting/merging* (HBase/MongoDB — **pre-split** empty tables), or
  - *Proportional to nodes* (Cassandra vnodes).
  - **Beware fully automatic rebalancing + automatic failure detection:** Overloaded node declared dead -> heavy rebalance -> cascading cluster failure. Prefer human-in-the-loop approval or strict rate limits.
- **Request Routing:** Any-node gossip forwarding (Cassandra/Riak), stateless routing tier (`mongos`), or ZooKeeper-subscribed partition-aware clients (Kafka/HBase).

---

## Chapter 7: Transactions

- **ACID Reality:** **A** = abortability on fault; **C** = application invariants (not a DB property alone); **I** = isolation (rarely serializable by default); **D** = WAL + replication + historical backups (SSDs fail `fsync` & develop bad blocks; silent corruption replicates).
- **Retry Hazards:** Lost commit ack -> duplicate execution (**needs idempotency**); retry storms -> cap + exponential backoff; retry only transient faults; external side effects don't roll back.

### Isolation Level & Anomaly Matrix

| Isolation Level (Vendor Traps!) | Dirty Read | Dirty Write | Read Skew | Lost Update | Write Skew | Phantoms (R/W) |
|---|---|---|---|---|---|---|
| **Read Committed** *(Postgres/Oracle/SQL Server default)* | No | No | Yes | Yes | Yes | Yes |
| **Snapshot Isolation / MVCC** *(Postgres/MySQL: "Repeatable Read"; Oracle: "Serializable")* | No | No | No | **Postgres/Oracle/SQL Server: No; MySQL InnoDB: YES!** | **Yes** | **Yes** |
| **Serializable** *(Postgres SSI; MySQL/SQL Server 2PL; VoltDB Serial)* | No | No | No | No | No | No |

*Always verify exact engine guarantees—SQL-92 names are notoriously misleading!*

- **Preventing Lost Updates:** Prefer DB **atomic updates** (`SET x = x + 1`), explicit **`SELECT ... FOR UPDATE`**, SI auto-detection (where supported), or verified current-value **CAS** (beware stale MVCC snapshot evaluation!).
- **Write Skew & Phantoms:** Two txns read overlapping premise rows (or absence of rows = **phantom**, so nothing exists to lock!) and write disjoint rows, breaking a cross-row invariant (on-call doctor, double-booking, double-spend). Avoid **materializing conflicts** unless no true serializable isolation exists.
- **Implementing Serializability:**
  1. **Actual Serial Execution** (VoltDB, Redis Lua, Datomic): Single thread, zero locks; requires **non-interactive stored procs**, in-RAM working set, and clean single-partitioning.
  2. **Two-Phase Locking (2PL / SS2PL)** (MySQL/SQL Server `SERIALIZABLE`): Readers block writers & writers block readers; deadlocks + unstable tail latency; uses **index-range locks** (falls back to full-table lock if unindexed!).
  3. **Serializable Snapshot Isolation (SSI)** (PostgreSQL >=9.1, FoundationDB): Optimistic over MVCC; lock-free reads; tracks stale MVCC reads & `SIREAD` tripwires, aborting on commit conflict. Keep R/W txns short and ensure `WHERE` columns are indexed.

---

## Chapter 8: The Trouble with Distributed Systems

- **Partial Failures** are nondeterministic: no reply could mean lost request, queued request, crashed node, GC pause, lost reply, or slow reply. Only an **application-level ack** proves execution.
- **Networks:** Asynchronous packet networks have **unbounded delays** (queueing, congestion, noisy neighbors). Tune timeouts from RTT distributions or use **Phi Accrual** failure detectors; overly aggressive timeouts cause cascading failures.
- **Clocks:**
  - **Time-of-day (`CLOCK_REALTIME`)** jumps backward/forward via NTP -> **NEVER** use for durations, timeouts, or event ordering (LWW silently drops later writes under even 3 ms NTP skew).
  - **Monotonic (`CLOCK_MONOTONIC` / `nanoTime`)** -> use for timeouts/durations on a single host only.
  - Monitor NTP drift and evict drifting nodes; Google Spanner's **TrueTime** exposes `[earliest, latest]` intervals and performs **commit-wait** to guarantee causal non-overlap.
- **Process Pauses & Fencing Tokens:** Any node can freeze mid-instruction (GC, VM migration, swap thrashing -> **disable swap**, EBS stall, `SIGSTOP`). Local `lease.isValid()` is **broken**. Lock service must issue a monotonically increasing **fencing token** (`zxid`) verified and rejected on stale writes by the **storage server**.
- **Truth = Majority Quorum.** **Byzantine Fault Tolerance** ($3f+1$) is impractical in trusted datacenters and does not protect against shared software bugs—use auth/TLS/checksums/input bounds.
- **Safety** ("nothing bad happens" — irreversible, must ALWAYS hold) vs. **Liveness** ("something good eventually happens" — holds when majority alive & network heals).

---

## Chapter 9: Consistency and Consensus

### 1. Linearizability vs. Serializability vs. Causality
- **Linearizability:** Single-object **recency guarantee** (real-time single-copy illusion). Needed strictly for: (1) locks/leader election, (2) hard uniqueness/balance invariants, (3) cross-channel timing dependencies (write object -> enqueue MQ job).
- **CAP Theorem Nuance:** Don't call systems "CP" or "AP"—partitions are faults, not choices. The real reason systems drop linearizability is **always-on latency** (Attiya & Welch: linearizable latency is lower-bounded by network delay uncertainty).
- **Causal Consistency** is the strongest consistency model immune to network-delay slowdowns and partitions.
- **Lamport Timestamps `(counter, nodeID)`** give a compact causal total order without coordination, **but cannot enforce real-time uniqueness** (you don't know if another node emitted a smaller timestamp concurrently).

### 2. Fundamental Equivalence & Consensus
$$\text{Linearizable CAS / Register} \iff \text{Total Order Broadcast} \iff \text{Consensus}$$

- **Two-Phase Commit (2PC / XA) — Blocking Anti-Pattern:** Unanimous vote; coordinator crash leaves `prepared` participants **in doubt** holding locks indefinitely (even across reboots!). XA imposes >10x perf overhead, turns app servers into stateful SPOFs, and suffers failure amplification. 3PC fails under unbounded network delays.
- **Fault-Tolerant Consensus (Raft, Multi-Paxos, Zab, VSR):** Satisfies Uniform Agreement, Integrity, Validity (safety) + Termination (liveness) under **strict majority ($>N/2$)** via dynamically elected epoch leaders and overlapping majority quorums.
- **Coordination Services (ZooKeeper, etcd, Chubby):** Run 3- or 5-node consensus ensembles for small, slow-changing metadata (leader election, partition assignment, ephemeral session liveness, `zxid` fencing tokens, watches).
  - *Gotchas:* Never roll your own consensus; keep hot app data out of ZooKeeper/etcd; call `sync()` / quorum read when linearizable reads are required.

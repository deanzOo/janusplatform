# Architecture Decision Records

This document captures the key architectural decisions in JanusPlatform, the reasoning behind them, and the trade-offs considered.

## System Diagrams

### Component Overview

```mermaid
graph TB
    subgraph Clients
        SDK["SDK / Client App"]
    end

    subgraph Platform Services
        CP["Control Plane<br/>(NestJS API)"]
        OP["Operator<br/>(NestJS Worker)"]
    end

    subgraph NATS Cluster
        subgraph JANUS_MGMT Account
            OPS_STREAM["JANUS_OPS Stream<br/>(workqueue retention)"]
            PW_CONSUMER["PROVISIONING_WORKER<br/>(durable consumer)"]
            KV["KV Buckets<br/>(per application)"]
        end
        subgraph Tenant Account
            APP_STREAM["Application Stream<br/>(per app, subject: tenantId.appId.>)"]
        end
        SYS["SYS Account<br/>($SYS.REQ.CLAIMS.UPDATE)"]
    end

    subgraph Data Layer
        PG["PostgreSQL<br/>(tenants, apps, envs, flags,<br/>encrypted NATS credentials)"]
    end

    CP -- "js.publish(ops.provision.app.create)" --> OPS_STREAM
    OPS_STREAM --> PW_CONSUMER
    PW_CONSUMER -- "consume + explicit ack" --> OP
    OP -- "create KV bucket" --> KV
    OP -- "create stream in tenant account" --> APP_STREAM
    OP -- "read tenant credentials" --> PG
    CP -- "push tenant account JWT" --> SYS
    CP -- "CRUD tenants, apps, envs, flags" --> PG
    CP -- "js.publish(flag events)" --> APP_STREAM
    SDK -- "subscribe to flag events" --> APP_STREAM
```

### End-to-End Request Flow

From tenant registration through flag state change notification:

```mermaid
sequenceDiagram
    participant API as Control Plane
    participant DB as PostgreSQL
    participant SYS as NATS SYS Account
    participant MGMT as JANUS_MGMT (JetStream)
    participant OP as Operator
    participant TA as Tenant NATS Account
    participant SDK as SDK / Client

    Note over API,SDK: 1. Tenant Registration
    API->>DB: Create tenant record
    API->>API: Generate account keypair + JWT<br/>(signed with operator seed)
    API->>DB: Store encrypted account seed
    API->>SYS: $SYS.REQ.CLAIMS.UPDATE (push account JWT)
    SYS-->>SYS: Persist JWT to full resolver,<br/>replicate to all 3 nodes

    Note over API,SDK: 2. Application Creation
    API->>DB: Create application record
    API->>MGMT: js.publish("ops.provision.app.create")
    MGMT->>OP: PROVISIONING_WORKER delivers message
    OP->>DB: Read tenant credentials (decrypt seed)
    OP->>MGMT: Create KV bucket (app metadata)
    OP->>TA: Connect as tenant admin, create application stream
    OP->>MGMT: msg.ack()

    Note over API,SDK: 3. Environment Creation
    API->>API: Generate user keypair + JWT<br/>(signed with tenant account seed)
    API->>DB: Create environment + store encrypted user seed

    Note over API,SDK: 4. Flag Creation & State Change
    API->>DB: Create FlagMeta
    API->>TA: js.publish("{t}.{a}.{e}.flags.meta.created")
    API->>DB: Create FlagState
    API->>TA: js.publish("{t}.{a}.{e}.flags.state.created")
    TA-->>SDK: Subscriber receives flag event
    API->>DB: Update FlagState (toggle/value change)
    API->>TA: js.publish("{t}.{a}.{e}.flags.state.updated")
    TA-->>SDK: Subscriber receives update event
```

### NATS Account & Trust Hierarchy

```mermaid
graph TB
    subgraph Trust Chain
        OperatorKP["Operator Keypair<br/>(generated once by scripts/generate-operator.ts)"]

        subgraph Accounts["Accounts (signed by Operator)"]
            SYS_ACC["SYS Account<br/>- NATS internal system account<br/>- Exports $SYS.REQ.CLAIMS.UPDATE"]
            MGMT_ACC["JANUS_MGMT Account<br/>- JetStream: 128MB mem, 1GB disk<br/>- 100 streams, 100 consumers<br/>- Imports ClaimUpdate from SYS"]
            TENANT_ACC["Tenant Account (dynamic)<br/>- Created at registration<br/>- Own JetStream limits<br/>- Isolated namespace"]
        end

        subgraph MGMT_Users["JANUS_MGMT Users (signed by MGMT)"]
            CP_USER["control-plane user<br/>pub: ops.provision.>, $JS.API.>,<br/>$SYS.REQ.CLAIMS.UPDATE<br/>sub: _INBOX.>, $JS.API.>"]
            PW_USER["provisioner-worker user<br/>pub: $JS.API.>, $JS.ACK.><br/>sub: ops.provision.>, $JS.API.>,<br/>_INBOX.>"]
        end

        subgraph Tenant_Users["Tenant Users (signed by Tenant Account)"]
            ENV_USER["environment user (per env)<br/>pub: {t}.{a}.{e}.>, $JS.API.><br/>sub: {t}.{a}.{e}.>, _INBOX.>,<br/>$JS.API.>"]
        end
    end

    OperatorKP -->|signs| SYS_ACC
    OperatorKP -->|signs| MGMT_ACC
    OperatorKP -->|signs| TENANT_ACC
    MGMT_ACC -->|signs| CP_USER
    MGMT_ACC -->|signs| PW_USER
    TENANT_ACC -->|signs| ENV_USER
```

## 1. Tenant Isolation via NATS Accounts

**Decision:** Each tenant gets a dedicated NATS account rather than sharing a single account with subject-prefix-based isolation.

**Why:** NATS accounts provide cryptographic isolation — tenants literally cannot see each other's messages, even with a misconfigured subject filter. Each account has its own JetStream limits (storage, streams, consumers), so one tenant's usage cannot starve another. This is enforced by the NATS server itself, not by application logic.

**Alternatives considered:**
- **Subject prefixes in a shared account:** Simpler to set up, but isolation depends on correctly configuring subject permissions on every user. A single misconfigured permission could leak data between tenants. No per-tenant resource limits.
- **Separate NATS clusters per tenant:** Maximum isolation but operationally expensive. Not practical for a SaaS with many tenants.

**Trade-off:** Account-per-tenant adds complexity in credential management (generating and storing per-tenant JWTs and seeds) but gives us server-enforced isolation without trusting application code to get subject filtering right.

## 2. Full Resolver over Memory Resolver

**Decision:** Use NATS full resolver (disk-backed, eventually consistent across nodes) instead of memory resolver.

**Why:** The memory resolver requires all account JWTs to be present in the server config at startup via `resolver_preload`. Since tenants are created dynamically at runtime, we need the ability to push new account JWTs to the cluster without restarting all NATS nodes. The full resolver stores JWTs on disk and syncs them across the cluster.

**How it works:**
1. Control plane generates a tenant account JWT using `@nats-io/jwt`
2. JWT is pushed to the cluster via `$SYS.REQ.CLAIMS.UPDATE` (a service exported by the SYS account and imported by JANUS_MGMT)
3. The resolver persists the JWT to `jwt_cache/` and replicates it to other nodes
4. All three nodes can authenticate users for the new tenant within seconds

**Alternatives considered:**
- **Memory resolver:** Simple, but requires config changes + rolling restart for every new tenant. Unacceptable for a multi-tenant SaaS.
- **NATS Account Server (external HTTP):** Adds another service to deploy and monitor. The full resolver handles our scale without external dependencies.

## 3. Programmatic JWT Generation

**Decision:** Generate NATS operator, account, and user JWTs programmatically using `@nats-io/nkeys` and `@nats-io/jwt` instead of the `nsc` CLI tool.

**Why:** The control plane needs to create tenant accounts on-the-fly during API requests. Shelling out to `nsc` would require the CLI installed in every container, managing an `nsc` data directory, and parsing CLI output. The programmatic approach lets us generate JWTs as a function call within the NestJS service.

**What gets generated:**
- **Operator JWT** — root of the trust chain, generated once by `scripts/generate-operator.ts`
- **Account JWTs** — one per tenant, generated at registration time, signed with the operator seed
- **User JWTs** — one per environment, scoped to `{tenantId}.{appId}.{envId}` subjects, signed with the tenant's account seed

## 4. Operator Pattern for Infrastructure Provisioning

**Decision:** Provisioning tasks (creating KV buckets, JetStream streams in tenant accounts) are handled by a dedicated Operator worker that consumes from a JetStream workqueue, not by the control plane directly.

**Why:**
- **Separation of concerns:** The control plane handles API requests and business logic. The operator handles NATS infrastructure changes. These are different failure domains.
- **Reliability:** JetStream's workqueue retention with explicit ack means if the operator crashes mid-provisioning, the message is redelivered. No provisioning commands are lost.
- **Scalability:** Multiple operator instances can consume from the same workqueue for horizontal scaling.

**Message flow:**
```
Control Plane → js.publish("ops.provision.app.create", payload) → JANUS_OPS stream
                                                                      ↓
Operator ← PROVISIONING_WORKER consumer (durable, explicit ack) ← JANUS_OPS stream
```

**What the operator provisions per application:**
1. A KV bucket in JANUS_MGMT (for platform-level metadata)
2. A JetStream stream in the tenant's NATS account (for application events scoped to `{tenantId}.{appId}.>`)

**Credential access:** The operator reads tenant NATS credentials from PostgreSQL (decrypting the stored seed) rather than receiving credentials in the message payload. This avoids sensitive material flowing through JetStream messages.

## 5. Per-Tenant NATS Connection Pool

**Decision:** The control plane maintains a lazy connection pool (`TenantNatsService`) for publishing messages to tenant NATS accounts.

**Why:** When the control plane creates or updates feature flags, it publishes notifications to the tenant's own NATS account (so tenant SDKs/clients can subscribe). Each tenant account requires its own authenticated connection. Creating a new NATS connection per publish would be expensive, but keeping all connections open permanently wastes resources for inactive tenants.

**Design:**
- **Lazy initialization:** Connections are created on first use, not at startup
- **Idle timeout:** Connections unused for 5 minutes are automatically closed
- **JetStream publish:** Uses `jetstream(nc).publish()` for delivery confirmation, not core NATS `nc.publish()`

## 6. JetStream for Tenant Event Publishing

**Decision:** Use JetStream publish (`js.publish()`) for flag state change notifications to tenant accounts, not core NATS publish.

**Why:** Core NATS publish is fire-and-forget — if no subscriber is listening, the message is lost. JetStream publish persists the message to the tenant's application stream, so:
- Messages survive subscriber disconnections
- Clients can replay from a specific sequence number
- The control plane gets a publish acknowledgment confirming persistence

**Subject hierarchy in tenant accounts:**
```
{tenantId}.{appId}.{envId}.flags.meta.created
{tenantId}.{appId}.{envId}.flags.state.created
{tenantId}.{appId}.{envId}.flags.state.updated
```

All UUIDs in subjects have hyphens replaced with underscores for NATS subject compatibility.

## 7. Credential Encryption at Rest

**Decision:** NATS account seeds and user seeds stored in PostgreSQL are encrypted with AES-256-GCM using a key derived from an environment variable.

**Why:** NATS seeds are equivalent to private keys — anyone with a seed can authenticate as that account or user. If the database is compromised (backup leak, SQL injection, unauthorized access), encrypted seeds are useless without the encryption key.

**Implementation:**
- Key derivation: `scrypt(ENCRYPTION_KEY env var, random salt)`
- Encryption: AES-256-GCM with random IV per value
- Stored format: `salt:iv:authTag:ciphertext` (all hex-encoded)
- Each encrypt call generates a unique salt and IV, so the same seed encrypted twice produces different ciphertext

## 8. Shared Prisma Schema, Separate Deployments

**Decision:** The control plane and operator share the same Prisma schema, but only the control plane owns and runs migrations.

**Why:** Both services need to access the same PostgreSQL tables (tenants, applications, environments). Duplicating the schema would lead to drift. Instead:
- `control-plane/prisma/schema.prisma` is the source of truth
- `operator/prisma/schema.prisma` is a copy (kept in sync manually)
- Only the control plane runs `prisma migrate dev`
- The operator uses the database in read-only mode (reads credentials for provisioning)

**Future improvement:** Extract the Prisma schema into a shared package to eliminate the manual copy.

## 9. Workqueue Retention for Provisioning Stream

**Decision:** The `JANUS_OPS` stream uses workqueue retention, not limits-based or interest-based retention.

**Why:** Workqueue retention means each message is deleted after being acknowledged by a consumer. This is exactly the semantics we want for provisioning commands:
- Each command should be processed exactly once
- No need to retain processed commands
- Prevents the stream from growing unboundedly

**Consumer configuration:**
- `durable_name: "PROVISIONING_WORKER"` — survives operator restarts
- `ack_policy: explicit` — required for workqueue streams, ensures the operator confirms processing before the message is deleted
- `num_replicas: 3` — consumer state is replicated across the cluster

## 10. NATS Cluster (3 Nodes)

**Decision:** Run a 3-node NATS cluster even in local development.

**Why:** JetStream replication requires a minimum of 3 nodes for `num_replicas: 3`. Running the same topology locally that we'd run in production means:
- Stream and consumer replication behavior is tested during development
- No surprises when deploying — the same `nats-cluster.conf` works everywhere
- Leader election and failover can be tested locally

The overhead is minimal — NATS nodes are lightweight.

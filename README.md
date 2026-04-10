# JanusPlatform

Cloud-native multi-tenant feature flag platform built with NestJS, NATS JetStream, and PostgreSQL.

## Architecture

JanusPlatform follows a microservices architecture with cryptographic tenant isolation at the messaging layer.

```
                  ┌──────────────────────────────────────────┐
                  │              NATS Cluster (3 nodes)       │
                  │                                          │
   ┌──────────┐   │  ┌────────────────┐  ┌───────────────┐  │   ┌──────────┐
   │ Control  │───┼──│  JANUS_MGMT    │  │ Tenant Account│──┼───│  SDK /   │
   │  Plane   │   │  │  Account       │  │ (per-tenant)  │  │   │  Client  │
   └────┬─────┘   │  └───────┬────────┘  └───────────────┘  │   └──────────┘
        │         │          │                               │
        │         │    ┌─────┴──────┐                        │
        │         │    │ JANUS_OPS  │                        │
        │         │    │  Stream    │                        │
        │         │    └─────┬──────┘                        │
        │         │          │                               │
        │         │   ┌──────┴───────┐                       │
        │         │   │  Operator    │                       │
        │         │   │  (consumer)  │                       │
        │         │   └──────────────┘                       │
        │         └──────────────────────────────────────────┘
        │
   ┌────┴─────┐
   │PostgreSQL│
   └──────────┘
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for detailed decision records and Mermaid diagrams covering the component overview, end-to-end request flow, and NATS trust hierarchy.

### Components

| Component | Description |
|-----------|-------------|
| **[Control Plane](./control-plane)** | NestJS REST API. Handles tenant registration, application/environment management, and feature flag CRUD. Publishes provisioning commands and flag events to JetStream. |
| **[Operator](./operator)** | NestJS headless worker. Consumes provisioning commands from the `JANUS_OPS` stream and provisions infrastructure (KV buckets, tenant application streams). |
| **NATS Cluster** | 3-node JetStream cluster providing messaging, KV storage, and per-tenant account isolation. |
| **PostgreSQL** | Stores tenant metadata, application config, feature flags, and encrypted NATS credentials. |

## Multi-Tenancy Model

Each tenant gets a dedicated NATS account with its own JetStream limits (storage, streams, consumers). Accounts are provisioned programmatically using `@nats-io/jwt` and pushed to the cluster via the full resolver (`$SYS.REQ.CLAIMS.UPDATE`). This gives each tenant a cryptographically isolated messaging namespace — tenants cannot see each other's messages even with a misconfigured subject filter.

### NATS Account Hierarchy

```
Operator (JanusPlatform)
├── SYS Account           — NATS internal system account
├── JANUS_MGMT Account    — Control plane + operator communication
│   ├── control-plane user (pub: ops.provision.>, $JS.API.>, $SYS.REQ.CLAIMS.UPDATE)
│   └── provisioner user  (sub: ops.provision.>, pub: $JS.API.>)
└── Tenant Accounts       — One per tenant, created dynamically
    └── environment users — Scoped pub/sub per {tenantId}.{appId}.{envId}
```

## REST API

The control plane exposes a RESTful API for managing the full tenant → application → environment → flag hierarchy:

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/tenants` | Register tenant |
| `GET` | `/tenants` | List tenants |
| `GET` | `/tenants/:tenantId` | Get tenant |
| `POST` | `/tenants/:tenantId/applications` | Register application |
| `GET` | `/tenants/:tenantId/applications` | List applications |
| `GET` | `/tenants/:tenantId/applications/:appId` | Get application |
| `POST` | `/tenants/:tenantId/applications/:appId/environments` | Create environment |
| `GET` | `/tenants/:tenantId/applications/:appId/environments` | List environments |
| `GET` | `/tenants/:tenantId/applications/:appId/environments/:envId` | Get environment |
| `POST` | `/tenants/:tenantId/applications/:appId/flags` | Create flag meta |
| `GET` | `/tenants/:tenantId/applications/:appId/flags` | List flags |
| `GET` | `/tenants/:tenantId/applications/:appId/flags/:flagId` | Get flag |
| `POST` | `/tenants/:tenantId/applications/:appId/environments/:envId/flag-states` | Create flag state |
| `GET` | `/tenants/:tenantId/applications/:appId/environments/:envId/flag-states` | List flag states |
| `GET` | `/tenants/:tenantId/applications/:appId/environments/:envId/flag-states/:flagStateId` | Get flag state |
| `PATCH` | `/tenants/:tenantId/applications/:appId/environments/:envId/flag-states/:flagStateId` | Update flag state |

All endpoints validate input with `class-validator` (whitelist mode, unknown fields rejected). Sensitive NATS credentials are stripped from responses. Ownership is validated at every level — accessing a resource under the wrong parent returns 404.

## Tech Stack

- **Runtime**: Node.js + TypeScript
- **Framework**: NestJS
- **Messaging**: NATS JetStream (3-node cluster, full resolver)
- **Database**: PostgreSQL + Prisma ORM
- **Validation**: class-validator + class-transformer
- **Encryption**: AES-256-GCM for NATS credentials at rest
- **Containerization**: Docker Compose
## Local Development

### Prerequisites

- Node.js >= 22
- pnpm
- Docker + Docker Compose
- curl + jq (for API smoke tests)

### 1. Generate NATS Credentials

```bash
cd scripts
pnpm install
pnpm run generate-operator
```

This generates fresh NATS credentials and automatically updates:
- `control-plane/.env` — operator seed + control-plane user JWT/seed
- `operator/.env` — provisioner user JWT/seed
- `nats-cluster.conf` — operator JWT, system_account, and resolver_preload entries

### 2. Start Infrastructure

```bash
docker compose up -d
```

This starts a 3-node NATS cluster and PostgreSQL.

### 3. Initialize the Database

```bash
cd control-plane
pnpm install
npx prisma migrate dev
```

### 4. Start the Control Plane

```bash
cd control-plane
pnpm run start
```

On startup, the control plane:
- Connects to NATS with the management account credentials
- Creates the `JANUS_OPS` stream (workqueue retention) and `PROVISIONING_WORKER` consumer
- Seeds test data (tenant, application, environment, flag meta, flag state)

### 5. Start the Operator

```bash
cd operator
pnpm install
pnpm run start
```

The operator connects to NATS, subscribes to the `PROVISIONING_WORKER` consumer, and processes provisioning messages (creating KV buckets and application streams in tenant accounts).

### 6. Verify

```bash
# Run the API smoke test (49 assertions across all endpoints)
./scripts/api-test.sh

# JetStream monitoring
curl -s 'http://localhost:8222/jsz?accounts=true&streams=true&consumers=true'
```

## Project Structure

```
JanusPlatform/
├── control-plane/          # REST API + tenant management service
│   ├── src/
│   │   ├── system-nats/    # NATS connection, stream/consumer setup, JWT push
│   │   ├── tenant/         # Tenant registration, application, environment, flags
│   │   │   ├── tenant-nats/    # Per-tenant NATS connection pool
│   │   │   ├── application/    # App, env, flag meta, flag state services
│   │   │   └── dto/            # Request validation DTOs
│   │   └── common/         # Prisma client, encryption utilities
│   └── prisma/             # Schema + migrations
├── operator/               # Provisioning worker service
│   └── src/
│       ├── operator/       # JetStream consumer loop
│       └── common/         # Prisma client, encryption utilities
├── scripts/                # Standalone tooling
│   ├── generate-operator.ts    # NATS credential generation
│   └── api-test.sh             # API smoke test (49 assertions)
├── docker-compose.yml      # NATS cluster (3 nodes) + PostgreSQL
├── nats-cluster.conf       # Shared NATS server configuration
└── ARCHITECTURE.md         # Decision records + system diagrams
```

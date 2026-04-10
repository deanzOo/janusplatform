# Control Plane

The control plane is the REST API layer of JanusPlatform. It handles tenant registration, application and environment management, feature flag CRUD, and coordinates provisioning by publishing commands to NATS JetStream.

## Responsibilities

- **Tenant Registration**: Creates a new NATS account per tenant (keypair generation, JWT signing, pushing to the cluster resolver), then stores encrypted credentials in PostgreSQL.
- **Application Management**: Registers applications under a tenant and publishes `ops.provision.app.create` messages to trigger KV bucket and stream creation by the operator.
- **Environment Management**: Creates scoped NATS users per environment with restricted pub/sub permissions tied to `{tenantId}.{appId}.{envId}`.
- **Feature Flag Management**: Stores flag metadata and per-environment flag state. Publishes flag events to tenant NATS accounts via a per-tenant connection pool.
- **NATS Infrastructure Setup**: On startup, creates the `JANUS_OPS` stream (workqueue retention) and the `PROVISIONING_WORKER` durable consumer.
- **Input Validation**: All request bodies are validated with `class-validator` (whitelist mode, unknown fields rejected). Sensitive NATS credentials are stripped from all API responses.

## REST API

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/tenants` | Register tenant |
| `GET` | `/tenants` | List tenants (paginated) |
| `GET` | `/tenants/:tenantId` | Get tenant by ID |
| `POST` | `/tenants/:tenantId/applications` | Register application |
| `GET` | `/tenants/:tenantId/applications` | List applications |
| `GET` | `/tenants/:tenantId/applications/:appId` | Get application |
| `POST` | `.../:appId/environments` | Create environment |
| `GET` | `.../:appId/environments` | List environments |
| `GET` | `.../:appId/environments/:envId` | Get environment |
| `POST` | `.../:appId/flags` | Create flag meta |
| `GET` | `.../:appId/flags` | List flags |
| `GET` | `.../:appId/flags/:flagId` | Get flag |
| `POST` | `.../:envId/flag-states` | Create flag state |
| `GET` | `.../:envId/flag-states` | List flag states |
| `GET` | `.../:envId/flag-states/:flagStateId` | Get flag state |
| `PATCH` | `.../:envId/flag-states/:flagStateId` | Update flag state |

Ownership is validated at every level — accessing a resource under the wrong parent returns 404 (not 403) to prevent information leakage. Duplicate names/keys return 409.

## Module Structure

```
src/
├── main.ts                           # Bootstrap (HTTP on port 3000, ValidationPipe)
├── app.module.ts                     # Root module
├── app.service.ts                    # Seed data (fire-and-forget on startup)
├── system-nats/
│   ├── system-nats.module.ts
│   └── system-nats.service.ts        # NATS connection, stream/consumer setup, JWT push
├── tenant/
│   ├── tenant.module.ts
│   ├── tenant.controller.ts          # POST/GET /tenants
│   ├── tenant.service.ts             # Tenant registration (account creation, JWT signing)
│   ├── tenant-nats/
│   │   └── tenant-nats.service.ts    # Per-tenant NATS connection pool with idle cleanup
│   ├── dto/
│   │   ├── create-tenant.dto.ts
│   │   ├── create-application.dto.ts
│   │   ├── create-environment.dto.ts
│   │   ├── create-flag-meta.dto.ts
│   │   ├── create-flag-state.dto.ts
│   │   ├── update-flag-state.dto.ts
│   │   └── pagination-query.dto.ts
│   └── application/
│       ├── application.controller.ts # All nested endpoints (apps, envs, flags, flag states)
│       ├── application.service.ts    # App registration, publishes provisioning messages
│       ├── environment/
│       │   ├── environment.service.ts    # Env creation with scoped NATS users
│       │   └── flagstate/
│       │       └── flag-state.service.ts # Flag state CRUD + NATS event publishing
│       └── flagmeta/
│           └── flag-meta.service.ts      # Flag definitions + NATS event publishing
└── common/
    ├── common.module.ts
    ├── crypto/
    │   └── crypto.service.ts         # AES-256-GCM encryption for NATS seeds
    └── prisma/
        └── prisma.service.ts         # Prisma client
```

## NATS Integration

The control plane connects to NATS using the `JANUS_MGMT` account. This account has:
- JetStream enabled (128MB memory, 1GB disk, 100 streams/consumers)
- Import of `$SYS.REQ.CLAIMS.UPDATE` from the SYS account (for pushing tenant JWTs to the resolver)

### Stream: `JANUS_OPS`

| Property | Value |
|----------|-------|
| Subjects | `ops.provision.>` |
| Retention | Workqueue (messages removed after ack) |
| Storage | File |

### Consumer: `PROVISIONING_WORKER`

| Property | Value |
|----------|-------|
| Type | Pull, durable |
| Ack Policy | Explicit |

### Per-Tenant Connection Pool

When publishing flag events, the control plane connects to each tenant's NATS account using their stored credentials (`TenantNatsService`). Connections are lazily created and closed after 5 minutes of inactivity. Publishes retry up to 3 times with a 3-second delay between attempts.

## Data Model

```
Tenant (1) ──> (*) Application (1) ──> (*) Environment (1) ──> (*) FlagState
                        │
                        └──> (*) FlagMeta (1) ──> (*) FlagState
```

Each tenant stores encrypted NATS account and user seeds. Each environment stores encrypted NATS user seeds scoped to its `{tenantId}.{appId}.{envId}` subject namespace.

## Configuration

| Variable | Description |
|----------|-------------|
| `PORT` | HTTP port (default: 3000) |
| `DATABASE_URL` | PostgreSQL connection string |
| `NATS_HOST` | NATS server address (default: `localhost:4222`) |
| `NATS_OPERATOR_SEED` | Operator seed for signing tenant account JWTs |
| `NATS_CONTROL_PLANE_USER_JWT` | JWT for the control-plane NATS user |
| `NATS_CONTROL_PLANE_USER_SEED` | Seed for the control-plane NATS user |
| `ENCRYPTION_KEY` | 32-char key for AES-256-GCM encryption of stored NATS seeds |

## Running

```bash
pnpm install
npx prisma migrate dev   # first time only
pnpm run start
```

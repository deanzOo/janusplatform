# Operator

The operator is a background worker that consumes provisioning commands from JetStream and executes infrastructure operations on behalf of tenants. It runs as a headless NestJS application (no HTTP server).

## Responsibilities

- **KV Bucket Creation**: Creates a JetStream KV bucket in the JANUS_MGMT account for each new application (used for platform-level metadata).
- **Tenant Stream Creation**: Connects to the tenant's own NATS account (using decrypted credentials from PostgreSQL) and creates an application-scoped JetStream stream for flag events.
- **Message Processing**: Uses explicit ack on a workqueue stream, ensuring each provisioning command is processed exactly once.

## How It Works

```
JANUS_OPS Stream
  └── PROVISIONING_WORKER Consumer (pull, durable, ack: explicit)
        └── Operator receives message
              ├── Creates KV bucket in JANUS_MGMT (app metadata)
              └── Connects to tenant NATS account
                    └── Creates application stream (subjects: {tenantId}.{appId}.>)
                          └── Acks message (removed from workqueue)
```

On startup, the operator:
1. Connects to NATS using the provisioner user credentials (JANUS_MGMT account)
2. Fetches the `PROVISIONING_WORKER` consumer on the `JANUS_OPS` stream
3. Enters a consume loop, processing messages as they arrive

## Module Structure

```
src/
├── main.ts                    # Bootstrap (createApplicationContext, no HTTP)
├── app.module.ts              # Root module (ConfigModule.forRoot + OperatorModule + CommonModule)
├── common/
│   ├── common.module.ts
│   ├── crypto/
│   │   └── crypto.service.ts  # AES-256-GCM decryption for tenant NATS seeds
│   └── prisma/
│       └── prisma.service.ts  # Prisma client (reads tenant credentials)
└── operator/
    ├── operator.module.ts
    └── operator.service.ts    # NATS connection + consume loop + provisioning logic
```

## Message Format

Messages on `ops.provision.app.create`:

```json
{
  "tenantId": "uuid",
  "applicationId": "uuid",
  "bucketName": "APP_{applicationId_underscored}",
  "streamName": "APP_{applicationId_underscored}_EVENTS",
  "streamSubjects": ["{tenantId_underscored}.{appId_underscored}.>"]
}
```

All UUIDs have hyphens replaced with underscores for NATS subject compatibility.

## Configuration

| Variable | Description |
|----------|-------------|
| `NATS_HOST` | NATS server address (default: `localhost:4222`) |
| `NATS_PROVISIONER_USER_JWT` | JWT for the provisioner NATS user |
| `NATS_PROVISIONER_USER_SEED` | Seed for the provisioner NATS user |
| `DATABASE_URL` | PostgreSQL connection string (reads tenant credentials) |
| `ENCRYPTION_KEY` | 32-char key for AES-256-GCM decryption of stored NATS seeds |

The provisioner user has permissions to:
- **Publish**: `$JS.API.>`, `$JS.ACK.>` (JetStream management and message acks)
- **Subscribe**: `ops.provision.>`, `$JS.API.>`, `_INBOX.>` (provisioning subjects and request/reply)

## Running

The operator requires the control plane to have run at least once (to create the `JANUS_OPS` stream and `PROVISIONING_WORKER` consumer).

```bash
pnpm install
pnpm run start
```

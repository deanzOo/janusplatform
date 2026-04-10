import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { connect, jwtAuthenticator, NatsConnection } from '@nats-io/transport-node';
import { jetstream, JetStreamClient } from '@nats-io/jetstream';
import { ConfigService } from '@nestjs/config';
import {PrismaService} from "../../common/prisma/prisma.service";
import {CryptoService} from "../../common/crypto/crypto.service";

interface PoolEntry {
    connection: NatsConnection;
    js: JetStreamClient;
    lastUsed: number;
}

@Injectable()
export class TenantNatsService implements OnModuleDestroy {
    private readonly logger = new Logger(TenantNatsService.name);
    private readonly pool = new Map<string, PoolEntry>();
    private readonly IDLE_TIMEOUT_MS = 5 * 60 * 1000;
    private cleanupInterval: ReturnType<typeof setInterval>;

    constructor(
        private readonly prisma: PrismaService,
        private readonly cryptoService: CryptoService,
        private readonly configService: ConfigService,
    ) {
        this.cleanupInterval = setInterval(() => this.cleanupIdleConnections(), 60_000);
        this.logger.log(`Tenant NATS connection pool initialized (idle timeout: ${this.IDLE_TIMEOUT_MS / 1000}s)`);
    }

    private async getEntry(tenantId: string): Promise<PoolEntry> {
        const existing = this.pool.get(tenantId);
        if (existing) {
            this.logger.debug(`Reusing pooled NATS connection for tenant ${tenantId}`);
            existing.lastUsed = Date.now();
            return existing;
        }

        this.logger.log(`Opening new NATS connection for tenant ${tenantId}...`);
        const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
        if (!tenant) {
            this.logger.error(`Tenant ${tenantId} not found in database — cannot open NATS connection`);
            throw new Error(`Tenant ${tenantId} not found`);
        }

        const seed = this.cryptoService.decrypt(tenant.natsUserSeed);
        const nc = await connect({
            servers: this.configService.get<string>('NATS_HOST', 'localhost:4222'),
            name: `control-plane-tenant-${tenantId}`,
            authenticator: jwtAuthenticator(tenant.natsUserJwt, new TextEncoder().encode(seed)),
        });

        const js = jetstream(nc);
        const entry: PoolEntry = { connection: nc, js, lastUsed: Date.now() };
        this.pool.set(tenantId, entry);
        this.logger.log(`Connected to tenant ${tenantId} NATS account (pool size: ${this.pool.size})`);
        return entry;
    }

    async publish(tenantId: string, subject: string, payload: object, maxRetries = 3): Promise<void> {
        const data = JSON.stringify(payload);
        let attempt = 0;
        while (true) {
            try {
                const { js } = await this.getEntry(tenantId);
                attempt++;
                await js.publish(subject, data, { timeout: 5000 });
                this.logger.log(`Published to ${subject} on tenant ${tenantId}`);
                return;
            } catch (error) {
                if (maxRetries > 0 && attempt >= maxRetries) {
                    this.logger.error(`Publish to ${subject} failed after ${attempt} attempts: ${error.message}`);
                    throw error;
                }
                this.logger.warn(`Publish to ${subject} failed (attempt ${attempt}): ${error.message} — retrying in 3s...`);
                await new Promise(r => setTimeout(r, 3000));
            }
        }
    }

    private async cleanupIdleConnections(): Promise<void> {
        const now = Date.now();
        for (const [tenantId, entry] of this.pool) {
            if (now - entry.lastUsed > this.IDLE_TIMEOUT_MS) {
                this.logger.log(`Draining idle connection for tenant ${tenantId} (idle for ${Math.round((now - entry.lastUsed) / 1000)}s)`);
                await entry.connection.drain();
                this.pool.delete(tenantId);
                this.logger.log(`Idle connection for tenant ${tenantId} drained (pool size: ${this.pool.size})`);
            }
        }
    }

    async onModuleDestroy(): Promise<void> {
        clearInterval(this.cleanupInterval);
        this.logger.log(`Shutting down tenant NATS pool (${this.pool.size} active connections)...`);
        for (const [tenantId, entry] of this.pool) {
            await entry.connection.drain();
            this.logger.log(`Drained connection for tenant ${tenantId}`);
        }
        this.pool.clear();
        this.logger.log('Tenant NATS pool shut down');
    }
}

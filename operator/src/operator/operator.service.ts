import {Injectable, Logger, OnModuleDestroy, OnModuleInit, UnauthorizedException} from '@nestjs/common';
import {ConfigService} from "@nestjs/config";
import {connect, jwtAuthenticator, NatsConnection} from "@nats-io/transport-node";
import {jetstream, JetStreamClient, jetstreamManager, StorageType} from "@nats-io/jetstream";
import { Kvm } from "@nats-io/kv"
import {PrismaService} from "../common/prisma/prisma.service";
import {CryptoService} from "../common/crypto/crypto.service";

interface AppCreateMessage {
    tenantId: string;
    applicationId: string;
    bucketName: string;
    streamName: string;
    streamSubjects: string[];
}

@Injectable()
export class OperatorService implements OnModuleInit, OnModuleDestroy {
    private logger: Logger = new Logger(OperatorService.name);
    private nc: NatsConnection;

    constructor(
        private readonly configService: ConfigService,
        private readonly prisma: PrismaService,
        private readonly cryptoService: CryptoService,
    ) {
    }

    async onModuleInit() {
        this.startProvisioningLoop();
    }

    private async startProvisioningLoop() {
        const natsHost = this.configService.get<string>("NATS_HOST", "localhost:4222");
        this.logger.log(`Connecting to NATS at ${natsHost} as provisioner user...`);

        const systemJwt = this.configService.get<string>("NATS_PROVISIONER_USER_JWT")
        if (!systemJwt) {
            this.logger.error('NATS_PROVISIONER_USER_JWT is not set');
            throw new UnauthorizedException('Missing NATS_PROVISIONER_USER_JWT');
        }
        const systemSeed = this.configService.get<string>("NATS_PROVISIONER_USER_SEED")
        if (!systemSeed) {
            this.logger.error('NATS_PROVISIONER_USER_SEED is not set');
            throw new UnauthorizedException('Missing NATS_PROVISIONER_USER_SEED');
        }

        try {
            this.nc = await connect({
                servers: natsHost,
                name: "operator",
                authenticator: jwtAuthenticator(systemJwt, new TextEncoder().encode(systemSeed))
            });
            this.logger.log(`Connected to NATS cluster at ${natsHost}`);

            const js = jetstream(this.nc);
            const consumer = await this.waitForConsumer(js);
            this.logger.log('Subscribed to PROVISIONING_WORKER consumer on JANUS_OPS — waiting for messages...');

            const messages = await consumer.consume();
            for await (const m of messages) {
                try {
                    const jsonMessage = m.json<AppCreateMessage>();
                    this.logger.log(`Received provisioning message: tenantId=${jsonMessage.tenantId}, appId=${jsonMessage.applicationId}`);
                    this.logger.log(`Provisioning app ${jsonMessage.applicationId}: bucket=${jsonMessage.bucketName}, stream=${jsonMessage.streamName}`);

                    await this.createTenantBucket(js, jsonMessage);
                    await this.createTenantStream(jsonMessage);

                    m.ack();
                    this.logger.log(`Provisioning complete for app ${jsonMessage.applicationId} — message acknowledged`);
                } catch (error) {
                    this.logger.error(`Failed to provision app: ${error.message}`, error.stack);
                }
            }
        } catch (error) {
            this.logger.error(`Failed to initialize operator: ${error.message}`, error.stack);
            throw error;
        }
    }

    async onModuleDestroy() {
        if (this.nc) {
            this.logger.log('Draining NATS connection...');
            await this.nc.drain();
            this.logger.log('NATS connection closed');
        }
    }

    private async waitForConsumer(js: JetStreamClient) {
        let attempt = 0;
        while (true) {
            try {
                return await js.consumers.get("JANUS_OPS", "PROVISIONING_WORKER");
            } catch (error) {
                attempt++;
                const delay = Math.min(3000 * attempt, 30000);
                this.logger.warn(
                    `PROVISIONING_WORKER consumer not available (attempt ${attempt}): ${error.message} — retrying in ${delay / 1000}s (waiting for control-plane to create stream)`,
                );
                await new Promise(r => setTimeout(r, delay));
            }
        }
    }

    private async createTenantBucket(js: JetStreamClient, msg: AppCreateMessage) {
        this.logger.log(`Creating KV bucket "${msg.bucketName}" in JANUS_MGMT for app ${msg.applicationId}...`);
        const kvm = new Kvm(js);
        await kvm.create(msg.bucketName, { storage: StorageType.File });
        this.logger.log(`KV bucket "${msg.bucketName}" created`);
    }

    private async createTenantStream(msg: AppCreateMessage) {
        this.logger.log(`Looking up tenant ${msg.tenantId} credentials for stream creation...`);
        const tenant = await this.prisma.tenant.findUnique({ where: { id: msg.tenantId } });
        if (!tenant) {
            this.logger.error(`Tenant ${msg.tenantId} not found in database — cannot create stream`);
            throw new Error(`Tenant ${msg.tenantId} not found in database`);
        }

        this.logger.log(`Connecting to tenant ${msg.tenantId} NATS account...`);
        const seed = this.cryptoService.decrypt(tenant.natsUserSeed);
        const tenantNc = await connect({
            servers: this.configService.get<string>('NATS_HOST', 'localhost:4222'),
            name: `operator-tenant-${msg.tenantId}`,
            authenticator: jwtAuthenticator(tenant.natsUserJwt, new TextEncoder().encode(seed)),
        });
        this.logger.log(`Connected to tenant ${msg.tenantId} NATS account`);

        try {
            const jsm = await jetstreamManager(tenantNc);
            this.logger.log(`Creating stream "${msg.streamName}" in tenant ${msg.tenantId} account (subjects: [${msg.streamSubjects.join(', ')}])...`);
            await jsm.streams.add({
                name: msg.streamName,
                subjects: msg.streamSubjects,
                storage: StorageType.File,
            });
            this.logger.log(`Stream "${msg.streamName}" created in tenant ${msg.tenantId} account`);
        } finally {
            await tenantNc.drain();
            this.logger.debug(`Disconnected from tenant ${msg.tenantId} NATS account`);
        }
    }
}

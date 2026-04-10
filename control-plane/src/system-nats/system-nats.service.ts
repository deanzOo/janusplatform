import {Injectable, Logger, OnModuleDestroy, OnModuleInit, UnauthorizedException} from '@nestjs/common';
import {connect, jwtAuthenticator, NatsConnection} from "@nats-io/transport-node"
import {ConfigService} from "@nestjs/config";
import {AckPolicy, jetstreamManager, JetStreamManager, RetentionPolicy, StorageType} from "@nats-io/jetstream";

@Injectable()
export class SystemNatsService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(SystemNatsService.name);
    private nc: NatsConnection;
    private jsManager: JetStreamManager;

    constructor(private configService: ConfigService) {}

    async onModuleInit() {
        const natsHost = this.configService.get<string>("NATS_HOST", "localhost:4222");
        this.logger.log(`Connecting to NATS at ${natsHost} as control-plane user...`);
        const systemJwt = this.configService.get<string>("NATS_CONTROL_PLANE_USER_JWT")
        if (!systemJwt) {
            this.logger.error('NATS_CONTROL_PLANE_USER_JWT is not set');
            throw new UnauthorizedException('Missing NATS_CONTROL_PLANE_USER_JWT');
        }
        const systemSeed = this.configService.get<string>("NATS_CONTROL_PLANE_USER_SEED")
        if (!systemSeed) {
            this.logger.error('NATS_CONTROL_PLANE_USER_SEED is not set');
            throw new UnauthorizedException('Missing NATS_CONTROL_PLANE_USER_SEED');
        }
        try {
            this.nc = await connect({
                servers: natsHost,
                name: "control-plane",
                authenticator: jwtAuthenticator(systemJwt, new TextEncoder().encode(systemSeed))
            });
            this.logger.log(`Connected to NATS cluster at ${natsHost}`);

            this.jsManager = await jetstreamManager(this.nc);
            this.logger.log('JetStream manager initialized');

            const streamName = 'JANUS_OPS';
            const subject = `ops.provision.>`;
            this.logger.log(`Ensuring stream ${streamName} (subjects: [${subject}], retention: workqueue, replicas: 3)...`);
            await this.jsManager.streams.add({
                name: streamName,
                subjects: [subject],
                retention: RetentionPolicy.Workqueue,
                storage: StorageType.File,
                num_replicas: 3
            });
            this.logger.log(`Stream ${streamName} ready`);

            const consumerName = "PROVISIONING_WORKER";
            this.logger.log(`Ensuring durable consumer ${consumerName} on ${streamName} (ack: explicit, replicas: 3)...`);
            await this.jsManager.consumers.add(streamName, {
                durable_name: consumerName,
                ack_policy: AckPolicy.Explicit,
                num_replicas: 3
            });
            this.logger.log(`Consumer ${consumerName} ready`);
        } catch (error) {
            this.logger.error(`Failed to initialize NATS: ${error.message}`, error.stack);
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

    get connection() {
        return this.nc;
    }

    async pushAccountJwt(accountId: string, accountJwt: string) {
        this.logger.log(`Pushing account JWT to NATS resolver for account ${accountId}...`);
        const nc = this.connection;
        const subject = `$SYS.REQ.CLAIMS.UPDATE`;

        const msg = await nc.request(subject, new TextEncoder().encode(accountJwt), {
            timeout: 2000
        });

        const response = new TextDecoder().decode(msg.data);

        if (response && response.includes('error')) {
            this.logger.error(`NATS resolver rejected JWT for account ${accountId}: ${response}`);
            throw Error(`Failed to push JWT to NATS: NATS Resolver Error: ${response}`);
        }
        this.logger.log(`Account JWT pushed to NATS resolver for account ${accountId}`);
    }
}

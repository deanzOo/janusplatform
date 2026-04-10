import {Injectable, Logger} from '@nestjs/common';
import {PrismaService} from "../../common/prisma/prisma.service";
import { SystemNatsService } from "../../system-nats/system-nats.service";
import {Application, Tenant} from "../../../generated/prisma/client";
import {jetstream} from "@nats-io/jetstream";
import {ApplicationWhereInput} from "../../../generated/prisma/models/Application";

@Injectable()
export class ApplicationService {

    private readonly logger = new Logger(ApplicationService.name);

    constructor(
        private readonly prismaService: PrismaService,
        private readonly systemNatsService: SystemNatsService,
    ) {}

    async register(tenant: Tenant, name: string) {
        const tenantId = tenant.id;
        this.logger.log(`Registering application "${name}" for tenant ${tenantId}...`);

        this.logger.debug(`Persisting application "${name}" for tenant ${tenantId}`);
        const application = await this.prismaService.application.create({
            data: {
                tenantId,
                name,
            }
        });
        const appId = application.id;
        this.logger.log(`Application "${name}" created (id: ${appId})`);

        const subject = `ops.provision.app.create`;
        const provisioningPayload = {
            tenantId: tenantId,
            applicationId: appId,
            bucketName: `APP_${appId.replaceAll('-','_')}`,
            streamName: `APP_${appId.replaceAll('-', '_')}_EVENTS`,
            streamSubjects: [`${tenant.id}.${appId}.>`.replaceAll('-', '_')],
        };
        try {
            this.logger.log(`Publishing provisioning command for app ${appId} to ${subject}...`);
            await jetstream(this.systemNatsService.connection).publish(subject, JSON.stringify(provisioningPayload));
            this.logger.log(`Provisioning command published for app ${appId} (bucket: ${provisioningPayload.bucketName}, stream: ${provisioningPayload.streamName})`);
        } catch (err) {
            this.logger.error(`Failed to publish provisioning command for app ${appId}: ${err.message}`, err.stack);
            throw err;
        }

        return application;
    }

    getById(id: string): Promise<Application | null> {
        return this.prismaService.application.findUnique({
            where: { id },
        });
    }

    list (limit?: number, offset?: number, where?: ApplicationWhereInput): Promise<Application[]> {
        return this.prismaService.application.findMany({
            where: where ?? undefined,
            take: limit ?? undefined,
            skip: offset ?? undefined,
        });
    }

    getByTenant(tenant: Tenant) {
        return this.list(undefined, undefined, {
            tenantId: tenant.id
        });
    }
}

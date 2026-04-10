import { Injectable, Logger } from '@nestjs/common';
import {PrismaService} from "../../../common/prisma/prisma.service";
import {Application} from "../../../../generated/prisma/client";
import {TenantNatsService} from "../../tenant-nats/tenant-nats.service";
import {EnvironmentWhereInput} from "../../../../generated/prisma/models/Environment";
import {FlagMetaWhereInput} from "../../../../generated/prisma/models/FlagMeta";

@Injectable()
export class FlagMetaService {
    private readonly logger = new Logger(FlagMetaService.name);
    constructor(
        private readonly prisma: PrismaService,
        private readonly tenantNatsService: TenantNatsService
    ) {
    }
    async create(application: Application, key: string, type: string, description?: string) {
        this.logger.log(`Creating flag "${key}" (type: ${type}) for application ${application.id}...`);
        const flagMeta = await this.prisma.flagMeta.create({
            data: {
                key,
                type,
                description: description ?? null,
                applicationId: application.id
            }
        });
        this.logger.log(`FlagMeta created (id: ${flagMeta.id}, key: "${key}", type: ${type}) for application ${application.id}`);

        const subject = `${application.tenantId}.${application.id}.flags.meta.created`.replaceAll('-', '_');
        await this.tenantNatsService.publish(application.tenantId, subject, {
            flagMetaId: flagMeta.id,
            key: flagMeta.key,
            type: flagMeta.type,
            description: flagMeta.description
        });
        this.logger.log(`Published flags.meta.created for "${key}" to tenant ${application.tenantId}`);
        return flagMeta;
    }

    getById(id: string) {
        return this.prisma.flagMeta.findUnique({
            where: { id }
        });
    }

    list(limit?: number, offset?: number, where?: FlagMetaWhereInput) {
        return this.prisma.flagMeta.findMany({
            where: where ?? undefined,
            take: limit ?? undefined,
            skip: offset ?? undefined,
        });
    }

    getByApplication(application: Application) {
        return this.list(undefined, undefined, {
            applicationId: application.id
        });
    }
}

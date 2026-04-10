import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import {Application, Environment} from '../../../../../generated/prisma/client';
import { TenantNatsService } from "../../../tenant-nats/tenant-nats.service";
import {FlagMetaWhereInput} from "../../../../../generated/prisma/models/FlagMeta";
import {FlagStateWhereInput} from "../../../../../generated/prisma/models/FlagState";

@Injectable()
export class FlagStateService {
    private readonly logger = new Logger(FlagStateService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly tenantNatsService: TenantNatsService,
    ) {}

    async create(environment: Environment, flagMetaId: string, value: string, enabled: boolean = false) {
        this.logger.log(`Creating FlagState for flagMeta ${flagMetaId} in environment ${environment.id} (value: "${value}", enabled: ${enabled})...`);
        const flagMeta = await this.prisma.flagMeta.findUnique({
            where: { id: flagMetaId },
            include: { application: true },
        });
        if (!flagMeta) {
            this.logger.error(`FlagMeta ${flagMetaId} not found`);
            throw new NotFoundException(`FlagMeta ${flagMetaId} not found`);
        }
        if (flagMeta.applicationId !== environment.applicationId) {
            this.logger.error(`FlagMeta ${flagMetaId} belongs to application ${flagMeta.applicationId}, but environment ${environment.id} belongs to ${environment.applicationId}`);
            throw new Error(`FlagMeta ${flagMetaId} does not belong to the same application as environment ${environment.id}`);
        }

        const flagState = await this.prisma.flagState.create({
            data: {
                value,
                enabled,
                envId: environment.id,
                flagMetaId,
            },
        });
        this.logger.log(`FlagState created (id: ${flagState.id}) for flag "${flagMeta.key}" in environment ${environment.id}`);

        const tenantId = flagMeta.application.tenantId;
        const subject = `${tenantId}.${flagMeta.applicationId}.${environment.id}.flags.state.created`.replaceAll('-','_');
        await this.tenantNatsService.publish(tenantId, subject, {
            flagStateId: flagState.id,
            flagMetaId: flagMeta.id,
            key: flagMeta.key,
            value: flagState.value,
            enabled: flagState.enabled,
            envId: environment.id,
        });
        this.logger.log(`Published flags.state.created for "${flagMeta.key}" to tenant ${tenantId}`);

        return flagState;
    }

    async update(flagStateId: string, value?: string, enabled?: boolean) {
        this.logger.log(`Updating FlagState ${flagStateId} (value: ${value !== undefined ? `"${value}"` : 'unchanged'}, enabled: ${enabled !== undefined ? enabled : 'unchanged'})...`);
        const existing = await this.prisma.flagState.findUnique({
            where: { id: flagStateId },
            include: {
                environment: { include: { application: true } },
                flagMeta: true,
            },
        });
        if (!existing) {
            this.logger.error(`FlagState ${flagStateId} not found`);
            throw new NotFoundException(`FlagState ${flagStateId} not found`);
        }

        const flagState = await this.prisma.flagState.update({
            where: { id: flagStateId },
            data: {
                ...(value !== undefined && { value }),
                ...(enabled !== undefined && { enabled }),
            },
        });
        this.logger.log(`FlagState ${flagState.id} updated for flag "${existing.flagMeta.key}" (value: "${flagState.value}", enabled: ${flagState.enabled})`);

        const tenantId = existing.environment.application.tenantId;
        const subject = `${tenantId}.${existing.environment.applicationId}.${existing.environment.id}.flags.state.updated`.replaceAll('-', '_');
        await this.tenantNatsService.publish(tenantId, subject, {
            flagStateId: flagState.id,
            flagMetaId: existing.flagMeta.id,
            key: existing.flagMeta.key,
            value: flagState.value,
            enabled: flagState.enabled,
            envId: existing.environment.id,
        });
        this.logger.log(`Published flags.state.updated for "${existing.flagMeta.key}" to tenant ${tenantId}`);

        return flagState;
    }

    getById(id: string) {
        return this.prisma.flagState.findUnique({
            where: { id }
        });
    }

    list(limit?: number, offset?: number, where?: FlagStateWhereInput) {
        return this.prisma.flagState.findMany({
            where: where ?? undefined,
            take: limit ?? undefined,
            skip: offset ?? undefined,
        });
    }

    getByEnvironment(environment: Environment) {
        return this.list(undefined, undefined, {
            envId: environment.id
        });
    }
}

import {
    Controller, Get, Post, Patch, Body, Param, Query, Req,
    NotFoundException, ConflictException, Logger
} from '@nestjs/common';
import { Application, Environment } from '../../../generated/prisma/client';
import { TenantService } from '../tenant.service';
import { ApplicationService } from './application.service';
import { EnvironmentService } from './environment/environment.service';
import { FlagMetaService } from './flagmeta/flag-meta.service';
import { FlagStateService } from './environment/flagstate/flag-state.service';
import { CreateApplicationDto } from '../dto/create-application.dto';
import { CreateEnvironmentDto } from '../dto/create-environment.dto';
import { CreateFlagMetaDto } from '../dto/create-flag-meta.dto';
import { CreateFlagStateDto } from '../dto/create-flag-state.dto';
import { UpdateFlagStateDto } from '../dto/update-flag-state.dto';
import { PaginationQueryDto } from '../dto/pagination-query.dto';

@Controller('applications')
export class ApplicationController {
    private readonly logger = new Logger(ApplicationController.name);

    constructor(
        private readonly tenantService: TenantService,
        private readonly applicationService: ApplicationService,
        private readonly environmentService: EnvironmentService,
        private readonly flagMetaService: FlagMetaService,
        private readonly flagStateService: FlagStateService,
    ) {}

    // --- Ownership resolution helpers ---

    private async resolveApplication(tenantId: string, appId: string): Promise<Application> {
        const app = await this.applicationService.getById(appId);
        if (!app || app.tenantId !== tenantId) {
            throw new NotFoundException(`Application ${appId} not found`);
        }
        return app;
    }

    private async resolveEnvironment(tenantId: string, appId: string, envId: string): Promise<Environment> {
        await this.resolveApplication(tenantId, appId);
        const env = await this.environmentService.getById(envId);
        if (!env || env.applicationId !== appId) {
            throw new NotFoundException(`Environment ${envId} not found`);
        }
        return env;
    }

    private stripEnvCredentials({ natsUserSeed, natsUserJwt, natsUserPub, ...safe }: any) {
        return safe;
    }

    // --- Applications ---

    @Post()
    async registerApp(@Req() req: any, @Body() dto: CreateApplicationDto) {
        const tenantId = req.user.tenantId;
        const tenant = await this.tenantService.getById(tenantId);
        if (!tenant) throw new NotFoundException('Tenant not found');
        this.logger.log(`POST /applications — registering "${dto.name}" for tenant ${tenantId}`);
        return this.applicationService.register(tenant, dto.name);
    }

    @Get()
    async listApps(@Req() req: any, @Query() query: PaginationQueryDto) {
        const tenantId = req.user.tenantId;
        const tenant = await this.tenantService.getById(tenantId);
        if (!tenant) throw new NotFoundException('Tenant not found');
        return this.applicationService.getByTenant(tenant);
    }

    @Get(':appId')
    async getApp(@Req() req: any, @Param('appId') appId: string) {
        return this.resolveApplication(req.user.tenantId, appId);
    }

    // --- Environments ---

    @Post(':appId/environments')
    async createEnvironment(
        @Req() req: any,
        @Param('appId') appId: string,
        @Body() dto: CreateEnvironmentDto,
    ) {
        const app = await this.resolveApplication(req.user.tenantId, appId);
        this.logger.log(`POST /applications/${appId}/environments — creating "${dto.name}"`);
        try {
            const { credentials, natsUserSeed, natsUserJwt, natsUserPub, ...safe } = await this.environmentService.create(app, dto.name);
            return { ...safe, credentials };
        } catch (error) {
            if (error?.code === 'P2002') {
                throw new ConflictException(`Environment "${dto.name}" already exists in this application`);
            }
            throw error;
        }
    }

    @Get(':appId/environments')
    async listEnvironments(
        @Req() req: any,
        @Param('appId') appId: string,
        @Query() query: PaginationQueryDto,
    ) {
        const app = await this.resolveApplication(req.user.tenantId, appId);
        const envs = await this.environmentService.getByApplication(app);
        return envs.map(env => this.stripEnvCredentials(env));
    }

    @Get(':appId/environments/:envId')
    async getEnvironment(
        @Req() req: any,
        @Param('appId') appId: string,
        @Param('envId') envId: string,
    ) {
        const env = await this.resolveEnvironment(req.user.tenantId, appId, envId);
        return this.stripEnvCredentials(env);
    }

    @Post(':appId/environments/:envId/rotate-credentials')
    async rotateCredentials(
        @Req() req: any,
        @Param('appId') appId: string,
        @Param('envId') envId: string,
    ) {
        await this.resolveEnvironment(req.user.tenantId, appId, envId);
        this.logger.log(`POST /applications/${appId}/environments/${envId}/rotate-credentials`);
        return this.environmentService.rotateCredentials(envId);
    }

    // --- Flag Meta ---

    @Post(':appId/flags')
    async createFlag(
        @Req() req: any,
        @Param('appId') appId: string,
        @Body() dto: CreateFlagMetaDto,
    ) {
        const app = await this.resolveApplication(req.user.tenantId, appId);
        this.logger.log(`POST /applications/${appId}/flags — creating "${dto.key}"`);
        try {
            return await this.flagMetaService.create(app, dto.key, dto.type, dto.description);
        } catch (error) {
            if (error?.code === 'P2002') {
                throw new ConflictException(`Flag "${dto.key}" already exists in this application`);
            }
            throw error;
        }
    }

    @Get(':appId/flags')
    async listFlags(
        @Req() req: any,
        @Param('appId') appId: string,
        @Query() query: PaginationQueryDto,
    ) {
        const app = await this.resolveApplication(req.user.tenantId, appId);
        return this.flagMetaService.getByApplication(app);
    }

    @Get(':appId/flags/:flagId')
    async getFlag(
        @Req() req: any,
        @Param('appId') appId: string,
        @Param('flagId') flagId: string,
    ) {
        await this.resolveApplication(req.user.tenantId, appId);
        const flag = await this.flagMetaService.getById(flagId);
        if (!flag || flag.applicationId !== appId) {
            throw new NotFoundException(`Flag ${flagId} not found`);
        }
        return flag;
    }

    // --- Flag States ---

    @Post(':appId/environments/:envId/flag-states')
    async createFlagState(
        @Req() req: any,
        @Param('appId') appId: string,
        @Param('envId') envId: string,
        @Body() dto: CreateFlagStateDto,
    ) {
        const env = await this.resolveEnvironment(req.user.tenantId, appId, envId);
        this.logger.log(`POST .../environments/${envId}/flag-states — flagMetaId=${dto.flagMetaId}`);
        return this.flagStateService.create(env, dto.flagMetaId, dto.value, dto.enabled);
    }

    @Get(':appId/environments/:envId/flag-states')
    async listFlagStates(
        @Req() req: any,
        @Param('appId') appId: string,
        @Param('envId') envId: string,
        @Query() query: PaginationQueryDto,
    ) {
        const env = await this.resolveEnvironment(req.user.tenantId, appId, envId);
        return this.flagStateService.getByEnvironment(env);
    }

    @Get(':appId/environments/:envId/flag-states/:flagStateId')
    async getFlagState(
        @Req() req: any,
        @Param('appId') appId: string,
        @Param('envId') envId: string,
        @Param('flagStateId') flagStateId: string,
    ) {
        await this.resolveEnvironment(req.user.tenantId, appId, envId);
        const state = await this.flagStateService.getById(flagStateId);
        if (!state || state.envId !== envId) {
            throw new NotFoundException(`FlagState ${flagStateId} not found`);
        }
        return state;
    }

    @Patch(':appId/environments/:envId/flag-states/:flagStateId')
    async updateFlagState(
        @Req() req: any,
        @Param('appId') appId: string,
        @Param('envId') envId: string,
        @Param('flagStateId') flagStateId: string,
        @Body() dto: UpdateFlagStateDto,
    ) {
        await this.resolveEnvironment(req.user.tenantId, appId, envId);
        const state = await this.flagStateService.getById(flagStateId);
        if (!state || state.envId !== envId) {
            throw new NotFoundException(`FlagState ${flagStateId} not found`);
        }
        this.logger.log(`PATCH .../flag-states/${flagStateId} — value=${dto.value}, enabled=${dto.enabled}`);
        return this.flagStateService.update(flagStateId, dto.value, dto.enabled);
    }
}

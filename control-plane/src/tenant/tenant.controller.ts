import { Controller, Get, Post, Body, Req, Logger, NotFoundException } from '@nestjs/common';
import { TenantService } from './tenant.service';
import { AuthService } from '../auth/auth.service';
import { CreateTenantDto } from './dto/create-tenant.dto';
import { Public } from '../auth/decorators/public.decorator';

@Controller('tenants')
export class TenantRegistrationController {
    private readonly logger = new Logger(TenantRegistrationController.name);

    constructor(
        private readonly tenantService: TenantService,
        private readonly authService: AuthService,
    ) {}

    @Public()
    @Post()
    async register(@Body() dto: CreateTenantDto) {
        this.logger.log(`POST /tenants — registering tenant "${dto.name}"`);
        const tenant = await this.tenantService.register(dto.name);

        const { plaintext, hash, prefix } = await this.authService.generateApiKey();
        await this.tenantService.setApiKey(tenant.id, hash, prefix);

        const { natsAccountSeed, natsAccountJwt, natsUserSeed, natsUserJwt, ...safe } = tenant;
        return { ...safe, apiKey: plaintext };
    }
}

@Controller('tenant')
export class TenantMeController {
    private readonly logger = new Logger(TenantMeController.name);

    constructor(
        private readonly tenantService: TenantService,
        private readonly authService: AuthService,
    ) {}

    @Get()
    async getMe(@Req() req: any) {
        const tenantId = req.user.tenantId;
        this.logger.log(`GET /tenant — tenant ${tenantId}`);
        const tenant = await this.tenantService.getById(tenantId);
        if (!tenant) throw new NotFoundException('Tenant not found');
        const { natsAccountSeed, natsAccountJwt, natsUserSeed, natsUserJwt, apiKeyHash, ...safe } = tenant;
        return safe;
    }

    @Post('regenerate-key')
    async regenerateKey(@Req() req: any) {
        const tenantId = req.user.tenantId;
        this.logger.log(`POST /tenant/regenerate-key — tenant ${tenantId}`);
        const { plaintext, hash, prefix } = await this.authService.generateApiKey();
        await this.tenantService.setApiKey(tenantId, hash, prefix);
        return { apiKey: plaintext };
    }
}

import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../common/prisma/prisma.service';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';

@Injectable()
export class AuthService {
    private readonly logger = new Logger(AuthService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly jwtService: JwtService,
    ) {}

    async generateApiKey(): Promise<{ plaintext: string; hash: string; prefix: string }> {
        const plaintext = `jnp_${randomBytes(16).toString('hex')}`;
        const hash = await bcrypt.hash(plaintext, 10);
        const prefix = plaintext.slice(0, 8);
        this.logger.debug(`Generated API key with prefix ${prefix}`);
        return { plaintext, hash, prefix };
    }

    async validateApiKey(apiKey: string) {
        const prefix = apiKey.slice(0, 8);
        this.logger.debug(`Validating API key with prefix ${prefix}`);

        const tenant = await this.prisma.tenant.findUnique({
            where: { apiKeyPrefix: prefix },
        });
        if (!tenant) {
            this.logger.warn(`No tenant found for API key prefix ${prefix}`);
            throw new UnauthorizedException('Invalid API key');
        }

        const valid = await bcrypt.compare(apiKey, tenant.apiKeyHash!);
        if (!valid) {
            this.logger.warn(`API key hash mismatch for tenant ${tenant.id}`);
            throw new UnauthorizedException('Invalid API key');
        }

        this.logger.log(`API key validated for tenant ${tenant.id}`);
        return tenant;
    }

    async issueToken(tenantId: string): Promise<{ accessToken: string; expiresIn: number }> {
        const accessToken = await this.jwtService.signAsync({ sub: tenantId });
        this.logger.log(`JWT issued for tenant ${tenantId}`);
        return { accessToken, expiresIn: 3600 };
    }
}

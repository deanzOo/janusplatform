import {Injectable, Logger} from '@nestjs/common';
import { PrismaService } from "../common/prisma/prisma.service";
import {createAccount, createUser, fromSeed} from "@nats-io/nkeys";
import {encodeAccount, encodeUser} from "@nats-io/jwt"
import {ConfigService} from "@nestjs/config";
import {SystemNatsService} from "../system-nats/system-nats.service";
import {CryptoService} from "../common/crypto/crypto.service";
import {Tenant} from "../../generated/prisma/client";
import {randomUUID} from "crypto";
import {
    TenantInclude,
    TenantOmit,
    TenantOrderByWithRelationInput,
    TenantSelect,
    TenantWhereInput,
    TenantWhereUniqueInput
} from "generated/prisma/models";
import { TenantScalarFieldEnum } from "generated/prisma/internal/prismaNamespace";
import { DefaultArgs } from "@prisma/client/runtime/client";

@Injectable()
export class TenantService {
    private readonly logger = new Logger(TenantService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly systemNatsService: SystemNatsService,
        private readonly cryptoService: CryptoService,
        private configService: ConfigService,
    ) {}

    async register(name: string) {
        this.logger.log(`Registering new tenant "${name}"...`);

        const newTenantAccount = createAccount();
        const newTenantId = randomUUID();
        this.logger.log(`Generated tenant ID ${newTenantId}, creating NATS account keypair...`);

        const operatorSeed = this.configService.get<string>("NATS_OPERATOR_SEED")!;
        const operator = fromSeed(new TextEncoder().encode(operatorSeed));
        const accountJwt = await encodeAccount(
            newTenantId,
            newTenantAccount,
            {
                limits: {
                    conn: -1,
                    subs: -1,
                    mem_storage: 1024 * 1024 * 128,
                    disk_storage: 1024 * 1024 * 1024,
                    streams: 100,
                    consumer: 100,
                    payload: 1024 * 100
                }
            },
            { signer: operator }
        );
        this.logger.log(`Signed account JWT for tenant ${newTenantId}`);

        this.logger.log(`Creating admin user "${name}-admin" for tenant ${newTenantId}...`);
        const adminUser = createUser();
        const userJwt = await encodeUser(`${name}-admin`, adminUser, newTenantAccount);
        const userSeedString = new TextDecoder().decode(adminUser.getSeed());
        const encryptedUserSeed = this.cryptoService.encrypt(userSeedString);
        const userPublicKey = adminUser.getPublicKey();

        const accountSeedString = new TextDecoder().decode(newTenantAccount.getSeed());
        const encryptedAccountSeed = this.cryptoService.encrypt(accountSeedString);
        const tenantPublicKey = newTenantAccount.getPublicKey();

        this.logger.log(`Encrypting credentials and pushing account JWT to NATS resolver...`);
        await this.systemNatsService.pushAccountJwt(tenantPublicKey, accountJwt);

        this.logger.debug(`Persisting tenant ${newTenantId} to database`);
        const tenant = await this.prisma.tenant.create({
            data: {
                id: newTenantId,
                name,
                natsAccountPub: tenantPublicKey,
                natsAccountSeed: encryptedAccountSeed,
                natsAccountJwt: accountJwt,
                natsUserJwt: userJwt,
                natsUserPub: userPublicKey,
                natsUserSeed: encryptedUserSeed
            }
        });
        this.logger.log(`Tenant "${name}" registered successfully (id: ${newTenantId})`);
        return tenant;
    }

    getById(tenantId: string): Promise<Tenant | null> {
        this.logger.debug(`Looking up tenant ${tenantId}`);
        return this.prisma.tenant.findUnique({ where: { id: tenantId } });
    }

    list(limit: number = 15, offset: number = 0): Promise<Tenant[]> {
        return this.prisma.tenant.findMany({
            take: limit,
            skip: offset
        });
    }

    async setApiKey(tenantId: string, apiKeyHash: string, apiKeyPrefix: string) {
        this.logger.log(`Setting API key for tenant ${tenantId} (prefix: ${apiKeyPrefix})`);
        return this.prisma.tenant.update({
            where: { id: tenantId },
            data: { apiKeyHash, apiKeyPrefix },
        });
    }
}

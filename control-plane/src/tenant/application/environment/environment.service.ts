import {Injectable, Logger, NotFoundException} from '@nestjs/common';
import {Application} from "../../../../generated/prisma/client";
import {TenantService} from "../../tenant.service";
import {CryptoService} from "../../../common/crypto/crypto.service";
import {createUser, fromSeed} from "@nats-io/nkeys";
import {randomUUID} from "crypto";
import {encodeUser} from "@nats-io/jwt";
import {PrismaService} from "../../../common/prisma/prisma.service";
import {EnvironmentWhereInput} from "../../../../generated/prisma/models/Environment";

@Injectable()
export class EnvironmentService {
    private readonly logger = new Logger(EnvironmentService.name);
    constructor(
        private readonly tenantService: TenantService,
        private readonly cryptoService: CryptoService,
        private readonly prismaService: PrismaService,
    ) {}
    async create(application: Application, name: string) {
        const tenantId = application.tenantId;
        this.logger.log(`Creating environment "${name}" for application ${application.name} (tenant: ${tenantId})...`);

        const tenant = await this.tenantService.getById(tenantId);
        if (!tenant) {
            this.logger.error(`Tenant ${tenantId} not found — cannot create environment`);
            throw new NotFoundException(`Tenant ${tenantId} not found`);
        }

        const tenantSeed = this.cryptoService.decrypt(tenant.natsAccountSeed);
        const tenantAccount = fromSeed(new TextEncoder().encode(tenantSeed));

        const appId = application.id;
        const envId = randomUUID();
        const subjectPrefix = `${tenantId}.${appId}.${envId}`.replaceAll('-', '_');

        this.logger.log(`Generating NATS user for environment ${envId} (subject prefix: ${subjectPrefix})...`);
        const applicationEnvironmentUser = createUser();
        const userJwt = await encodeUser(subjectPrefix, applicationEnvironmentUser, tenantAccount, {
            pub: {
                allow: [
                    `${subjectPrefix}.>`,
                    "$JS.API.INFO",
                    "$JS.API.STREAM.INFO.>",
                    "$JS.API.>"
                ]
            },
            sub: {
                allow: [
                    `${subjectPrefix}.>`,
                    "_INBOX.>",
                    "$JS.API.>"
                ]
            }
        });
        const userSeedString = new TextDecoder().decode(applicationEnvironmentUser.getSeed());
        const encryptedUserSeed = this.cryptoService.encrypt(userSeedString);
        const userPublicKey = applicationEnvironmentUser.getPublicKey();

        const environment = await this.prismaService.environment.create({
            data: {
                id: envId,
                applicationId: appId,
                name,
                natsUserJwt: userJwt,
                natsUserSeed: encryptedUserSeed,
                natsUserPub: userPublicKey
            }
        });
        this.logger.log(`Environment "${name}" created (id: ${envId}) for application ${application.name}`);

        return {
            ...environment,
            credentials: { natsUserJwt: userJwt, natsUserSeed: userSeedString },
        };
    }

    async rotateCredentials(environmentId: string) {
        const env = await this.prismaService.environment.findUnique({
            where: { id: environmentId },
            include: { application: true },
        });
        if (!env) throw new NotFoundException(`Environment ${environmentId} not found`);

        const tenant = await this.tenantService.getById(env.application.tenantId);
        if (!tenant) throw new NotFoundException(`Tenant not found`);

        const tenantSeed = this.cryptoService.decrypt(tenant.natsAccountSeed);
        const tenantAccount = fromSeed(new TextEncoder().encode(tenantSeed));

        const subjectPrefix = `${env.application.tenantId}.${env.applicationId}.${env.id}`.replaceAll('-', '_');
        this.logger.log(`Rotating NATS credentials for environment ${environmentId} (subject prefix: ${subjectPrefix})...`);

        const newUser = createUser();
        const userJwt = await encodeUser(subjectPrefix, newUser, tenantAccount, {
            pub: {
                allow: [
                    `${subjectPrefix}.>`,
                    "$JS.API.INFO",
                    "$JS.API.STREAM.INFO.>",
                    "$JS.API.>"
                ]
            },
            sub: {
                allow: [
                    `${subjectPrefix}.>`,
                    "_INBOX.>",
                    "$JS.API.>"
                ]
            }
        });
        const userSeedString = new TextDecoder().decode(newUser.getSeed());
        const encryptedUserSeed = this.cryptoService.encrypt(userSeedString);
        const userPublicKey = newUser.getPublicKey();

        await this.prismaService.environment.update({
            where: { id: environmentId },
            data: { natsUserJwt: userJwt, natsUserSeed: encryptedUserSeed, natsUserPub: userPublicKey },
        });
        this.logger.log(`Credentials rotated for environment ${environmentId}`);

        return { natsUserJwt: userJwt, natsUserSeed: userSeedString };
    }

    getById(id: string) {
        return this.prismaService.environment.findUnique({
            where: { id }
        });
    }

    list(limit?: number, offset?: number, where?: EnvironmentWhereInput) {
        return this.prismaService.environment.findMany({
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

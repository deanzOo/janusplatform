import {Injectable, InternalServerErrorException, Logger, OnModuleInit} from '@nestjs/common';
import {PrismaClient} from "../../../generated/prisma/client";
import {ConfigService} from "@nestjs/config";
import {PrismaPg} from "@prisma/adapter-pg";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
    private readonly logger = new Logger(PrismaService.name);

    constructor(private configService: ConfigService) {
        const dbUrl = configService.get<string>('DATABASE_URL');
        if (!dbUrl) {
            throw new InternalServerErrorException('Missing DATABASE_URL environment variable');
        }
        const adapter = new PrismaPg(dbUrl);
        super({ adapter });
    }

    async onModuleInit() {
        this.logger.log('Connecting to PostgreSQL...');
        await this.$connect();
        this.logger.log('Connected to PostgreSQL');
    }
}

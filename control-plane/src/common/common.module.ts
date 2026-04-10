import { Module } from '@nestjs/common';
import { CryptoService } from './crypto/crypto.service';
import {PrismaService} from "./prisma/prisma.service";
import {ConfigModule} from "@nestjs/config";

@Module({
  imports: [ConfigModule],
  providers: [CryptoService, PrismaService],
  exports: [CryptoService, PrismaService],
})
export class CommonModule {}

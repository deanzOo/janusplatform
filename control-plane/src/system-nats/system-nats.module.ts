import { Module } from '@nestjs/common';
import { SystemNatsService } from './system-nats.service';
import { ConfigModule } from "@nestjs/config";

@Module({
  imports: [ConfigModule],
  providers: [SystemNatsService],
  exports: [SystemNatsService],
})
export class SystemNatsModule {}

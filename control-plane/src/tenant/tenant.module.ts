import { Module } from '@nestjs/common';
import { TenantService } from './tenant.service';
import { SystemNatsModule } from '../system-nats/system-nats.module';
import { ConfigModule } from '@nestjs/config';
import { CommonModule } from '../common/common.module';
import { AuthModule } from '../auth/auth.module';
import { ApplicationService } from './application/application.service';
import { EnvironmentService } from './application/environment/environment.service';
import { FlagMetaService } from './application/flagmeta/flag-meta.service';
import { FlagStateService } from './application/environment/flagstate/flag-state.service';
import { TenantNatsService } from './tenant-nats/tenant-nats.service';
import { TenantRegistrationController, TenantMeController } from './tenant.controller';
import { ApplicationController } from './application/application.controller';

@Module({
  imports: [SystemNatsModule, ConfigModule, CommonModule, AuthModule],
  controllers: [TenantRegistrationController, TenantMeController, ApplicationController],
  providers: [TenantService, ApplicationService, EnvironmentService, FlagMetaService, FlagStateService, TenantNatsService],
  exports: [TenantService, ApplicationService, EnvironmentService, FlagMetaService, FlagStateService, TenantNatsService],
})
export class TenantModule {}

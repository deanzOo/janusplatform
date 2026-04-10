import { Module } from '@nestjs/common';
import { SystemNatsModule } from './system-nats/system-nats.module';
import { ConfigModule } from '@nestjs/config';
import { TenantModule } from './tenant/tenant.module';
import { CommonModule } from './common/common.module';
import { AuthModule } from './auth/auth.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath: ['.env.production', '.env', 'env.development'],
    }),
    AuthModule,
    SystemNatsModule,
    TenantModule,
    CommonModule
  ]
})
export class AppModule {}

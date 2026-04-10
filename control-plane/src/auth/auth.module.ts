import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { CommonModule } from '../common/common.module';

@Module({
    imports: [
        JwtModule.registerAsync({
            imports: [ConfigModule],
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
                secret: config.get<string>('JWT_SECRET'),
                signOptions: { expiresIn: '1h' },
            }),
        }),
        CommonModule,
        ConfigModule,
    ],
    controllers: [AuthController],
    providers: [
        AuthService,
        JwtAuthGuard,
        { provide: APP_GUARD, useExisting: JwtAuthGuard },
    ],
    exports: [AuthService],
})
export class AuthModule {}

import { Module } from '@nestjs/common';
import { OperatorModule } from './operator/operator.module';
import {ConfigModule} from "@nestjs/config";
import { CommonModule } from './common/common.module';

@Module({
  imports: [
      ConfigModule.forRoot({
        envFilePath: ['.env.production', '.env', 'env.development'],
      }),
      OperatorModule,
      CommonModule
  ]
})
export class AppModule {}

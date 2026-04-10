import { Module } from '@nestjs/common';
import { OperatorService } from './operator.service';
import {ConfigModule} from "@nestjs/config";
import {CommonModule} from "../common/common.module";

@Module({
  imports: [CommonModule, ConfigModule],
  providers: [OperatorService]
})
export class OperatorModule {}

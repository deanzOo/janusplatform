import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import {AppModule} from "./app.module";

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  logger.log('Starting JanusPlatform Operator...');
  const app = await NestFactory.createApplicationContext(AppModule);
  logger.log('Operator started — waiting for provisioning messages');
}
bootstrap();

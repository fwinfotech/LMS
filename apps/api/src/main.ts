import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { Logger, LoggerErrorInterceptor } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { loadApiEnv } from './config/env.js';
import { buildOpenApiDocument } from './openapi.js';

async function bootstrap(): Promise<void> {
  // Fail fast on invalid configuration (T015) before Nest wires anything.
  loadApiEnv();

  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  app.useLogger(app.get(Logger));
  app.useGlobalInterceptors(new LoggerErrorInterceptor());
  // ValidationPipe + exception filter + guards are registered as APP_*
  // providers in AppModule so tests exercise the identical chain (T028).

  const document = buildOpenApiDocument(app);
  SwaggerModule.setup('docs', app, document);

  const port = Number(process.env['PORT'] ?? '3000');
  await app.listen(port);
}

void bootstrap();

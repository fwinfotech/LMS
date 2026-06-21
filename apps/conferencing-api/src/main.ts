import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import { Logger, LoggerErrorInterceptor } from 'nestjs-pino';

import { AppModule } from './app.module.js';
import { API_JSON_BODY_LIMIT } from './config/body-limit.js';
import { loadApiEnv } from './config/env.js';
import { buildOpenApiDocument } from './openapi.js';

async function bootstrap(): Promise<void> {
  // Fail fast on invalid configuration (T015) before Nest wires anything.
  loadApiEnv();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });
  // Feature 017 — brand-asset logo uploads carry a base64 image body (≈ 1.37× the raw
  // size); raise the JSON body limit above the brand-asset ceiling so a near-max logo
  // is accepted by the boundary (then the service enforces BRAND_ASSET_MAX_SIZE_BYTES).
  app.useBodyParser('json', { limit: API_JSON_BODY_LIMIT });
  app.useBodyParser('urlencoded', { limit: API_JSON_BODY_LIMIT, extended: true });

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

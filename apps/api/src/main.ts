import 'reflect-metadata';

import type { IncomingMessage } from 'node:http';

import { VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import { Logger } from 'nestjs-pino';

import { AppModule } from './app.module';
import { correlationMiddleware } from './common/correlation/correlation';
import { localeContextMiddleware } from './common/locale/locale-context';
import { tenantContextMiddleware } from './common/tenant/tenant-context';
import { AppConfigService } from './config/app-config.service';
import { setupSwagger } from './swagger';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  // One json body parser owns both media types: real SCIM 2.0 clients send `application/scim+json`
  // (FR-043), which Express's default parser would ignore. Registering our own parser before init
  // supersedes the default, so it must also cover `application/json`. The `verify` hook stashes the raw
  // bytes on the request so the PUBLIC NovaFlow billing webhook can verify the Stripe signature over the
  // original payload (a re-serialized body would never match a real signature).
  app.use(
    json({
      type: ['application/json', 'application/scim+json'],
      verify: (req: IncomingMessage & { rawBody?: Buffer }, _res, buf) => {
        if (buf?.length) req.rawBody = buf;
      },
    }),
  );
  app.use(correlationMiddleware);
  app.use(tenantContextMiddleware);
  app.use(localeContextMiddleware);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.enableShutdownHooks();
  setupSwagger(app);

  const config = app.get(AppConfigService);
  await app.listen(config.port);
  app.get(Logger).log(`Femto LMS API listening on :${config.port} (env=${config.nodeEnv})`);
}

void bootstrap();

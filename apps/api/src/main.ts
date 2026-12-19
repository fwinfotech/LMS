import 'reflect-metadata';

import { VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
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

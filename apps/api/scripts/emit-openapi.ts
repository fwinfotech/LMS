import 'reflect-metadata';

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { NestFactory } from '@nestjs/core';

import { AppModule } from '../src/app.module';
import { buildOpenApiDocument } from '../src/swagger';

/** Emits the OpenAPI 3.1 doc to packages/api-client for client generation (Art. XI). No Redis needed. */
async function main(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger: false });
  await app.init();
  const doc = buildOpenApiDocument(app);
  const out = join(__dirname, '..', '..', '..', 'packages', 'api-client', 'openapi.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`);
  await app.close();
  process.stdout.write(`OpenAPI 3.1 document written to ${out}\n`);
}

void main();

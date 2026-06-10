/**
 * Emits the OpenAPI document to apps/api/openapi.json (gitignored) without
 * binding to a port. Used by @repo/api-client's `generate` script.
 */
import 'reflect-metadata';
import { writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module.js';
import { buildOpenApiDocument } from '../src/openapi.js';

const here = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(here, '..', 'openapi.json');

const app = await NestFactory.create(AppModule, { logger: false });
try {
  const document = buildOpenApiDocument(app);
  await writeFile(outPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  process.stdout.write(`OpenAPI document written to ${outPath}\n`);
} finally {
  await app.close();
}

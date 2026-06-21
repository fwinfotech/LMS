/**
 * Emits the OpenAPI document to apps/api/openapi.json (gitignored) without
 * binding to a port. Used by @repo/conferencing-api-client's `generate` script.
 *
 * CODEGEN-ONLY environment: building the document instantiates AppModule,
 * whose env loader fails fast on missing secrets (T015). Codegen needs no
 * real secrets and performs no I/O, so deterministic placeholders are
 * installed for any variable not already set. They are NEVER used to serve
 * traffic.
 */
import 'reflect-metadata';

process.env['NODE_ENV'] ??= 'test';
process.env['DATABASE_URL'] ??= 'postgresql://codegen:codegen@localhost:5434/codegen';
process.env['JWT_SECRET'] ??= Buffer.alloc(32, 1).toString('base64');
process.env['MFA_ENC_KEY'] ??= Buffer.alloc(32, 2).toString('base64');

const { writeFile } = await import('node:fs/promises');
const { dirname, resolve } = await import('node:path');
const { fileURLToPath } = await import('node:url');
const { NestFactory } = await import('@nestjs/core');
const { AppModule } = await import('../src/app.module.js');
const { buildOpenApiDocument } = await import('../src/openapi.js');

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

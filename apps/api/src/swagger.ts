import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

/** Builds the OpenAPI 3.1 document — the single source of truth for @repo/api-client (Art. XI). */
export const buildOpenApiDocument = (app: INestApplication): OpenAPIObject => {
  const config = new DocumentBuilder()
    .setTitle('Lumen LMS API')
    .setDescription('Contract-first API for the Lumen LMS (Art. XI).')
    .setVersion('1.0.0')
    .addBearerAuth()
    .addGlobalParameters({
      name: 'Idempotency-Key',
      in: 'header',
      required: false,
      schema: { type: 'string' },
      description: 'Client-supplied key making non-idempotent POSTs retry-safe (Art. X).',
    })
    .build();
  const doc = SwaggerModule.createDocument(app, config);
  doc.openapi = '3.1.0';
  return doc;
};

export const setupSwagger = (app: INestApplication): void => {
  const doc = buildOpenApiDocument(app);
  SwaggerModule.setup('docs', app, doc, { jsonDocumentUrl: 'docs-json' });
};

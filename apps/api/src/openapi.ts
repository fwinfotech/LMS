import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';

/**
 * Builds the OpenAPI document. Shared between the HTTP bootstrap (Swagger UI)
 * and scripts/emit-openapi.ts (codegen input for @repo/api-client).
 *
 * The installed @nestjs/swagger (11.4.4) supports OpenAPI 3.1 via
 * DocumentBuilder.setOpenAPIVersion (verified in the package source), so the
 * emitted document declares `openapi: "3.1.0"`.
 */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setOpenAPIVersion('3.1.0')
    .setTitle('VideoMeet API')
    .setDescription('Secure niche video conferencing SaaS — HTTP API')
    .setVersion('0.1.0')
    .build();

  return SwaggerModule.createDocument(app, config);
}

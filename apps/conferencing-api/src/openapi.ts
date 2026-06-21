import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

/**
 * Builds the OpenAPI document. Shared between the HTTP bootstrap (Swagger UI)
 * and scripts/emit-openapi.ts (codegen input for @repo/conferencing-api-client).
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
    // Feature 019 — the machine-auth security schemes on the SINGLE published contract
    // (the public API IS this contract — no parallel surface, FR-001). An API key is
    // presented as `Authorization: Bearer vmk_<keyId>.<secret>`; the OAuth
    // client-credentials flow exchanges a client at /oauth/token for a bearer JWT.
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        description: 'API key (vmk_<keyId>.<secret>) or session/OAuth bearer token',
      },
      'ApiKey',
    )
    .addOAuth2(
      {
        type: 'oauth2',
        flows: { clientCredentials: { tokenUrl: '/oauth/token', scopes: {} } },
      },
      'OAuth2ClientCredentials',
    )
    .build();

  return SwaggerModule.createDocument(app, config);
}

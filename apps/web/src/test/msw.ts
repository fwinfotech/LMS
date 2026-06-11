import { HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createOpenApiHttp } from 'openapi-msw';
import type { paths } from '@repo/api-client';

/**
 * T039 — the single contract-typed mock layer (Article XX): handlers are
 * typed from the generated OpenAPI schema via openapi-msw, so mocks cannot
 * drift from the contract. Error envelopes (not part of the success-typed
 * schema) go through `apiError` + `response.untyped`.
 */
export const http = createOpenApiHttp<paths>({
  baseUrl: 'http://localhost:3000',
});

export const server = setupServer();

/** Binding error envelope from contracts/README.md. */
export function apiError(
  statusCode: number,
  code: string,
  details?: Record<string, unknown>,
): Response {
  return HttpResponse.json(
    {
      statusCode,
      code,
      message: code,
      correlationId: 'test-correlation-id',
      ...(details !== undefined ? { details } : {}),
    },
    { status: statusCode },
  );
}

/** A contract-shaped PublicAccount for tests. */
export function testAccount(
  overrides: Partial<{
    id: string;
    email: string;
    displayName: string;
    emailVerified: boolean;
    mfaEnabled: boolean;
    createdAt: string;
  }> = {},
) {
  return {
    id: '7d8b54a0-0000-4000-8000-000000000001',
    email: 'user@example.test',
    displayName: 'Test User',
    emailVerified: true,
    mfaEnabled: false,
    createdAt: '2026-06-01T00:00:00.000Z',
    ...overrides,
  };
}

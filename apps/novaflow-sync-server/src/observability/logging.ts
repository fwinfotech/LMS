import type { FastifyRequest } from 'fastify';
import type { LoggerOptions } from 'pino';

import type { ServerConfig } from '../config';
import { REQUEST_ID_HEADER,resolveRequestId } from './request-id';

/**
 * Header/field paths redacted from every log line (FR-005, SC-009): auth credentials and the dev
 * principal headers, on both request and response. `censor` replaces the value so the key may appear
 * but the secret never does.
 */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-account-id"]',
  'req.headers["x-workspace-id"]',
  'req.headers["x-role"]',
  'req.headers["idempotency-key"]',
  'res.headers["set-cookie"]',
  'headers.authorization',
  'headers.cookie',
];

/**
 * Pino options for the Fastify logger (FR-001/FR-005/FR-006). JSON output, level from the validated
 * config, mandatory redaction of auth/secret headers, and a serializer that logs *only* method/url/id
 * for a request and statusCode for a reply — never full bodies (FR-005).
 */
export function buildLoggerOptions(config: ServerConfig): LoggerOptions {
  return {
    level: config.logLevel,
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    serializers: {
      req(req: FastifyRequest) {
        return { id: req.id, method: req.method, url: req.url };
      },
      res(res: { statusCode: number }) {
        return { statusCode: res.statusCode };
      },
    },
  };
}

/**
 * `genReqId` for `Fastify({ genReqId })` — mints or reuses a sanitised correlation id (FR-002/FR-008)
 * from the inbound header. Fastify exposes the result as `req.id`.
 */
export function genReqId(req: { headers: Record<string, unknown> }): string {
  return resolveRequestId(req.headers[REQUEST_ID_HEADER]);
}

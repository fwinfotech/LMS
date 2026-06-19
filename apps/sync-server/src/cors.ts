import cors from '@fastify/cors';
import type { FastifyInstance } from 'fastify';

/**
 * CORS so the browser-served web/desktop clients can reach the API cross-origin. Every client call
 * carries custom headers (the dev-auth principal + Idempotency-Key), which trigger a preflight — so
 * without this the SPA's requests are blocked by the browser. Header auth is not cookie-based, so
 * `credentials` stays false and origins can be reflected (dev) or restricted via CORS_ORIGINS (prod).
 */
const ALLOWED_HEADERS = [
  'content-type',
  'x-account-id',
  'x-workspace-id',
  'x-role',
  'idempotency-key',
  'authorization',
];

export interface CorsConfig {
  /** Allowlist of origins, or true to reflect any origin. Defaults to CORS_ORIGINS env, else reflect. */
  origin?: boolean | string[];
}

export function resolveOrigin(config: CorsConfig = {}): boolean | string[] {
  if (config.origin !== undefined) return config.origin;
  const fromEnv = process.env.CORS_ORIGINS?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return fromEnv && fromEnv.length > 0 ? fromEnv : true;
}

export function registerCors(app: FastifyInstance, config: CorsConfig = {}): void {
  void app.register(cors, {
    origin: resolveOrigin(config),
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ALLOWED_HEADERS,
    exposedHeaders: ['idempotent-replay'],
    credentials: false,
    maxAge: 86400,
  });
}

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import type { ServerConfig } from '../config';
import { createMetrics, type Metrics } from './metrics';
import { REQUEST_ID_HEADER } from './request-id';

export interface ObservabilityDeps {
  /** Injectable metrics surface (tests pass a throwing sink to prove non-interference). */
  metrics?: Metrics;
  /**
   * Optional log sink override (tests pass a throwing fn to prove a logging failure never changes a
   * response — INV-OBS-NONINTERFERENCE). Receives the structured completion record.
   */
  onCompletion?: (record: Record<string, unknown>) => void;
}

/** Hang the per-request error code (set by the error handler) for metric attribution. */
declare module 'fastify' {
  interface FastifyRequest {
    /** Machine-readable error code of the mapped error response, if any (for metrics). */
    errorCode?: string;
    /** Monotonic start time (ns) for latency. */
    startTime?: bigint;
  }
}

const NS_PER_SEC = 1e9;
const NS_PER_MS = 1e6;

/** The workspace id for tenant *attribution* in logs (never a secret) (FR-005). */
function workspaceId(req: FastifyRequest): string | undefined {
  return req.principal?.workspaceId;
}

/**
 * Wire the observability lifecycle (FR-001/FR-003/FR-007/FR-009/FR-012):
 *  - onRequest: stamp the response correlation header + start the latency timer.
 *  - onResponse: emit exactly one structured completion log line and update metrics — both fully
 *    error-swallowed so a logger/metrics failure NEVER changes the response (INV-OBS-NONINTERFERENCE).
 *  - GET /metrics: Prometheus exposition, gated by METRICS_ENABLED (FR-009/FR-012).
 *
 * Returns the metrics surface so the caller (app.ts) can share it / tests can inspect it.
 */
export function registerObservability(
  app: FastifyInstance,
  config: ServerConfig,
  deps: ObservabilityDeps = {},
): Metrics {
  const metrics = deps.metrics ?? createMetrics();

  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    req.startTime = process.hrtime.bigint();
    // Echo the correlation id back to the caller (FR-004).
    reply.header(REQUEST_ID_HEADER, String(req.id));
  });

  app.addHook('onResponse', async (req: FastifyRequest, reply: FastifyReply) => {
    // Everything below is best-effort: observability degrades, the request does not (FR-007).
    let durationSeconds = 0;
    let durationMs = 0;
    try {
      if (req.startTime !== undefined) {
        const elapsedNs = Number(process.hrtime.bigint() - req.startTime);
        durationSeconds = elapsedNs / NS_PER_SEC;
        durationMs = elapsedNs / NS_PER_MS;
      }
    } catch {
      /* timer failure must not affect the response */
    }

    const route = req.routeOptions?.url ?? req.url;
    const statusCode = reply.statusCode;

    try {
      metrics.observeRequest({
        route,
        method: req.method,
        statusCode,
        durationSeconds,
        errorCode: req.errorCode,
      });
    } catch {
      /* metrics sink failure is swallowed (FR-007) */
    }

    try {
      const record: Record<string, unknown> = {
        requestId: String(req.id),
        method: req.method,
        route,
        status: statusCode,
        latencyMs: Math.round(durationMs * 1000) / 1000,
      };
      const ws = workspaceId(req);
      if (ws) record.workspaceId = ws;
      if (req.errorCode) record.errorCode = req.errorCode;

      if (deps.onCompletion) {
        deps.onCompletion(record);
      } else {
        // Exactly one structured completion line per request (FR-003, SC-001).
        req.log.info(record, 'request completed');
      }
    } catch {
      /* logging failure is swallowed (FR-007) */
    }
  });

  if (config.metricsEnabled) {
    app.get('/metrics', async (_req, reply) => {
      const body = await metrics.render();
      return reply.header('content-type', metrics.contentType).send(body);
    });
  }

  return metrics;
}

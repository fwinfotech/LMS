import { Counter, Histogram, Registry } from 'prom-client';
import { collectDefaultMetrics } from 'prom-client';

/**
 * Aggregate-only metric series for the sync-server (FR-010/FR-011). Label sets are deliberately
 * coarse — `route`, `method`, `status_class`, and machine-readable error `code` — with NO per-tenant,
 * per-account, or per-node identifiers, so the `/metrics` surface can never leak cross-workspace data
 * (INV-OBS-TENANT-ISOLATION).
 */
export interface Metrics {
  registry: Registry;
  requestsTotal: Counter<'route' | 'method' | 'status_class'>;
  requestDuration: Histogram<'route' | 'method'>;
  errorsTotal: Counter<'code'>;
  /** Record a completed request: increments the counter + observes latency, by aggregate labels. */
  observeRequest(args: {
    route: string;
    method: string;
    statusCode: number;
    durationSeconds: number;
    errorCode?: string;
  }): void;
  /** Prometheus text exposition (FR-009). */
  render(): Promise<string>;
  contentType: string;
}

/** 2xx → "2xx", etc. Keeps the label cardinality bounded (FR-010). */
export function statusClass(statusCode: number): string {
  return `${Math.floor(statusCode / 100)}xx`;
}

export function createMetrics(): Metrics {
  const registry = new Registry();
  // Process health: uptime, memory, event-loop (FR-010).
  collectDefaultMetrics({ register: registry });

  const requestsTotal = new Counter({
    name: 'http_requests_total',
    help: 'Total HTTP requests handled, by route, method, and status class.',
    labelNames: ['route', 'method', 'status_class'] as const,
    registers: [registry],
  });

  const requestDuration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request latency in seconds, by route and method.',
    labelNames: ['route', 'method'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });

  const errorsTotal = new Counter({
    name: 'http_errors_total',
    help: 'Total error responses, by machine-readable error code.',
    labelNames: ['code'] as const,
    registers: [registry],
  });

  return {
    registry,
    requestsTotal,
    requestDuration,
    errorsTotal,
    observeRequest({ route, method, statusCode, durationSeconds, errorCode }) {
      const labels = { route, method, status_class: statusClass(statusCode) };
      requestsTotal.inc(labels);
      requestDuration.observe({ route, method }, durationSeconds);
      if (errorCode) errorsTotal.inc({ code: errorCode });
    },
    render() {
      return registry.metrics();
    },
    contentType: registry.contentType,
  };
}

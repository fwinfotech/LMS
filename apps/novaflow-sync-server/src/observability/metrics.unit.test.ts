import { describe, expect, it } from 'vitest';

import { createMetrics, statusClass } from './metrics';

describe('statusClass', () => {
  it('buckets by hundreds', () => {
    expect(statusClass(200)).toBe('2xx');
    expect(statusClass(404)).toBe('4xx');
    expect(statusClass(429)).toBe('4xx');
    expect(statusClass(500)).toBe('5xx');
  });
});

describe('metrics registry', () => {
  it('increments counters and observes histograms', async () => {
    const m = createMetrics();
    m.observeRequest({ route: '/v1/nodes', method: 'GET', statusCode: 200, durationSeconds: 0.01 });
    m.observeRequest({ route: '/v1/nodes', method: 'GET', statusCode: 200, durationSeconds: 0.02 });
    m.observeRequest({ route: '/v1/x', method: 'POST', statusCode: 404, durationSeconds: 0.03, errorCode: 'NOT_FOUND' });

    const text = await m.render();
    expect(text).toContain('http_requests_total{route="/v1/nodes",method="GET",status_class="2xx"} 2');
    expect(text).toContain('http_errors_total{code="NOT_FOUND"} 1');
    expect(text).toContain('http_request_duration_seconds_bucket');
  });

  it('the exposition is parseable Prometheus text with process health', async () => {
    const m = createMetrics();
    const text = await m.render();
    // Default process collectors (FR-010): uptime + memory.
    expect(text).toMatch(/process_cpu_seconds_total|process_resident_memory_bytes|nodejs_/);
    // Every metric has a HELP + TYPE comment line.
    expect(text).toContain('# HELP http_requests_total');
    expect(text).toContain('# TYPE http_requests_total counter');
  });

  it('label sets are aggregate-only — no per-tenant/per-node identifiers', async () => {
    const m = createMetrics();
    m.observeRequest({ route: '/v1/nodes/:id', method: 'GET', statusCode: 200, durationSeconds: 0.01 });
    const text = await m.render();
    // The only labels that appear are the aggregate ones.
    const labelNames = new Set<string>();
    for (const match of text.matchAll(/^http_[a-z_]+(?:_bucket|_sum|_count)?\{([^}]*)\}/gm)) {
      for (const pair of (match[1] ?? '').split(',')) {
        const k = pair.split('=')[0]?.trim();
        if (k) labelNames.add(k);
      }
    }
    for (const name of labelNames) {
      expect(['route', 'method', 'status_class', 'code', 'le']).toContain(name);
    }
    expect(text).not.toMatch(/workspace_id|account_id|node_id|tenant/);
  });
});

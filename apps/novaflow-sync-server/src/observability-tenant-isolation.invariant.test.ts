import { afterEach, describe, expect, it } from 'vitest';

import { buildAppFull } from './app';
import { loadConfig } from './config';

/**
 * INV-OBS-TENANT-ISOLATION (supporting): no secret/auth token and no full request body appears in any
 * emitted log line; `workspace_id` is present for attribution but no cross-workspace data leaks; the
 * `/metrics` payload is aggregate-only (FR-005/FR-011, SC-009).
 */
describe('INV-OBS-TENANT-ISOLATION', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    if (close) await close();
    close = undefined;
  });

  it('completion log carries workspaceId for attribution but no secret/body', async () => {
    const lines: Record<string, unknown>[] = [];
    const built = buildAppFull({
      config: loadConfig({ METRICS_ENABLED: 'true' }),
      enableRateLimit: false,
      observability: { onCompletion: (r) => lines.push(r) },
    });
    close = () => built.app.close();

    // Stamp a principal (as the resolve-principal seam would) so the log line gets workspaceId.
    built.app.addHook('onRequest', async (req) => {
      req.principal = { accountId: 'acc-1', workspaceId: 'ws-secret-attr', role: 'org_owner' };
    });
    built.app.post('/echo', async () => ({ data: { ok: true }, meta: {} }));

    await built.app.inject({
      method: 'POST',
      url: '/echo',
      headers: { authorization: 'Bearer super-secret-token', 'x-account-id': 'acc-1' },
      payload: { creditCard: '4111111111111111', secretField: 'do-not-log' },
    });

    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    const serialized = JSON.stringify(line);
    // Attribution present.
    expect(line.workspaceId).toBe('ws-secret-attr');
    // No secret token, no body field.
    expect(serialized).not.toContain('super-secret-token');
    expect(serialized).not.toContain('4111111111111111');
    expect(serialized).not.toContain('do-not-log');
    // The completion record has a bounded, known shape.
    expect(Object.keys(line).sort()).toEqual(
      ['latencyMs', 'method', 'requestId', 'route', 'status', 'workspaceId'].sort(),
    );
  });

  it('/metrics is aggregate-only — no workspace/account/node identifiers', async () => {
    const built = buildAppFull({
      config: loadConfig({ METRICS_ENABLED: 'true' }),
      enableRateLimit: false,
    });
    close = () => built.app.close();

    built.app.addHook('onRequest', async (req) => {
      req.principal = { accountId: 'acc-XYZ', workspaceId: 'ws-XYZ', role: 'org_owner' };
    });
    built.app.get('/v1/work', async () => ({ data: { ok: true }, meta: {} }));

    await built.app.inject({ method: 'GET', url: '/v1/work' });
    const res = await built.app.inject({ method: 'GET', url: '/metrics' });

    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('ws-XYZ');
    expect(res.body).not.toContain('acc-XYZ');
    expect(res.body).not.toMatch(/workspace_id|account_id|node_id/);
  });
});

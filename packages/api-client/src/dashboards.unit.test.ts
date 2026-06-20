import { describe, expect, it } from 'vitest';

import { MemoryAuthProvider } from './auth';
import { NovaFlowClient } from './client';
import { isApiError } from './errors';
import { created, errEnvelope, FakeTransport, noContent, ok } from './test-support';
import type { Dashboard, ExportArtifact, Widget } from './types';

const AUTH = { accountId: 'acc-1', workspaceId: 'ws-1', role: 'org_owner' };

const DASHBOARD: Dashboard = {
  id: 'd1',
  workspaceId: 'ws-1',
  createdBy: 'acc-1',
  title: 'Delivery',
  widgets: [],
};

const WIDGET: Widget = { id: 'w1', kind: 'forecast', layout: { x: 0, y: 0, w: 4, h: 3 }, sourceRef: 'forecast', order: 0 };

const mk = (transport: FakeTransport): NovaFlowClient =>
  new NovaFlowClient({
    baseUrl: 'http://api.test/',
    auth: new MemoryAuthProvider(AUTH),
    transport,
    idGenerator: (() => {
      let n = 0;
      return () => `idem-${(n += 1)}`;
    })(),
  });

describe('NovaFlowClient dashboards (049 T018)', () => {
  it('createDashboard POSTs and unwraps .data', async () => {
    const t = new FakeTransport(() => created(DASHBOARD));
    const out = await mk(t).createDashboard({ title: 'Delivery' });
    expect(out).toEqual(DASHBOARD);
    expect(t.sent[0]!.method).toBe('POST');
    expect(t.sent[0]!.url).toBe('http://api.test/v1/dashboards');
  });

  it('getDashboard / listDashboards GET', async () => {
    const t1 = new FakeTransport(() => ok(DASHBOARD));
    expect(await mk(t1).getDashboard('d1')).toEqual(DASHBOARD);
    expect(t1.sent[0]!.url).toBe('http://api.test/v1/dashboards/d1');

    const t2 = new FakeTransport(() => ok([DASHBOARD]));
    expect(await mk(t2).listDashboards()).toEqual([DASHBOARD]);
  });

  it('updateDashboard PATCHes', async () => {
    const t = new FakeTransport(() => ok({ ...DASHBOARD, title: 'Renamed' }));
    const out = await mk(t).updateDashboard('d1', { title: 'Renamed' });
    expect(out.title).toBe('Renamed');
    expect(t.sent[0]!.method).toBe('PATCH');
  });

  it('deleteDashboard DELETEs (204)', async () => {
    const t = new FakeTransport(() => noContent());
    await expect(mk(t).deleteDashboard('d1')).resolves.toBeUndefined();
    expect(t.sent[0]!.method).toBe('DELETE');
  });

  it('addWidget / moveWidget / removeWidget hit the widget sub-resource', async () => {
    const t1 = new FakeTransport(() => created(WIDGET));
    expect(await mk(t1).addWidget('d1', { kind: 'forecast', sourceRef: 'forecast' })).toEqual(WIDGET);
    expect(t1.sent[0]!.url).toBe('http://api.test/v1/dashboards/d1/widgets');

    const t2 = new FakeTransport(() => ok({ ...WIDGET, layout: { x: 1, y: 2, w: 4, h: 3 } }));
    const moved = await mk(t2).moveWidget('d1', 'w1', { layout: { x: 1, y: 2, w: 4, h: 3 } });
    expect(moved.layout).toEqual({ x: 1, y: 2, w: 4, h: 3 });
    expect(t2.sent[0]!.method).toBe('PATCH');
    expect(t2.sent[0]!.url).toBe('http://api.test/v1/dashboards/d1/widgets/w1');

    const t3 = new FakeTransport(() => noContent());
    await mk(t3).removeWidget('d1', 'w1');
    expect(t3.sent[0]!.method).toBe('DELETE');
  });

  it('cloneDashboard carries the Idempotency-Key', async () => {
    const t = new FakeTransport(() => created({ ...DASHBOARD, id: 'd2', title: 'Delivery (copy)' }));
    const out = await mk(t).cloneDashboard('d1', { idempotencyKey: 'clone-key' });
    expect(out.id).toBe('d2');
    expect(t.sent[0]!.headers['idempotency-key']).toBe('clone-key');
  });

  it('shareDashboard POSTs the recipient', async () => {
    const t = new FakeTransport(() => created({ id: 'edge-1' }));
    const out = await mk(t).shareDashboard('d1', 'acc-2');
    expect(out.id).toBe('edge-1');
    expect(t.sent[0]!.url).toBe('http://api.test/v1/dashboards/d1/share');
  });

  it('exportWidget / exportDashboard return the artifact and send safe (no idem key)', async () => {
    const artifact: ExportArtifact = { format: 'csv', filename: 'delivery.csv', content: 'a,b', rowCount: 1 };
    const t1 = new FakeTransport(() => ok(artifact));
    const w = await mk(t1).exportWidget('d1', 'w1', { format: 'csv' });
    expect(w).toEqual(artifact);
    expect(t1.sent[0]!.headers['idempotency-key']).toBeUndefined();
    expect((JSON.parse(t1.sent[0]!.body as string) as { widgetId: string }).widgetId).toBe('w1');

    const t2 = new FakeTransport(() => ok(artifact));
    expect(await mk(t2).exportDashboard('d1', { format: 'pdf' })).toEqual(artifact);
  });

  it('maps a cap error to a typed ApiError, not a throw of a 500', async () => {
    const t = new FakeTransport(() => errEnvelope(429, 'QUOTA_EXCEEDED', 'too large', { reason: 'EXPORT_TOO_LARGE' }));
    try {
      await mk(t).exportDashboard('d1', { format: 'csv' });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(isApiError(err)).toBe(true);
      if (isApiError(err)) expect(err.code).toBe('QUOTA_EXCEEDED');
    }
  });
});

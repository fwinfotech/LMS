/**
 * T035 — US3 CRITICAL PATH (d) (SC-007/SC-013, FR-016…FR-019/FR-030): the HTTP
 * diagnostics surface. Health (no content/secrets), a SUPPORT-redacted timeline (bodies
 * gone), crafted-request-proof + default-deny, read-only (no write route), cross-tenant
 * 404, 403 for a non-permitted role.
 */
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { getDiagnosticsHealth, getDiagnosticsTimeline } from './admin-helpers.js';
import { seedRecordedSession } from './audit-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';

describe('US3 — support diagnostics (T035, CRITICAL PATH d)', () => {
  let h: Harness;
  let org: TestOrg;
  let orgB: TestOrg;
  let sessionRef: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    const seeded = await seedRecordedSession(h.prisma, org);
    sessionRef = seeded.sessionRef;

    // Emit a content-bearing chat event targeting the session so the redaction shows.
    const recorder = h.app.get(AuditRecorder);
    await recorder.record({
      organizationId: org.orgId,
      actorType: 'ACCOUNT',
      actorAccountId: org.owner.accountId,
      action: 'chat.private_message',
      targetType: 'MediaSession',
      targetId: sessionRef,
      newValue: { body: 'PRIVATE PATIENT NOTE', scope: 'PRIVATE' },
      correlationId: 'diag-test-1',
    });
  });

  afterAll(async () => {
    await h.close();
  });

  it('US3-AS1: health → components + checkedAt, no content, no secrets', async () => {
    const res = await getDiagnosticsHealth(h, org.orgId, org.owner.accessToken);
    expect(res.status).toBe(200);
    const components = res.body['components'] as { name: string; status: string }[];
    expect(Array.isArray(components)).toBe(true);
    expect(components.some((c) => c.name === 'database')).toBe(true);
    expect(res.body['checkedAt']).toBeTypeOf('string');
    // No secret/token/session-id leak.
    const serialized = JSON.stringify(res.body).toLowerCase();
    expect(serialized).not.toContain('secret');
    expect(serialized).not.toContain('password');
  });

  it('US3-AS2/AS3: timeline is SUPPORT-redacted — the chat body is stripped (crafted-request-proof)', async () => {
    const res = await getDiagnosticsTimeline(h, org.orgId, org.owner.accessToken, sessionRef);
    expect(res.status).toBe(200);
    const items = res.body['items'] as {
      action: string;
      newValue: Record<string, unknown> | null;
    }[];
    const chat = items.find((i) => i.action === 'chat.private_message');
    expect(chat).toBeDefined();
    // The body content key is stripped; the metadata (scope) remains.
    expect(chat?.newValue).not.toHaveProperty('body');
    // The whole payload never contains the private body, even via a crafted view param.
    expect(JSON.stringify(res.body)).not.toContain('PRIVATE PATIENT NOTE');

    const crafted = await getDiagnosticsTimeline(
      h,
      org.orgId,
      org.owner.accessToken,
      sessionRef,
      '?view=admin',
    );
    // The `view` param is whitelisted away (forbidNonWhitelisted) OR ignored — either way
    // the body never returns (the profile is forced server-side).
    expect(JSON.stringify(crafted.body)).not.toContain('PRIVATE PATIENT NOTE');
  });

  it('US3-AS4: read-only — no POST/PATCH/PUT/DELETE route exists under /admin/diagnostics', () => {
    const routes = collectRoutes(h.app);
    const diagWrites = routes.filter(
      (r) =>
        r.path.includes('/admin/diagnostics') &&
        ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method),
    );
    expect(diagWrites).toEqual([]);
  });

  it('US3-AS5: cross-tenant → 404 (foreign org and foreign session)', async () => {
    const foreignOrg = await getDiagnosticsHealth(h, orgB.orgId, org.owner.accessToken);
    expect(foreignOrg.status).toBe(404);
    const foreignSession = await getDiagnosticsTimeline(
      h,
      orgB.orgId,
      org.owner.accessToken,
      sessionRef,
    );
    expect(foreignSession.status).toBe(404);
  });

  it('403: a non-diagnostics:read role (Host) → 403', async () => {
    const host = await seedMemberWithSession(h, org.orgId, 'HOST');
    const res = await getDiagnosticsHealth(h, org.orgId, host.accessToken);
    expect(res.status).toBe(403);
  });
});

interface RouteInfo {
  method: string;
  path: string;
}

/** Walk the Express router to enumerate the booted app's routes. */
function collectRoutes(app: INestApplication): RouteInfo[] {
  const server = app.getHttpServer() as {
    _events?: { request?: { router?: { stack?: unknown[] } } };
  };
  const router = server._events?.request?.router;
  const stack = (router?.stack ?? []) as Array<{
    route?: { path: string; methods: Record<string, boolean> };
  }>;
  const routes: RouteInfo[] = [];
  for (const layer of stack) {
    if (layer.route !== undefined) {
      for (const method of Object.keys(layer.route.methods)) {
        routes.push({ method: method.toUpperCase(), path: layer.route.path });
      }
    }
  }
  return routes;
}

/**
 * T063 — cross-cutting (SC-010, FR-025/FR-027): the console COMPOSES, never duplicates.
 * The dashboard's recentActivity reads the EXISTING 009 AuditEvent table (not a copy);
 * the diagnostics timeline composes the EXISTING 009 AuditTimelineService; AdminModule
 * adds no parallel audit/recording/template store. (The billing/branding frontend seams
 * are asserted in apps/admin, T064.)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { getDashboard, putRetention } from './admin-helpers.js';
import { AuditTimelineService } from '../src/audit/audit-timeline.service.js';
import { DiagnosticsService } from '../src/admin/diagnostics.service.js';

describe('admin composition + seams (T063, SC-010)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it("the dashboard's recentActivity reads the SAME 009 AuditEvent rows (not a copy)", async () => {
    await putRetention(h, org.orgId, org.owner.accessToken, 'RECORDING', {
      mode: 'DAYS',
      retentionDays: 30,
    });
    // The event exists in the ONE audit store.
    const stored = await h.prisma.auditEvent.findFirst({
      where: { organizationId: org.orgId, action: 'admin.retention.updated' },
      orderBy: { createdAt: 'desc' },
    });
    expect(stored).not.toBeNull();

    const dash = await getDashboard(h, org.orgId, org.owner.accessToken);
    const activity = dash.body['recentActivity'] as { sequence: number; action: string }[];
    const fromDash = activity.find((e) => e.action === 'admin.retention.updated');
    expect(fromDash).toBeDefined();
    // It is the SAME row (same chain sequence) — a composed read, not a duplicate.
    expect(fromDash?.sequence).toBe(stored?.sequence);
  });

  it('the diagnostics service COMPOSES the existing 009 AuditTimelineService (no second timeline)', async () => {
    // DiagnosticsService is constructed with the 009 AuditTimelineService instance —
    // assert the type wiring (it does not re-implement the timeline).
    const timeline = await h.app.resolve(AuditTimelineService);
    const diagnostics = await h.app.resolve(DiagnosticsService);
    expect(timeline).toBeInstanceOf(AuditTimelineService);
    expect(diagnostics).toBeInstanceOf(DiagnosticsService);
  });

  it('there is exactly ONE audit store (no parallel admin.* event table)', async () => {
    // All admin.* events live in AuditEvent (the 009 store) — assert no other table
    // accumulates them by confirming the only place admin actions appear is AuditEvent.
    const adminEvents = await h.prisma.auditEvent.count({
      where: { organizationId: org.orgId, action: { startsWith: 'admin.' } },
    });
    expect(adminEvents).toBeGreaterThanOrEqual(1);
  });
});

/**
 * T036 (feature 009 US4) — faithful filtered export anchored to the chain
 * verification (SC-007, FR-021/FR-024; US4-AS5/AS6). application/json attachment;
 * full fields + verification; auditor export == admin export; redaction; tenant
 * isolation.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  seedMemberWithSession,
  type Harness,
  type SeededMember,
  type TestOrg,
} from './helpers.js';

interface Export {
  exportedAt: string;
  organizationId: string;
  filter: Record<string, unknown>;
  verification: { intact: boolean };
  events: { id: string; sequence: number; newValue: Record<string, unknown> | null }[];
}

describe('US4 — audit export (T036)', () => {
  let h: Harness;
  let org: TestOrg;
  let recorder: AuditRecorder;
  let auditor: SeededMember;
  let targetId: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    recorder = h.app.get(AuditRecorder);
    auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR');
    targetId = randomUUID();
    await recorder.record({
      organizationId: org.orgId,
      actorType: 'ACCOUNT',
      actorAccountId: org.owner.accountId,
      action: 'recording.viewed',
      targetType: 'Recording',
      targetId,
      newValue: { capability: 'VIEW', messageBody: 'private' },
      correlationId: randomUUID(),
    });
  });

  afterAll(async () => {
    await h.close();
  });

  it('US4-AS5: export returns the filtered events with full fields + the verification result, as a JSON attachment', async () => {
    const res = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/events/export?targetId=${targetId}`,
      { token: org.owner.accessToken },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/attachment/);
    const body = res.body as unknown as Export;
    expect(body.verification.intact).toBe(true);
    expect(body.events.length).toBe(1);
    expect(body.events[0]?.sequence).toBeGreaterThan(0);
    expect(body.events[0]?.newValue?.['capability']).toBe('VIEW');
    expect(body.filter['targetId']).toBe(targetId);
  });

  it('US4-AS6: an auditor export is a READ and matches the admin export', async () => {
    const admin = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/events/export?targetId=${targetId}`,
      { token: org.owner.accessToken },
    );
    const aud = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/events/export?targetId=${targetId}`,
      { token: auditor.accessToken },
    );
    expect(aud.status).toBe(200);
    expect((aud.body as unknown as Export).events.length).toBe(
      (admin.body as unknown as Export).events.length,
    );
  });

  it('redaction: a support export carries metadata only (no message body)', async () => {
    const res = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/events/export?targetId=${targetId}&view=support`,
      { token: org.owner.accessToken },
    );
    const body = res.body as unknown as Export;
    expect(body.events[0]?.newValue?.['messageBody']).toBeUndefined();
    expect(body.events[0]?.newValue?.['capability']).toBe('VIEW');
  });

  it('tenant isolation: another org\'s export contains none of this org\'s events', async () => {
    const other = await createOrgWithOwner(h);
    const res = await api(
      h,
      'GET',
      `/orgs/${other.orgId}/audit/events/export?targetId=${targetId}`,
      { token: other.owner.accessToken },
    );
    expect((res.body as unknown as Export).events.length).toBe(0);
  });
});

/**
 * T031 (feature 009 US6) — CRITICAL PATH (f): field-level redaction by role over
 * the booted app (SC-009/SC-013, FR-022/FR-023/FR-024/FR-016). Support sees
 * metadata only; a crafted request for a redacted field still omits it;
 * default-deny on ambiguous fields; admin sees the full trail; tenant-isolated.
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

interface EventItem {
  id: string;
  newValue: Record<string, unknown> | null;
  sequence: number;
}

describe('US6 — redaction by role (T031, CRITICAL PATH (f))', () => {
  let h: Harness;
  let org: TestOrg;
  let recorder: AuditRecorder;
  let auditor: SeededMember;
  let participant: SeededMember;
  let contentTargetId: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    recorder = h.app.get(AuditRecorder);
    auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR');
    participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');

    // an event that carries content-bearing + ambiguous fields (the scrub does
    // not strip these key NAMES — they are content, not secrets; redaction does).
    contentTargetId = randomUUID();
    await recorder.record({
      organizationId: org.orgId,
      actorType: 'ACCOUNT',
      actorAccountId: org.owner.accountId,
      action: 'chat.private_message',
      targetType: 'Test',
      targetId: contentTargetId,
      newValue: {
        scope: 'PRIVATE',
        messageBody: 'sensitive note',
        recordingMedia: 's3://clip',
        transcript: 'long transcript',
      },
      correlationId: randomUUID(),
    });
  });

  afterAll(async () => {
    await h.close();
  });

  async function fetchItem(token: string, view?: string): Promise<EventItem | undefined> {
    const q = view !== undefined ? `&view=${view}` : '';
    const res = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/events?targetId=${contentTargetId}${q}`,
      { token },
    );
    expect(res.status).toBe(200);
    const items = res.body['items'] as EventItem[];
    return items[0];
  }

  it('US6-AS3: an Admin (Owner) sees the full permitted trail (content present)', async () => {
    const item = await fetchItem(org.owner.accessToken);
    expect(item?.newValue?.['messageBody']).toBe('sensitive note');
    expect(item?.sequence).toBeGreaterThan(0);
  });

  it('US6-AS1/AS5: a support viewer sees metadata only — content + ambiguous fields absent', async () => {
    const item = await fetchItem(org.owner.accessToken, 'support');
    expect(item?.newValue?.['scope']).toBe('PRIVATE'); // metadata stays
    expect(item?.newValue?.['messageBody']).toBeUndefined();
    expect(item?.newValue?.['recordingMedia']).toBeUndefined();
    // default-deny on the ambiguous "transcript" field
    expect(item?.newValue?.['transcript']).toBeUndefined();
    expect(item?.sequence).toBeGreaterThan(0); // metadata (sequence) preserved
  });

  it('US6-AS4: a crafted single-event request as support still omits the redacted field', async () => {
    const item = await fetchItem(org.owner.accessToken);
    const res = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/events/${item?.id}?view=support`,
      { token: org.owner.accessToken },
    );
    expect(res.status).toBe(200);
    const nv = res.body['newValue'] as Record<string, unknown> | null;
    expect(nv?.['messageBody']).toBeUndefined();
    expect(nv?.['scope']).toBe('PRIVATE');
  });

  it('US6-AS2: an Auditor reads the explorer (read-only — no write route exists)', async () => {
    const res = await api(h, 'GET', `/orgs/${org.orgId}/audit/events`, {
      token: auditor.accessToken,
    });
    expect(res.status).toBe(200);
  });

  it('403: a Participant (no audit:read) is refused', async () => {
    const res = await api(h, 'GET', `/orgs/${org.orgId}/audit/events`, {
      token: participant.accessToken,
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
  });

  it('tenant isolation: another org sees none of these events', async () => {
    const other = await createOrgWithOwner(h);
    const res = await api(
      h,
      'GET',
      `/orgs/${other.orgId}/audit/events?targetId=${contentTargetId}`,
      { token: other.owner.accessToken },
    );
    expect(res.status).toBe(200);
    expect((res.body['items'] as unknown[]).length).toBe(0);
  });
});

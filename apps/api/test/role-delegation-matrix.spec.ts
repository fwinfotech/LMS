/**
 * T081 — US8 CRITICAL PATH (SC-011): role × action matrix + delegation.
 * US8-AS1: Assistant with a live delegation creates for a host → host =
 * practitioner, createdBy = assistant, meeting.created actor = assistant.
 * US8-AS2: Assistant without delegation → 403 DELEGATION_REQUIRED (audited),
 * NOT PERMISSION_DENIED. US8-AS3: delegated edit/cancel permitted, audited.
 * US8-AS4: Participant/Auditor create/edit/cancel → 403 PERMISSION_DENIED;
 * Auditor write attempt recorded (access.denied).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestMember,
  type TestOrg,
} from './helpers.js';
import { createMeeting, futureIso } from './meetings-helpers.js';

describe('US8 — role/delegation matrix (T081, CRITICAL PATH)', () => {
  let h: Harness;
  let org: TestOrg;
  let host: TestMember;
  let assistant: TestMember;
  let participant: TestMember;
  let auditor: TestMember;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    host = await addMember(h, org, 'HOST', { displayName: 'Practitioner' });
    assistant = await addMember(h, org, 'ASSISTANT', { displayName: 'Assistant' });
    participant = await addMember(h, org, 'PARTICIPANT', { displayName: 'Client' });
    auditor = await addMember(h, org, 'AUDITOR', { displayName: 'Auditor' });
  });

  afterAll(async () => {
    await h.close();
  });

  async function grantDelegation(): Promise<void> {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/delegations`, {
      token: org.owner.accessToken,
      body: { hostAccountId: host.accountId, assistantAccountId: assistant.accountId },
    });
    if (res.status !== 201) {
      throw new Error(`grant failed ${res.status} ${JSON.stringify(res.body)}`);
    }
  }

  it('HOST can create their own meeting (own-scope)', async () => {
    const meeting = await createMeeting(h, org, host.accessToken, {
      type: 'INSTANT',
      title: 'Host own',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    expect(meeting.id).toBeTruthy();
  });

  it('US8-AS2: Assistant WITHOUT delegation → 403 DELEGATION_REQUIRED (audited, not PERMISSION_DENIED)', async () => {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: assistant.accessToken,
      body: {
        type: 'SCHEDULED',
        title: 'No delegation',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        startsAt: futureIso(60),
        hostAccountId: host.accountId,
      },
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('DELEGATION_REQUIRED');
    const denied = await findAuditEvents(h, {
      action: 'access.denied',
      actorAccountId: assistant.accountId,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
  });

  it('US8-AS1: Assistant WITH delegation → host = practitioner, createdBy = assistant, audit actor = assistant', async () => {
    await grantDelegation();
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: assistant.accessToken,
      body: {
        type: 'SCHEDULED',
        title: 'Delegated',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        startsAt: futureIso(60),
        hostAccountId: host.accountId,
      },
    });
    expect(res.status).toBe(201);
    const meeting = res.body['meeting'] as {
      id: string;
      hostAccountId: string;
      createdByAccountId: string;
    };
    expect(meeting.hostAccountId).toBe(host.accountId);
    expect(meeting.createdByAccountId).toBe(assistant.accountId);
    const created = await findAuditEvents(h, {
      action: 'meeting.created',
      targetId: meeting.id,
    });
    expect(created).toHaveLength(1);
    expect(created[0]!.actorAccountId).toBe(assistant.accountId);
  });

  it('US8-AS3: delegated Assistant can edit + cancel the host meeting, audited as assistant', async () => {
    await grantDelegation();
    const create = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: assistant.accessToken,
      body: {
        type: 'SCHEDULED',
        title: 'Delegated edit',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        startsAt: futureIso(60),
        hostAccountId: host.accountId,
      },
    });
    const meetingId = (create.body['meeting'] as { id: string }).id;
    const edit = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/meetings/${meetingId}`,
      { token: assistant.accessToken, body: { title: 'Edited by assistant' } },
    );
    expect(edit.status).toBe(200);
    const cancel = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meetingId}/cancel`,
      { token: assistant.accessToken },
    );
    expect(cancel.status).toBe(200);
    const cancelAudit = await findAuditEvents(h, {
      action: 'meeting.cancelled',
      targetId: meetingId,
    });
    expect(cancelAudit[0]!.actorAccountId).toBe(assistant.accountId);
  });

  it('after revocation the Assistant is denied again (DELEGATION_REQUIRED)', async () => {
    await grantDelegation();
    // Find + revoke the live delegation.
    const list = await api(h, 'GET', `/orgs/${org.orgId}/delegations`, {
      token: org.owner.accessToken,
    });
    const live = (list.body['items'] as { id: string; revokedAt: string | null }[]).find(
      (d) => d.revokedAt === null,
    );
    const del = await api(
      h,
      'DELETE',
      `/orgs/${org.orgId}/delegations/${live!.id}`,
      { token: org.owner.accessToken },
    );
    expect(del.status).toBe(204);
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: assistant.accessToken,
      body: {
        type: 'SCHEDULED',
        title: 'After revoke',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        startsAt: futureIso(60),
        hostAccountId: host.accountId,
      },
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('DELEGATION_REQUIRED');
  });

  it('US8-AS4: PARTICIPANT create → 403 PERMISSION_DENIED', async () => {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: participant.accessToken,
      body: {
        type: 'INSTANT',
        title: 'Nope',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
      },
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
  });

  it('US8-AS4: AUDITOR write attempt → 403 PERMISSION_DENIED AND recorded (access.denied)', async () => {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: auditor.accessToken,
      body: {
        type: 'INSTANT',
        title: 'Auditor write',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
      },
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
    const denied = await findAuditEvents(h, {
      action: 'access.denied',
      actorAccountId: auditor.accountId,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
  });

  it('AUDITOR can read meetings (read-only)', async () => {
    const res = await api(h, 'GET', `/orgs/${org.orgId}/meetings`, {
      token: auditor.accessToken,
    });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body['items'])).toBe(true);
  });
});

/**
 * T058 — US3: auto-admit rule CRUD (org-wide + meeting-scoped), validation
 * (both-null → 400), audit on each mutation, permission gate
 * (lobby:policy:manage), and tenant isolation (org B cannot touch org A's
 * rules → 404).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  seedMemberWithSession,
  type Harness,
  type TestOrg,
} from './helpers.js';

describe('US3 — auto-admit rule CRUD + tenant isolation (T058)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('creates a rule with a match condition; both-null is 400 VALIDATION_FAILED', async () => {
    const ok = await api(h, 'POST', `/orgs/${orgA.orgId}/lobby/auto-admit-rules`, {
      token: orgA.owner.accessToken,
      body: { matchRole: 'ASSISTANT', outcome: 'ADMIT' },
    });
    expect(ok.status).toBe(201);
    const ruleId = (ok.body['rule'] as { id: string }).id;
    const audited = await findAuditEvents(h, {
      action: 'lobby.policy_updated',
      targetId: ruleId,
    });
    expect(audited.length).toBeGreaterThan(0);

    const bad = await api(h, 'POST', `/orgs/${orgA.orgId}/lobby/auto-admit-rules`, {
      token: orgA.owner.accessToken,
      body: { outcome: 'ADMIT' },
    });
    expect(bad.status).toBe(400);
    expect(bad.body['code']).toBe('VALIDATION_FAILED');
  });

  it('update + delete each emit lobby.policy_updated', async () => {
    const created = await api(h, 'POST', `/orgs/${orgA.orgId}/lobby/auto-admit-rules`, {
      token: orgA.owner.accessToken,
      body: { matchInviteStatus: 'INVITED', outcome: 'ADMIT' },
    });
    const ruleId = (created.body['rule'] as { id: string }).id;

    const patched = await api(
      h,
      'PATCH',
      `/orgs/${orgA.orgId}/lobby/auto-admit-rules/${ruleId}`,
      { token: orgA.owner.accessToken, body: { enabled: false } },
    );
    expect(patched.status).toBe(200);
    expect((patched.body['rule'] as { enabled: boolean }).enabled).toBe(false);

    const deleted = await api(
      h,
      'DELETE',
      `/orgs/${orgA.orgId}/lobby/auto-admit-rules/${ruleId}`,
      { token: orgA.owner.accessToken },
    );
    expect(deleted.status).toBe(204);

    const audits = await findAuditEvents(h, {
      action: 'lobby.policy_updated',
      targetId: ruleId,
    });
    expect(audits.length).toBeGreaterThanOrEqual(3); // create + update + delete
  });

  it('permission gate: a PARTICIPANT lacks lobby:policy:manage → 403', async () => {
    const participant = await seedMemberWithSession(h, orgA.orgId, 'PARTICIPANT');
    const res = await api(h, 'POST', `/orgs/${orgA.orgId}/lobby/auto-admit-rules`, {
      token: participant.accessToken,
      body: { matchRole: 'HOST', outcome: 'ADMIT' },
    });
    expect(res.status).toBe(403);
  });

  it('tenant isolation: org B cannot read or mutate org A rules (404)', async () => {
    const created = await api(h, 'POST', `/orgs/${orgA.orgId}/lobby/auto-admit-rules`, {
      token: orgA.owner.accessToken,
      body: { matchRole: 'ASSISTANT', outcome: 'ADMIT' },
    });
    const ruleId = (created.body['rule'] as { id: string }).id;

    // Org B addressing org A's org id → 404 (foreign org, guard).
    const foreignOrg = await api(
      h,
      'GET',
      `/orgs/${orgA.orgId}/lobby/auto-admit-rules`,
      { token: orgB.owner.accessToken },
    );
    expect(foreignOrg.status).toBe(404);

    // Org B addressing its OWN org but org A's ruleId → 404 (tenant invisibility).
    const foreignRule = await api(
      h,
      'PATCH',
      `/orgs/${orgB.orgId}/lobby/auto-admit-rules/${ruleId}`,
      { token: orgB.owner.accessToken, body: { enabled: false } },
    );
    expect(foreignRule.status).toBe(404);
  });
});

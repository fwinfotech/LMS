/**
 * T063 (feature 009 polish) — attribution survives erasure (SC-016, FR-029). An
 * event attributed to an account stays attributable (the pseudonymous ref
 * survives; the explorer renders "Erased user") AND the chain still verifies
 * intact (the hash was over the unchanged ref — erasure does not break the chain).
 */
import type { PrismaClient } from '@repo/conferencing-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PRISMA } from '../src/database/database.module.js';
import {
  api,
  createAccount,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
  uniqueEmail,
} from './helpers.js';

describe('Audit attribution survives erasure (T063)', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    prisma = h.app.get<PrismaClient>(PRISMA);
  });

  afterAll(async () => {
    await h.close();
  });

  it('the event stays attributable as "Erased user" and the chain still verifies after erasure', async () => {
    // a member acts (invite accept emits an attributed event), then erases self
    const email = uniqueEmail('erase-me');
    const invite = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email, role: 'PARTICIPANT' },
    });
    expect(invite.status).toBe(201);
    const member = await createAccount(h, { email });
    const token = h.mailbox.lastTo(email, 'invitation')?.data['token'] as string;
    await api(h, 'POST', `/invitations/${token}/accept`, { token: member.accessToken, body: {} });

    // verify intact BEFORE erasure
    const before = await api(h, 'GET', `/orgs/${org.orgId}/audit/verify`, {
      token: org.owner.accessToken,
    });
    expect(before.body['intact']).toBe(true);

    // erase the member's account
    const erase = await api(h, 'POST', '/me/erasure', {
      token: member.accessToken,
      body: { password: member.password },
    });
    expect([200, 202]).toContain(erase.status);

    // the account row is anonymized; its events still reference its id
    const events = await prisma.auditEvent.findMany({
      where: { organizationId: org.orgId, actorAccountId: member.accountId },
    });
    expect(events.length).toBeGreaterThan(0);

    // the explorer renders the erased actor pseudonymously (never re-exposing PII)
    const res = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/events?actorAccountId=${member.accountId}`,
      { token: org.owner.accessToken },
    );
    expect(res.status).toBe(200);
    const items = res.body['items'] as { actor: { accountId?: string; displayName?: string } }[];
    expect(items.length).toBeGreaterThan(0);
    expect(items[0]?.actor.accountId).toBe(member.accountId); // the pseudonymous ref survives
    expect(items[0]?.actor.displayName).toBe('Erased user');

    // the chain STILL verifies intact (the hash was over the ref, unchanged)
    const after = await api(h, 'GET', `/orgs/${org.orgId}/audit/verify`, {
      token: org.owner.accessToken,
    });
    expect(after.body['intact']).toBe(true);
  });
});

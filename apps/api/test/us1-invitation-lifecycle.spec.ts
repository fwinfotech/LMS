/**
 * T032 — US1-AS2 (create), US1-AS4 (revoke), US1-AS5 (expiry + sweeper),
 * plus edge cases: supersede on re-invite, validity-days honored/validated,
 * inviter privilege loss keeps invites valid (FR-018, FR-020, FR-021, FR-023).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { InvitationExpirySweeper } from '../src/invitations/invitation-expiry.sweeper.js';
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  uniqueEmail,
  type Harness,
  type TestOrg,
} from './helpers.js';

describe('US1 — invitation lifecycle (T032)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('creates a PENDING invitation recording inviter/email/role/createdAt + email + audit (US1-AS2)', async () => {
    const email = uniqueEmail('host');
    const response = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email, role: 'HOST' },
    });
    expect(response.status).toBe(201);

    const invitation = response.body['invitation'] as Record<string, unknown>;
    expect(invitation['status']).toBe('PENDING');
    expect(invitation['email']).toBe(email);
    expect(invitation['role']).toBe('HOST');
    expect(invitation['createdAt']).toBeTypeOf('string');
    expect(
      (invitation['invitedBy'] as Record<string, unknown>)['accountId'],
    ).toBe(org.owner.accountId);
    expect(response.body['supersededInvitationId']).toBeNull();

    // Invitation message dispatched to the address (DevMailbox).
    expect(h.mailbox.lastTo(email, 'invitation')).toBeDefined();

    // No raw token at rest — only the SHA-256 hash (R15).
    const row = await h.prisma.invitation.findUniqueOrThrow({
      where: { id: invitation['id'] as string },
    });
    const rawToken = h.mailbox.lastTo(email, 'invitation')?.data['token'] as string;
    expect(row.tokenHash).not.toBe(rawToken);
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);

    const events = await findAuditEvents(h, {
      action: 'invitation.created',
      targetId: invitation['id'] as string,
    });
    expect(events).toHaveLength(1);
  });

  it('revoking a pending invitation makes it unusable + audited (US1-AS4)', async () => {
    const email = uniqueEmail('revokee');
    const created = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email, role: 'ASSISTANT' },
    });
    const invitationId = (created.body['invitation'] as { id: string }).id;
    const rawToken = h.mailbox.lastTo(email, 'invitation')?.data['token'] as string;

    const revoke = await api(
      h,
      'DELETE',
      `/orgs/${org.orgId}/invitations/${invitationId}`,
      { token: org.owner.accessToken },
    );
    expect(revoke.status).toBe(204);

    // The link is dead immediately.
    const preview = await api(h, 'GET', `/invitations/${rawToken}`);
    expect(preview.status).toBe(409);
    expect(preview.body['code']).toBe('INVITATION_REVOKED');

    // Revoking again — invalid transition (Article XII).
    const again = await api(
      h,
      'DELETE',
      `/orgs/${org.orgId}/invitations/${invitationId}`,
      { token: org.owner.accessToken },
    );
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe('INVITATION_NOT_PENDING');

    const events = await findAuditEvents(h, {
      action: 'invitation.revoked',
      targetId: invitationId,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.actorAccountId).toBe(org.owner.accountId);
    expect(events[0]?.createdAt).toBeInstanceOf(Date);
  });

  it('the sweeper transitions overdue PENDING → EXPIRED idempotently with one audit event (US1-AS5)', async () => {
    const email = uniqueEmail('expired');
    const created = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email, role: 'PARTICIPANT' },
    });
    const invitationId = (created.body['invitation'] as { id: string }).id;

    // Force the invitation overdue.
    await h.prisma.invitation.update({
      where: { id: invitationId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const sweeper = (h.app as INestApplication).get(InvitationExpirySweeper);
    await sweeper.sweep();

    const row = await h.prisma.invitation.findUniqueOrThrow({
      where: { id: invitationId },
    });
    expect(row.status).toBe('EXPIRED');

    // Idempotent: a second run is a no-op with NO duplicate audit event.
    await sweeper.sweep();
    const events = await findAuditEvents(h, {
      action: 'invitation.expired',
      targetId: invitationId,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.actorType).toBe('SYSTEM');
  });

  it('re-inviting an address supersedes the prior PENDING invite (FR-021)', async () => {
    const email = uniqueEmail('reinvite');
    const first = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email, role: 'HOST' },
    });
    const firstId = (first.body['invitation'] as { id: string }).id;
    const firstToken = h.mailbox.lastTo(email, 'invitation')?.data['token'] as string;

    const second = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email, role: 'ASSISTANT' },
    });
    expect(second.status).toBe(201);
    expect(second.body['supersededInvitationId']).toBe(firstId);

    const firstRow = await h.prisma.invitation.findUniqueOrThrow({
      where: { id: firstId },
    });
    expect(firstRow.status).toBe('SUPERSEDED');
    expect(firstRow.supersededById).toBe(
      (second.body['invitation'] as { id: string }).id,
    );

    // The superseded link is dead.
    const preview = await api(h, 'GET', `/invitations/${firstToken}`);
    expect(preview.status).toBe(409);
    expect(preview.body['code']).toBe('INVITATION_NOT_PENDING');

    // Exactly one PENDING per address per org (partial unique index).
    const pending = await h.prisma.invitation.count({
      where: { organizationId: org.orgId, email, status: 'PENDING' },
    });
    expect(pending).toBe(1);

    const events = await findAuditEvents(h, {
      action: 'invitation.superseded',
      targetId: firstId,
    });
    expect(events).toHaveLength(1);
  });

  it('honors org-configured invitationValidityDays and validates the 1–30 range (FR-020)', async () => {
    // 400 outside the range.
    const bad = await api(h, 'PATCH', `/orgs/${org.orgId}`, {
      token: org.owner.accessToken,
      body: { invitationValidityDays: 31 },
    });
    expect(bad.status).toBe(400);
    expect(bad.body['code']).toBe('VALIDATION_FAILED');

    const ok = await api(h, 'PATCH', `/orgs/${org.orgId}`, {
      token: org.owner.accessToken,
      body: { invitationValidityDays: 3 },
    });
    expect(ok.status).toBe(200);

    const email = uniqueEmail('threeday');
    const created = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email, role: 'HOST' },
    });
    const invitation = created.body['invitation'] as Record<string, string>;
    const lifetimeMs =
      Date.parse(invitation['expiresAt'] as string) -
      Date.parse(invitation['createdAt'] as string);
    expect(Math.round(lifetimeMs / 86_400_000)).toBe(3);

    // Restore the default for the rest of the suite.
    await api(h, 'PATCH', `/orgs/${org.orgId}`, {
      token: org.owner.accessToken,
      body: { invitationValidityDays: 7 },
    });
  });

  it("revoking the inviter's privileges does NOT invalidate their pending invites (spec edge case)", async () => {
    // An ADMIN (MFA-seeded) sends an invite, then loses their role.
    const admin = await addMember(h, org, 'ADMIN', { seedMfa: true });
    const email = uniqueEmail('orphan');
    const created = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: admin.accessToken,
      body: { email, role: 'PARTICIPANT' },
    });
    expect(created.status).toBe(201);
    const rawToken = h.mailbox.lastTo(email, 'invitation')?.data['token'] as string;

    // Demote the inviter to PARTICIPANT (owner action).
    const demote = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/members/${admin.membershipId}/role`,
      { token: org.owner.accessToken, body: { role: 'PARTICIPANT' } },
    );
    expect(demote.status).toBe(200);

    // The pending invite remains valid and previewable.
    const preview = await api(h, 'GET', `/invitations/${rawToken}`);
    expect(preview.status).toBe(200);
    expect(preview.body['status']).toBe('PENDING');
  });
});

/**
 * T104 — privacy/data-principal rights (FR-041..FR-043, C7): export with
 * zero secrets; erasure anonymizes + frees the address + keeps audit rows
 * resolving to "Erased user"; sole-Owner erasure → 409; verified email
 * change; append-only terms re-acceptance.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createAccount,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  uniqueEmail,
  type Harness,
} from './helpers.js';

describe('Privacy rights (T104)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('GET /me/export contains profile/membership/invitations/terms/sessions — and ZERO secrets (FR-042/FR-043)', async () => {
    const org = await createOrgWithOwner(h);
    const response = await api(h, 'GET', '/me/export', {
      token: org.owner.accessToken,
    });
    expect(response.status).toBe(200);

    const profile = response.body['profile'] as Record<string, unknown>;
    expect(profile['email']).toBe(org.owner.email);
    expect(response.body['membership']).not.toBeNull();
    expect(Array.isArray(response.body['invitations'])).toBe(true);
    expect(Array.isArray(response.body['termsAcceptances'])).toBe(true);
    expect(Array.isArray(response.body['sessions'])).toBe(true);

    const serialized = JSON.stringify(response.body).toLowerCase();
    for (const needle of [
      'passwordhash',
      'tokenhash',
      'refreshtokenhash',
      'mfasecret',
      'codehash',
      '"id"', // session ids excluded from the sessions metadata (FR-043)
    ]) {
      if (needle === '"id"') {
        // ids exist for profile etc.; the SESSION entries must not carry ids.
        const sessions = response.body['sessions'] as Record<string, unknown>[];
        for (const session of sessions) {
          expect(Object.keys(session)).not.toContain('id');
          expect(Object.keys(session)).not.toContain('refreshTokenHash');
        }
      } else {
        expect(serialized, needle).not.toContain(needle);
      }
    }

    const events = await findAuditEvents(h, {
      action: 'account.exported',
      actorAccountId: org.owner.accountId,
    });
    expect(events).toHaveLength(1);
  });

  it('erasure anonymizes, frees the address, revokes sessions, keeps audit rows; wrong password → 401', async () => {
    const actor = await createAccount(h, { displayName: 'To Be Erased' });

    const wrong = await api(h, 'POST', '/me/erasure', {
      token: actor.accessToken,
      body: { password: 'not-my-password-1' },
    });
    expect(wrong.status).toBe(401);

    const erased = await api(h, 'POST', '/me/erasure', {
      token: actor.accessToken,
      body: { password: actor.password },
    });
    expect(erased.status).toBe(202);
    expect(erased.body['erased']).toBe(true);

    const row = await h.prisma.account.findUniqueOrThrow({
      where: { id: actor.accountId },
    });
    expect(row.email).toBe(`erased+${actor.accountId}@erased.invalid`);
    expect(row.displayName).toBe('Erased user');
    expect(row.erasedAt).not.toBeNull();
    expect(row.mfaState).toBe('DISABLED');
    expect(row.passwordHash).not.toBe(actor.password);

    // Sessions revoked — the account is gone for its holder.
    expect(
      (await api(h, 'GET', '/me', { token: actor.accessToken })).status,
    ).toBe(401);
    const signin = await api(h, 'POST', '/auth/signin', {
      body: { email: actor.email, password: actor.password },
    });
    expect(signin.status).toBe(401);

    // The address is FREED for re-use (assumption 8).
    const reused = await api(h, 'POST', '/auth/signup', {
      body: {
        email: actor.email,
        displayName: 'New Person Same Address',
        password: 'a different passphrase 123',
        termsVersion: '2026-06-01',
      },
    });
    expect(reused.status).toBe(201);

    // Audit entries persist under the pseudonymous reference (C7).
    const events = await findAuditEvents(h, {
      actorAccountId: actor.accountId,
    });
    expect(events.map((e) => e.action)).toContain('account.erased');
    expect(events.length).toBeGreaterThan(1); // history retained
  });

  it('sole-Owner erasure is refused — 409 LAST_OWNER (FR-009)', async () => {
    const org = await createOrgWithOwner(h);
    const response = await api(h, 'POST', '/me/erasure', {
      token: org.owner.accessToken,
      body: { password: org.owner.password },
    });
    expect(response.status).toBe(409);
    expect(response.body['code']).toBe('LAST_OWNER');

    // Untouched.
    const row = await h.prisma.account.findUniqueOrThrow({
      where: { id: org.owner.accountId },
    });
    expect(row.erasedAt).toBeNull();
    expect(row.email).toBe(org.owner.email);
  });

  it('email change requires verification of the NEW address and is audited; pending invites stay bound to the old address', async () => {
    const org = await createOrgWithOwner(h);
    const actor = await createAccount(h);
    const oldEmail = actor.email;
    const newEmail = uniqueEmail('newaddr');

    // A pending invitation addressed to the OLD address.
    const invite = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email: oldEmail, role: 'PARTICIPANT' },
    });
    const invitationId = (invite.body['invitation'] as { id: string }).id;

    const request = await api(h, 'POST', '/me/email-change', {
      token: actor.accessToken,
      body: { newEmail, currentPassword: actor.password },
    });
    expect(request.status).toBe(202);

    // Email NOT changed until the new address confirms.
    expect(
      (
        await h.prisma.account.findUniqueOrThrow({
          where: { id: actor.accountId },
        })
      ).email,
    ).toBe(oldEmail);

    // The verification link went to the NEW address.
    const message = h.mailbox.lastTo(newEmail, 'verification');
    expect(message).toBeDefined();

    const confirm = await api(h, 'POST', '/me/email-change/confirm', {
      token: actor.accessToken,
      body: { token: message?.data['token'] },
    });
    expect(confirm.status).toBe(200);
    expect(
      (confirm.body['account'] as Record<string, unknown>)['email'],
    ).toBe(newEmail);

    const actions = (
      await findAuditEvents(h, { actorAccountId: actor.accountId })
    ).map((e) => e.action);
    expect(actions).toContain('account.email_change_requested');
    expect(actions).toContain('account.email_changed');

    // Pending invitations remain bound to the ORIGINAL address (spec edge).
    const invitation = await h.prisma.invitation.findUniqueOrThrow({
      where: { id: invitationId },
    });
    expect(invitation.email).toBe(oldEmail);

    // Conflicting address → 409.
    const other = await createAccount(h);
    const clash = await api(h, 'POST', '/me/email-change', {
      token: actor.accessToken,
      body: { newEmail: other.email, currentPassword: actor.password },
    });
    expect(clash.status).toBe(409);
    expect(clash.body['code']).toBe('EMAIL_ALREADY_REGISTERED');
  });

  it('terms re-acceptance APPENDS (never updates) — Article VIII', async () => {
    const actor = await createAccount(h);
    const before = await api(h, 'GET', '/me/terms', {
      token: actor.accessToken,
    });
    expect(before.status).toBe(200);
    const initialCount = (before.body['accepted'] as unknown[]).length;
    expect(initialCount).toBe(1); // collected at sign-up (FR-041)

    const accept = await api(h, 'POST', '/me/terms/accept', {
      token: actor.accessToken,
      body: { termsVersion: '2026-06-01' },
    });
    expect(accept.status).toBe(201);

    const after = await api(h, 'GET', '/me/terms', {
      token: actor.accessToken,
    });
    expect((after.body['accepted'] as unknown[]).length).toBe(
      initialCount + 1,
    );

    // A non-current version is refused.
    const stale = await api(h, 'POST', '/me/terms/accept', {
      token: actor.accessToken,
      body: { termsVersion: '1999-01-01' },
    });
    expect(stale.status).toBe(400);

    // Profile correction (FR-042) is audited with old/new values.
    const correction = await api(h, 'PATCH', '/me', {
      token: actor.accessToken,
      body: { displayName: 'Corrected Name' },
    });
    expect(correction.status).toBe(200);
    const corrections = await findAuditEvents(h, {
      action: 'account.profile_corrected',
      actorAccountId: actor.accountId,
    });
    expect(corrections).toHaveLength(1);
    expect(
      (corrections[0]?.newValue as Record<string, unknown>)['displayName'],
    ).toBe('Corrected Name');
  });
});

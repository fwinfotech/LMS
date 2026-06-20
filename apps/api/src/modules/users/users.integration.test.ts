import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { ConsentRequiredError, ForbiddenError } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { AuthService } from '../auth/application/auth.service';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import { ForbiddenActionError } from '../auth/domain/errors';
import { ArgonHasher } from '../auth/infrastructure/argon-hasher';
import { JwtTokenService } from '../auth/infrastructure/jwt-token.service';
import {
  PrismaAccountRepository,
  PrismaChallengeRepository,
  PrismaSessionRepository,
} from '../auth/infrastructure/prisma-auth.repository';
import { ConsentService } from '../consent/application/consent.service';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { AccountPiiAdapter } from '../consent/infrastructure/account-pii.adapter';
import { CryptoShredService } from '../consent/infrastructure/crypto-shred.service';
import {
  PrismaConsentLedger,
  PrismaConsentPurposeRepository,
} from '../consent/infrastructure/prisma-consent.repository';
import { InvitationsService } from './application/invitations.service';
import { MembersService } from './application/members.service';
import { ProfileService } from './application/profile.service';
import {
  InvitationExpiredError,
  InvitationNotPendingError,
  ProfileNotFoundError,
} from './domain/errors';
import { InvitationPiiAdapter } from './infrastructure/invitation-pii.adapter';
import { NoopNotifier } from './infrastructure/notifier.adapter';
import {
  PrismaInvitationRepository,
  PrismaMemberQueryRepository,
  PrismaUserProfileRepository,
} from './infrastructure/prisma-users.repository';
import { UserProfilePiiAdapter } from './infrastructure/user-profile-pii.adapter';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();

const accountsRepo = new PrismaAccountRepository();
const sessionsRepo = new PrismaSessionRepository();
const tokens = new JwtTokenService({
  jwtAccessSecret: 'test-access-secret-0123456789',
  jwtRefreshSecret: 'test-refresh-secret-0123456789',
} as unknown as AppConfigService);
const auth = new AuthService(
  accountsRepo,
  sessionsRepo,
  new PrismaChallengeRepository(),
  new ArgonHasher(),
  tokens,
  ids,
  clock,
  audit,
  policy,
);

const consent = new ConsentService(
  new PrismaConsentLedger(),
  new PrismaConsentPurposeRepository(),
  new CryptoShredService(),
  ids,
  clock,
  audit,
);

const profilesRepo = new PrismaUserProfileRepository();
const invitationsRepo = new PrismaInvitationRepository();
const membersRepo = new PrismaMemberQueryRepository();
const profilePii = new UserProfilePiiAdapter();
const accountPii = new AccountPiiAdapter();
const invitationPii = new InvitationPiiAdapter();

const profiles = new ProfileService(
  profilesRepo,
  membersRepo,
  consent,
  new CryptoShredService(),
  clock,
  audit,
);
const invitations = new InvitationsService(
  invitationsRepo,
  profilesRepo,
  new NoopNotifier(),
  policy,
  auth,
  ids,
  clock,
  audit,
);
const members = new MembersService(membersRepo, policy, auth);

describe.skipIf(!hasTestDb)('users & profiles (integration)', () => {
  const db = createTestClient();
  const seedAccount = async (tenantId: string, email: string, role = 'learner') => {
    const id = randomUUID();
    await db.account.create({
      data: { id, tenantId, email, passwordHash: 'x', status: 'active', emailVerified: true, role },
    });
    return id;
  };
  const learner = (accountId: string, tenantId: string): Principal => ({
    accountId,
    tenantId,
    role: 'learner',
  });
  const admin = (tenantId: string): Principal => ({
    accountId: randomUUID(),
    tenantId,
    role: 'org_admin',
  });

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('lazily creates a default profile and persists edits (FR-001/002/004)', async () => {
    const tenantId = randomUUID();
    const accountId = await seedAccount(tenantId, 'ada@x.io');
    const me = learner(accountId, tenantId);

    const first = await profiles.getMyProfile(me);
    expect(first.displayName).toBe('ada@x.io'); // default seeded from the account email

    await profiles.updateMyProfile(me, { displayName: 'Ada Lovelace' });
    await profiles.updateMyPreferences(me, {
      locale: 'hi',
      timezone: 'Asia/Kolkata',
      notifications: { email: false },
    });
    const after = await profiles.getMyProfile(me);
    expect(after.displayName).toBe('Ada Lovelace');
    expect(after.locale).toBe('hi');
    expect(after.notifications.email).toBe(false);
  });

  it('refuses a consent-gated PII field until consent is granted (FR-003)', async () => {
    const tenantId = randomUUID();
    const accountId = await seedAccount(tenantId, 'gated@x.io');
    const me = learner(accountId, tenantId);

    await expect(profiles.updateMyProfile(me, { phone: '+91 90000 00000' })).rejects.toBeInstanceOf(
      ConsentRequiredError,
    );

    await consent.record(tenantId, accountId, 'contact_details', true, {});
    const saved = await profiles.updateMyProfile(me, { phone: '+91 90000 00000' });
    expect(saved.phone).toBe('+91 90000 00000');
  });

  it('invite → accept creates a member account + profile; resend is deduped (FR-006/009/010)', async () => {
    const tenantId = randomUUID();
    const issued = await invitations.invite(admin(tenantId), 'new@x.io', 'instructor');
    expect(issued.acceptToken).toBeTruthy();
    expect(issued.status).toBe('pending');

    const resend = await invitations.invite(admin(tenantId), 'new@x.io', 'instructor');
    expect(resend.id).toBe(issued.id); // FR-009: no duplicate
    expect(resend.acceptToken).toBeUndefined();

    const { accountId } = await invitations.accept(
      issued.acceptToken!,
      'newpass1234',
      'New Person',
    );
    const account = await db.account.findFirst({ where: { id: accountId } });
    expect(account?.email).toBe('new@x.io');
    expect(account?.role).toBe('instructor');
    expect(account?.status).toBe('active');
    expect(account?.emailVerified).toBe(true);
    const profile = await db.userProfile.findFirst({ where: { accountId } });
    expect(profile?.displayName).toBe('New Person');

    // a second accept of the same token is refused
    await expect(invitations.accept(issued.acceptToken!, 'newpass1234')).rejects.toBeInstanceOf(
      InvitationNotPendingError,
    );
  });

  it('refuses acceptance of an expired or revoked invitation (FR-008)', async () => {
    const tenantId = randomUUID();
    const expired = await invitations.invite(admin(tenantId), 'late@x.io', 'learner');
    await db.invitation.update({
      where: { id: expired.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(invitations.accept(expired.acceptToken!, 'newpass1234')).rejects.toBeInstanceOf(
      InvitationExpiredError,
    );

    const adminP = admin(tenantId);
    const revoked = await invitations.invite(adminP, 'gone@x.io', 'learner');
    await invitations.revoke(adminP, revoked.id);
    await expect(invitations.accept(revoked.acceptToken!, 'newpass1234')).rejects.toBeInstanceOf(
      InvitationNotPendingError,
    );
  });

  it('lists/searches members scoped to the org; changes role and status (FR-011/012)', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const a1 = await seedAccount(tenantA, 'alice@x.io');
    await seedAccount(tenantA, 'bob@x.io');
    await seedAccount(tenantB, 'carol@x.io');

    const page = await members.list(admin(tenantA), { page: 1, limit: 50 });
    expect(page.total).toBe(2); // only tenant A
    expect(page.items.every((m) => m.email !== 'carol@x.io')).toBe(true);

    const search = await members.list(admin(tenantA), { page: 1, limit: 50, q: 'alice' });
    expect(search.items).toHaveLength(1);
    expect(search.items[0]?.email).toBe('alice@x.io');

    const adminP = admin(tenantA);
    await members.changeRole(adminP, a1, 'instructor');
    expect((await db.account.findFirst({ where: { id: a1 } }))?.role).toBe('instructor');

    await sessionsRepo.create({
      id: randomUUID(),
      tenantId: tenantA,
      accountId: a1,
      familyId: randomUUID(),
      currentJti: randomUUID(),
      device: null,
      ip: null,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await members.setStatus(adminP, a1, false);
    expect((await db.account.findFirst({ where: { id: a1 } }))?.status).toBe('suspended');
    expect(await sessionsRepo.listActive(tenantA, a1)).toHaveLength(0); // sessions revoked
  });

  it('an admin cannot invite, grant, or change a role above their own rank (no escalation)', async () => {
    const tenantId = randomUUID();
    const adminP = admin(tenantId); // org_admin
    await expect(invitations.invite(adminP, 'boss@x.io', 'super_admin')).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(invitations.invite(adminP, 'owner@x.io', 'org_owner')).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect((await invitations.invite(adminP, 'teacher@x.io', 'instructor')).status).toBe('pending');

    const ownerId = await seedAccount(tenantId, 'senior@x.io', 'org_owner');
    await expect(members.changeRole(adminP, ownerId, 'learner')).rejects.toBeInstanceOf(
      ForbiddenActionError, // cannot touch a member who outranks you
    );
  });

  it('an admin cannot deactivate a higher-ranked member or themselves', async () => {
    const tenantId = randomUUID();
    const adminP = admin(tenantId);
    const ownerId = await seedAccount(tenantId, 'owner2@x.io', 'org_owner');
    await expect(members.setStatus(adminP, ownerId, false)).rejects.toBeInstanceOf(
      ForbiddenActionError,
    );
    await expect(members.setStatus(adminP, adminP.accountId, false)).rejects.toBeInstanceOf(
      ForbiddenActionError, // no self-lockout
    );
  });

  it('re-inviting after the prior invitation expired issues a fresh one', async () => {
    const tenantId = randomUUID();
    const adminP = admin(tenantId);
    const first = await invitations.invite(adminP, 'reinvite@x.io', 'learner');
    await db.invitation.update({
      where: { id: first.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const second = await invitations.invite(adminP, 'reinvite@x.io', 'learner');
    expect(second.id).not.toBe(first.id);
    expect(second.acceptToken).toBeTruthy();
  });

  it('refuses profile reads/writes for an erased subject (FR-015)', async () => {
    const tenantId = randomUUID();
    const accountId = await seedAccount(tenantId, 'erased@x.io');
    const me = learner(accountId, tenantId);
    await profiles.getMyProfile(me); // materialize a profile
    await new CryptoShredService().destroyKey(tenantId, accountId, new Date()); // simulate erasure
    await expect(profiles.getMyProfile(me)).rejects.toBeInstanceOf(ProfileNotFoundError);
    await expect(profiles.updateMyProfile(me, { displayName: 'x' })).rejects.toBeInstanceOf(
      ProfileNotFoundError,
    );
  });

  it('profile PII is exportable and pseudonymized on erasure (FR-015)', async () => {
    const tenantId = randomUUID();
    const accountId = await seedAccount(tenantId, 'erase@x.io');
    const me = learner(accountId, tenantId);
    await consent.record(tenantId, accountId, 'contact_details', true, {});
    await profiles.updateMyProfile(me, { displayName: 'Erasable', phone: '+91 99999 00000' });

    const collected = await profilePii.collect(tenantId, accountId);
    expect((collected.data as { phone: string }).phone).toBe('+91 99999 00000');

    await profilePii.erase(tenantId, accountId, new Date());
    const after = await db.userProfile.findFirst({ where: { accountId } });
    expect(after?.displayName).toBe('Erased member');
    expect(after?.phone).toBeNull();
    expect(after?.deletedAt).not.toBeNull();
  });

  // Build the registry as ConsentModule + UsersModule do: the account (identity-anchor) eraser is
  // registered FIRST, the invitation eraser AFTER. `erasersList()` then defers the anchor to the end, so
  // the invitation eraser resolves the subject's still-original email before the account is pseudonymized.
  const eraseViaRegistry = async (tenantId: string, accountId: string) => {
    const registry = new SubjectDataRegistry();
    registry.registerEraser(accountPii); // user_profile (identity anchor) — registered first
    registry.registerEraser(invitationPii); // invitation — registered after
    const now = new Date();
    for (const eraser of registry.erasersList()) await eraser.erase(tenantId, accountId, now);
  };

  it('invitation cleartext email does not survive erasure (037 store `invitation`, FR-008/015)', async () => {
    const tenantId = randomUUID();
    const inviteeEmail = 'invitee@x.io';

    // invite → accept: the Invitation row + the minted account both hold the invitee's cleartext email.
    const issued = await invitations.invite(admin(tenantId), inviteeEmail, 'instructor');
    const { accountId } = await invitations.accept(issued.acceptToken!, 'newpass1234', 'Invitee');
    const before = await db.invitation.findFirst({ where: { id: issued.id } });
    expect(before?.email).toBe(inviteeEmail);

    // export includes the (still-cleartext) invitation for the subject.
    const collected = await invitationPii.collect(tenantId, accountId);
    expect(JSON.stringify(collected.data)).toContain(inviteeEmail);

    // Erasure fans out in registry order (anchor last). Even though the account eraser is registered
    // first, the invitation cleartext email must not survive.
    await eraseViaRegistry(tenantId, accountId);

    const erased = await db.invitation.findFirst({ where: { id: issued.id } });
    expect(erased?.email).not.toBe(inviteeEmail); // the cleartext invitee email no longer survives
    expect(erased?.email).not.toContain('invitee'); // redacted to the erased placeholder
  });

  it('a PENDING (never-accepted) invitation is scrubbed on erasure of its invitee (037, FR-015)', async () => {
    const tenantId = randomUUID();
    const inviteeEmail = 'pending@x.io';
    const issued = await invitations.invite(admin(tenantId), inviteeEmail, 'learner');

    // The invitee has an account but never accepted (matched by email, not an account FK).
    const accountId = await seedAccount(tenantId, inviteeEmail);
    await eraseViaRegistry(tenantId, accountId);

    const erased = await db.invitation.findFirst({ where: { id: issued.id } });
    expect(erased?.email).not.toBe(inviteeEmail);
    expect(erased?.email).not.toContain('pending');
  });
});

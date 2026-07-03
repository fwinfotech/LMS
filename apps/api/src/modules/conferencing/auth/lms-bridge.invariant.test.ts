import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { conferencingNativeFallbackEnabled, resolveLmsConferencingActor } from './lms-bridge';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * Safety invariants for the 075 LMS unified-login bridge on the conferencing (VideoMeet) surface. A user
 * who logged in through LMS reaches conferencing via the LMS token + a `conferencing` identity link, BUT:
 *  - NO-ESCALATION: the actor's org role is the DB MEMBERSHIP role, never the LMS token's role.
 *  - NO-LINK: without a conferencing link, no actor.
 *  - FAIL-CLOSED: a forged/wrong-secret token resolves nothing.
 *  - no membership ⇒ an authenticated actor with `membership: null` (authz is the downstream PermissionsGuard).
 */
const SECRET = 'test-lms-access-secret-0123456789';

describe.skipIf(!hasTestDb)('INVARIANT conferencing-lms-bridge (075)', () => {
  const db = createTestClient();

  beforeAll(() => vi.stubEnv('JWT_ACCESS_SECRET', SECRET));
  beforeEach(() => resetDatabase(db));
  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.$disconnect();
  });

  const signLms = (accountId: string, tenantId: string) =>
    jwt.sign({ tenantId, role: 'instructor' }, SECRET, { subject: accountId, expiresIn: '15m' });

  const seed = async (opts: { link: boolean; member: boolean; role?: 'OWNER' | 'PARTICIPANT' }) => {
    const tenantId = randomUUID();
    const email = `${randomUUID()}@x.io`;
    const lms = await db.account.create({ data: { tenantId, email, passwordHash: 'x' } });
    const vm = await db.vmAccount.create({ data: { email, displayName: email, passwordHash: 'x' } });
    if (opts.member) {
      const org = await db.organization.create({ data: { name: 'Org', createdByAccountId: vm.id } });
      await db.membership.create({ data: { organizationId: org.id, accountId: vm.id, role: opts.role ?? 'PARTICIPANT', status: 'ACTIVE' } });
    }
    if (opts.link) {
      await db.productAccountLink.create({ data: { tenantId, accountId: lms.id, provider: 'conferencing', providerAccountId: vm.id } });
    }
    return { tenantId, lmsAccountId: lms.id, vmId: vm.id };
  };

  it('NO-ESCALATION: the actor org role is the DB membership role (PARTICIPANT), never the LMS token role', async () => {
    const s = await seed({ link: true, member: true, role: 'PARTICIPANT' });
    const actor = await resolveLmsConferencingActor(signLms(s.lmsAccountId, s.tenantId), db, 'cid');
    expect(actor).not.toBeNull();
    expect(actor!.accountId).toBe(s.vmId);
    expect(actor!.membership?.role).toBe('PARTICIPANT'); // not 'instructor' from the LMS token
  });

  it('NO-LINK: an LMS token with no conferencing link resolves no actor', async () => {
    const s = await seed({ link: false, member: true });
    expect(await resolveLmsConferencingActor(signLms(s.lmsAccountId, s.tenantId), db, 'cid')).toBeNull();
  });

  it('FAIL-CLOSED: a token signed with a different secret resolves no actor', async () => {
    const s = await seed({ link: true, member: true });
    const forged = jwt.sign({ tenantId: s.tenantId, role: 'OWNER' }, 'wrong-secret', { subject: s.lmsAccountId, expiresIn: '15m' });
    expect(await resolveLmsConferencingActor(forged, db, 'cid')).toBeNull();
  });

  it('linked VmAccount with no active membership ⇒ an authenticated actor with membership null', async () => {
    const s = await seed({ link: true, member: false });
    const actor = await resolveLmsConferencingActor(signLms(s.lmsAccountId, s.tenantId), db, 'cid');
    expect(actor).not.toBeNull();
    expect(actor!.membership).toBeNull();
  });

  it('TENANT-ISOLATED: an LMS token whose tenant does not match the link resolves no actor', async () => {
    const s = await seed({ link: true, member: true, role: 'PARTICIPANT' });
    const otherTenant = randomUUID();
    const token = jwt.sign({ tenantId: otherTenant, role: 'instructor' }, SECRET, { subject: s.lmsAccountId, expiresIn: '15m' });
    expect(await resolveLmsConferencingActor(token, db, 'cid')).toBeNull();
  });

  it('CUTOVER (095) conferencingNativeFallbackEnabled(): OFF by default in production, ON in dev/test; explicit wins', () => {
    vi.stubEnv('AUTH_CONFERENCING_NATIVE_FALLBACK', '1');
    expect(conferencingNativeFallbackEnabled()).toBe(true); // explicit on (reversible escape hatch)
    vi.stubEnv('AUTH_CONFERENCING_NATIVE_FALLBACK', '0');
    expect(conferencingNativeFallbackEnabled()).toBe(false); // explicit off anywhere
    vi.stubEnv('AUTH_CONFERENCING_NATIVE_FALLBACK', ''); // unset → NODE_ENV-driven default
    vi.stubEnv('NODE_ENV', 'production');
    expect(conferencingNativeFallbackEnabled()).toBe(false); // CUTOVER: LMS-only by default in production
    vi.stubEnv('NODE_ENV', 'test');
    expect(conferencingNativeFallbackEnabled()).toBe(true); // dev/test keep native auth
    vi.stubEnv('AUTH_CONFERENCING_NATIVE_FALLBACK', '1');
  });
});

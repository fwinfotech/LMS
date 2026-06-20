import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../auth/application/policy.service';
import { ConsentService } from '../consent/application/consent.service';
import { CryptoShredService } from '../consent/infrastructure/crypto-shred.service';
import {
  PrismaConsentLedger,
  PrismaConsentPurposeRepository,
} from '../consent/infrastructure/prisma-consent.repository';
import { PrismaPolicyRepository } from '../tenants/infrastructure/prisma-tenancy.repository';
import { GuardianConsentResolver } from './application/guardian-consent.resolver';
import { GuardianConsentService } from './application/guardian-consent.service';
import { GuardianLinkService } from './application/guardian-link.service';
import { MinorPolicyReader } from './application/minor-policy.reader';
import { MinorStatusService } from './application/minor-status.service';
import { GuardianContactChallengeSender } from './infrastructure/guardian-contact-challenge.sender';
import { PrismaGuardianChallengeRepository } from './infrastructure/prisma-guardian-challenge.repository';
import { PrismaGuardianConsentReaderAdapter } from './infrastructure/prisma-guardian-consent-reader.adapter';
import { PrismaGuardianLinkRepository } from './infrastructure/prisma-guardian-link.repository';
import { PrismaMinorDirectoryAdapter } from './infrastructure/prisma-minor-directory.adapter';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };

const links = new PrismaGuardianLinkRepository();
const challenges = new PrismaGuardianChallengeRepository();
const sender = new GuardianContactChallengeSender();
const directory = new PrismaMinorDirectoryAdapter();
const reader = new PrismaGuardianConsentReaderAdapter();
const policies = new PrismaPolicyRepository();
const policy = new MinorPolicyReader(policies);

const ledger = new PrismaConsentLedger();
const purposes = new PrismaConsentPurposeRepository();
const shred = new CryptoShredService();
const consent = new ConsentService(ledger, purposes, shred, ids, clock, audit);

const minorStatus = new MinorStatusService(directory, policy, clock);
const linkService = new GuardianLinkService(
  links,
  challenges,
  sender,
  directory,
  minorStatus,
  policy,
  consent,
  ids,
  clock,
  audit,
);
const consentService = new GuardianConsentService(links, challenges, consent, policy, clock, audit);
const resolver = new GuardianConsentResolver(directory, links, reader, policy, clock);

const GATED_PURPOSE = 'third_party_sharing'; // gated, NOT a banned category
const BANNED_PURPOSE = 'analytics'; // a banned category for minors

describe.skipIf(!hasTestDb)(
  '036 minor & guardian consent — safety invariants (Art. VI/IV/V)',
  () => {
    const db = createTestClient();

    const seedTenant = async (): Promise<string> => {
      const tenantId = randomUUID();
      await db.tenant.create({
        data: { id: tenantId, slug: `t-${tenantId.slice(0, 8)}`, name: 'Org' },
      });
      return tenantId;
    };

    const seedAccount = async (
      tenantId: string,
      email = `${randomUUID()}@x.io`,
    ): Promise<string> => {
      const id = randomUUID();
      await db.account.create({
        data: { id, tenantId, email, passwordHash: 'x', status: 'active', emailVerified: true },
      });
      return id;
    };

    /** Give an account a profile with the supplied DOB (null = no recorded DOB). */
    const setDob = async (tenantId: string, accountId: string, dob: Date | null): Promise<void> => {
      await db.userProfile.create({
        data: { tenantId, accountId, displayName: 'Member', dateOfBirth: dob },
      });
    };

    const yearsAgo = (years: number): Date => {
      const d = new Date();
      d.setUTCFullYear(d.getUTCFullYear() - years);
      return d;
    };

    /** Establish an active guardian link via the real challenge flow, returning the link id. */
    const activeLink = async (
      tenantId: string,
      guardianId: string,
      minorId: string,
    ): Promise<string> => {
      const principal: Principal = { tenantId, accountId: guardianId, role: 'learner' };
      const req = await linkService.requestLink(principal, minorId, 'guardian');
      const linkToken = sender.lastTokenFor(guardianId, minorId, null);
      expect(linkToken).toBeDefined();
      await linkService.confirmLink(principal, req.linkId, linkToken!);
      return req.linkId;
    };

    /** Record a guardian grant for a purpose via the real per-purpose challenge flow. */
    const guardianGrant = async (
      tenantId: string,
      guardianId: string,
      minorId: string,
      purpose: string,
    ): Promise<void> => {
      const principal: Principal = { tenantId, accountId: guardianId, role: 'learner' };
      await linkService.issueChallenge(tenantId, guardianId, minorId, purpose);
      const token = sender.lastTokenFor(guardianId, minorId, purpose);
      expect(token).toBeDefined();
      await consentService.record(principal, minorId, purpose, true, token!);
    };

    beforeEach(async () => {
      await resetDatabase(db);
    });
    afterAll(async () => {
      await db.$disconnect();
    });

    describe('MINOR-PROTECTED-FLOW-DENIED-WITHOUT-GUARDIAN-CONSENT', () => {
      it('denies a minor with no guardian consent, and allows once a valid guardian grant exists', async () => {
        const tenantId = await seedTenant();
        const minorId = await seedAccount(tenantId);
        const guardianId = await seedAccount(tenantId);
        await setDob(tenantId, minorId, yearsAgo(12));

        // No guardian consent yet → refused (FR-005).
        expect(await resolver.resolve(tenantId, minorId, GATED_PURPOSE)).toBe(
          'guardian_consent_missing',
        );

        await activeLink(tenantId, guardianId, minorId);
        await guardianGrant(tenantId, guardianId, minorId, GATED_PURPOSE);

        // Valid guardian consent → allowed.
        expect(await resolver.resolve(tenantId, minorId, GATED_PURPOSE)).toBe('allowed');
      });

      it('FAILS CLOSED for a subject with NO recorded DOB — protected flow is refused, not treated as adult', async () => {
        const tenantId = await seedTenant();
        const minorId = await seedAccount(tenantId);
        await setDob(tenantId, minorId, null); // profile exists but DOB unknown

        // CRITICAL: unknown age must NOT fall through to the adult self-consent path.
        expect(await resolver.resolve(tenantId, minorId, GATED_PURPOSE)).toBe(
          'guardian_consent_missing',
        );

        // Even a self-grant must not unlock the gate while age is unknown.
        await consent.record(tenantId, minorId, GATED_PURPOSE, true, {});
        expect(await resolver.resolve(tenantId, minorId, GATED_PURPOSE)).toBe(
          'guardian_consent_missing',
        );
      });

      it('FAILS CLOSED for a subject with no profile row at all (DOB unknown)', async () => {
        const tenantId = await seedTenant();
        const minorId = await seedAccount(tenantId);
        expect(await resolver.resolve(tenantId, minorId, GATED_PURPOSE)).toBe(
          'guardian_consent_missing',
        );
      });
    });

    describe('AGE-UP-LAPSES-GUARDIAN-CONSENT', () => {
      it('a guardian grant is NOT honored as the now-adult subject self-consent after age-up (FR-013)', async () => {
        const tenantId = await seedTenant();
        const minorId = await seedAccount(tenantId);
        const guardianId = await seedAccount(tenantId);

        // While a minor: link + guardian grant → allowed.
        await setDob(tenantId, minorId, yearsAgo(12));
        await activeLink(tenantId, guardianId, minorId);
        await guardianGrant(tenantId, guardianId, minorId, GATED_PURPOSE);
        expect(await resolver.resolve(tenantId, minorId, GATED_PURPOSE)).toBe('allowed');

        // The subject crosses the age threshold (DOB now places them at 20).
        await db.userProfile.updateMany({
          where: { tenantId, accountId: minorId },
          data: { dateOfBirth: yearsAgo(20) },
        });

        // Resolver now sees an adult and defers to the self path — the guardian grant must NOT count as
        // the adult's own self-consent: the gated flow is REFUSED until an affirmative self re-grant.
        expect(await resolver.resolve(tenantId, minorId, GATED_PURPOSE)).toBe('not_a_minor');
        expect(await consent.isGranted(tenantId, minorId, GATED_PURPOSE)).toBe(false);

        // The now-adult affirmatively re-grants for themselves → allowed.
        await consent.record(tenantId, minorId, GATED_PURPOSE, true, {});
        expect(await consent.isGranted(tenantId, minorId, GATED_PURPOSE)).toBe(true);
      });

      it('an ordinary adult self-grant (no guardian) is still honored (no regression to 009)', async () => {
        const tenantId = await seedTenant();
        const adultId = await seedAccount(tenantId);
        await consent.record(tenantId, adultId, 'marketing', true, { ip: '1.1.1.1' });
        expect(await consent.isGranted(tenantId, adultId, 'marketing')).toBe(true);
      });
    });

    describe('NO-RAW-PII-IN-LEDGER', () => {
      it('the guardian identity is one-way HASHED in consent_record evidence (never cleartext)', async () => {
        const tenantId = await seedTenant();
        const minorId = await seedAccount(tenantId);
        const guardianId = await seedAccount(tenantId);
        await setDob(tenantId, minorId, yearsAgo(12));
        await activeLink(tenantId, guardianId, minorId);
        await guardianGrant(tenantId, guardianId, minorId, GATED_PURPOSE);

        const row = await db.consentRecord.findFirst({
          where: { tenantId, subjectId: minorId, purpose: GATED_PURPOSE },
          orderBy: { createdAt: 'desc' },
        });
        const evidence = (row?.evidence ?? {}) as Record<string, unknown>;
        // Provenance kept (a one-way-hashed guardian ref), cleartext guardian id NOT present anywhere.
        expect(evidence.actedBy).toBe('guardian');
        expect(typeof evidence.guardianRef).toBe('string');
        expect(evidence.guardianRef).not.toBe(guardianId);
        expect(JSON.stringify(evidence)).not.toContain(guardianId);
      });
    });

    describe('MINOR-BANNED-CATEGORY-NEVER-ALLOWED', () => {
      it('a banned-category purpose is refused for a minor even with an active link (and recording is blocked)', async () => {
        const tenantId = await seedTenant();
        const minorId = await seedAccount(tenantId);
        const guardianId = await seedAccount(tenantId);
        await setDob(tenantId, minorId, yearsAgo(12));
        await activeLink(tenantId, guardianId, minorId);

        // The resolver short-circuits to 'banned' before consent is consulted (FR-006).
        expect(await resolver.resolve(tenantId, minorId, BANNED_PURPOSE)).toBe('banned');

        // The guardian cannot even RECORD consent for a banned category.
        const principal: Principal = { tenantId, accountId: guardianId, role: 'learner' };
        await linkService.issueChallenge(tenantId, guardianId, minorId, BANNED_PURPOSE);
        const token = sender.lastTokenFor(guardianId, minorId, BANNED_PURPOSE);
        await expect(
          consentService.record(principal, minorId, BANNED_PURPOSE, true, token!),
        ).rejects.toThrow();
        expect(await resolver.resolve(tenantId, minorId, BANNED_PURPOSE)).toBe('banned');
      });
    });

    describe('TENANT-ASSURANCE-FLOOR-ENFORCED', () => {
      it('a tenant requiring identity_check does NOT honor a verified_contact-only grant (FR-009)', async () => {
        const tenantId = await seedTenant();
        const minorId = await seedAccount(tenantId);
        const guardianId = await seedAccount(tenantId);
        await setDob(tenantId, minorId, yearsAgo(12));

        // Link + grant established while the tenant is at the default verified_contact floor.
        await activeLink(tenantId, guardianId, minorId);
        await guardianGrant(tenantId, guardianId, minorId, GATED_PURPOSE);
        expect(await resolver.resolve(tenantId, minorId, GATED_PURPOSE)).toBe('allowed');

        // The tenant now raises the floor to identity_check. The existing verified_contact-only grant
        // no longer meets the floor → the protected flow is refused.
        await policies.set(tenantId, 'guardianAssuranceLevel', 'identity_check');
        expect(await resolver.resolve(tenantId, minorId, GATED_PURPOSE)).toBe(
          'guardian_consent_missing',
        );
      });
    });
  },
);

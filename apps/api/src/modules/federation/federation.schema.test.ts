import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { POLICY_CATALOG, validatePolicy } from '../tenants/application/policy-catalog';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

describe('040 schema + policy-catalog (T012)', () => {
  describe('new POLICY_CATALOG keys', () => {
    it('registers the six 040 keys with their defaults', () => {
      expect(POLICY_CATALOG.ssoRequired?.default).toBe('false');
      expect(POLICY_CATALOG.mfaRequired?.default).toBe('false');
      expect(POLICY_CATALOG.permittedSocial?.default).toBe('');
      expect(POLICY_CATALOG.jitEmailDomains?.default).toBe('');
      expect(POLICY_CATALOG.ssoGracePeriodDays?.default).toBe('0');
      expect(POLICY_CATALOG.mfaEnrollmentGraceDays?.default).toBe('7');
    });

    it('rejects out-of-bounds values', () => {
      expect(() => validatePolicy('ssoRequired', 'maybe')).toThrow();
      expect(() => validatePolicy('mfaRequired', 'yes')).toThrow();
      expect(() => validatePolicy('ssoGracePeriodDays', '-1')).toThrow();
      expect(() => validatePolicy('mfaEnrollmentGraceDays', 'abc')).toThrow();
    });

    it('accepts valid values', () => {
      expect(() => validatePolicy('ssoRequired', 'true')).not.toThrow();
      expect(() => validatePolicy('permittedSocial', 'google,microsoft')).not.toThrow();
      expect(() => validatePolicy('jitEmailDomains', 'school.edu')).not.toThrow();
      expect(() => validatePolicy('mfaEnrollmentGraceDays', '14')).not.toThrow();
    });
  });

  describe.skipIf(!hasTestDb)('schema uniqueness constraints', () => {
    const db = createTestClient();
    beforeEach(async () => {
      await resetDatabase(db);
    });
    afterAll(async () => {
      await db.$disconnect();
    });

    it('(tenantId, providerId, externalSubject) is unique on federated_identity_link', async () => {
      const tenantId = randomUUID();
      const providerId = randomUUID();
      const base = { tenantId, providerId, externalSubject: 'sub-1' };
      await db.federatedIdentityLink.create({
        data: { id: randomUUID(), accountId: randomUUID(), ...base },
      });
      await expect(
        db.federatedIdentityLink.create({
          data: { id: randomUUID(), accountId: randomUUID(), ...base },
        }),
      ).rejects.toThrow();
    });

    it('(tenantId, accountId) is unique on mfa_enrollment', async () => {
      const tenantId = randomUUID();
      const accountId = randomUUID();
      await db.mfaEnrollment.create({
        data: { id: randomUUID(), tenantId, accountId, secretCiphertext: new Uint8Array([1, 2]) },
      });
      await expect(
        db.mfaEnrollment.create({
          data: { id: randomUUID(), tenantId, accountId, secretCiphertext: new Uint8Array([3, 4]) },
        }),
      ).rejects.toThrow();
    });

    it('state is unique on federation_flow', async () => {
      const state = randomUUID();
      const base = {
        tenantId: randomUUID(),
        providerId: randomUUID(),
        state,
        expiresAt: new Date(),
      };
      await db.federationFlow.create({ data: { id: randomUUID(), ...base } });
      await expect(
        db.federationFlow.create({ data: { id: randomUUID(), ...base, tenantId: randomUUID() } }),
      ).rejects.toThrow();
    });
  });
});

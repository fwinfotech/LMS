import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CrossProductLinkEraser } from './cross-product-link-eraser';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * INV(101) — review H3. After an LMS subject is erased, the SAME person's linked conferencing (VmAccount)
 * and workspace (NfAccount) accounts must retain no recoverable identity PII AND no live recovery vector
 * (sessions, MFA recovery codes, pending tokens, federated SSO identities). The eraser resolves
 * product_account_link tenant-scoped and scrubs each linked account + its credential surface.
 */
describe.skipIf(!hasTestDb)(
  'INV(101): cross-product erasure scrubs linked account PII + recovery (H3)',
  () => {
    const db = createTestClient();
    const eraser = new CrossProductLinkEraser();
    const created: { vm: string[]; nf: string[] } = { vm: [], nf: [] };

    beforeEach(async () => {
      await resetDatabase(db);
      created.vm = [];
      created.nf = [];
    });
    afterEach(async () => {
      // vm_*/novaflow tables are outside resetDatabase's LMS list — clean up FK-safe (children first).
      for (const id of created.vm) {
        await db.vmSession.deleteMany({ where: { accountId: id } });
        await db.mfaRecoveryCode.deleteMany({ where: { accountId: id } });
        await db.verificationToken.deleteMany({ where: { accountId: id } });
      }
      for (const id of created.nf) {
        await db.nfSession.deleteMany({ where: { accountId: id } });
        await db.nfFederatedIdentity.deleteMany({ where: { accountId: id } });
      }
      if (created.vm.length) await db.vmAccount.deleteMany({ where: { id: { in: created.vm } } });
      if (created.nf.length) await db.nfAccount.deleteMany({ where: { id: { in: created.nf } } });
      await db.$disconnect();
    });

    const future = () => new Date(Date.now() + 86_400_000);

    async function seedSubjectWithLinks() {
      const tenantId = randomUUID();
      const account = await db.account.create({
        data: { tenantId, email: `acc-${randomUUID()}@test`, passwordHash: 'x' },
      });
      const vm = await db.vmAccount.create({
        data: {
          email: `vm-${randomUUID()}@test`,
          displayName: 'VM User',
          passwordHash: 'argon2id$real',
          mfaSecretEnc: 'aes-secret',
          mfaState: 'ENABLED',
        },
      });
      const nf = await db.nfAccount.create({
        data: {
          email: `nf-${randomUUID()}@test`,
          displayName: 'NF User',
          credentialDigest: 'digest',
        },
      });
      created.vm.push(vm.id);
      created.nf.push(nf.id);
      // Recovery surface on each linked account.
      await db.vmSession.create({
        data: { accountId: vm.id, refreshTokenHash: randomUUID(), absoluteExpiresAt: future() },
      });
      await db.mfaRecoveryCode.create({ data: { accountId: vm.id, codeHash: randomUUID() } });
      await db.nfSession.create({
        data: { accountId: nf.id, tokenDigest: randomUUID(), expires: future() },
      });
      await db.nfFederatedIdentity.create({
        data: {
          workspaceId: randomUUID(),
          accountId: nf.id,
          connectionId: randomUUID(),
          issuer: 'okta',
          subject: `sub-${randomUUID()}`,
        },
      });
      await db.productAccountLink.create({
        data: {
          tenantId,
          accountId: account.id,
          provider: 'conferencing',
          providerAccountId: vm.id,
        },
      });
      await db.productAccountLink.create({
        data: { tenantId, accountId: account.id, provider: 'workspace', providerAccountId: nf.id },
      });
      return { tenantId, accountId: account.id, vmId: vm.id, nfId: nf.id };
    }

    it('pseudonymizes the linked accounts and destroys their recovery vectors', async () => {
      const { tenantId, accountId, vmId, nfId } = await seedSubjectWithLinks();

      await eraser.erase(tenantId, accountId, new Date());

      const vm = await db.vmAccount.findUniqueOrThrow({ where: { id: vmId } });
      expect(vm.email).toMatch(/^erased\+/);
      expect(vm.passwordHash).toBe('');
      expect(vm.mfaSecretEnc).toBeNull();
      expect(vm.mfaState).toBe('DISABLED');
      expect(vm.erasedAt).not.toBeNull();
      // recovery surface gone
      const vmSessions = await db.vmSession.findMany({ where: { accountId: vmId } });
      expect(vmSessions.every((s) => s.revokedAt !== null)).toBe(true);
      expect(await db.mfaRecoveryCode.count({ where: { accountId: vmId } })).toBe(0);
      expect(await db.verificationToken.count({ where: { accountId: vmId } })).toBe(0);

      const nf = await db.nfAccount.findUniqueOrThrow({ where: { id: nfId } });
      expect(nf.email).toMatch(/^erased\+/);
      expect(nf.credentialDigest).toBeNull();
      expect(nf.deleted).not.toBeNull();
      const nfSessions = await db.nfSession.findMany({ where: { accountId: nfId } });
      expect(nfSessions.every((s) => s.revoked)).toBe(true);
      expect(await db.nfFederatedIdentity.count({ where: { accountId: nfId } })).toBe(0);
    });

    it('is idempotent — a replay leaves the same scrubbed rows', async () => {
      const { tenantId, accountId, vmId } = await seedSubjectWithLinks();
      await eraser.erase(tenantId, accountId, new Date());
      const first = await db.vmAccount.findUniqueOrThrow({ where: { id: vmId } });
      await eraser.erase(tenantId, accountId, new Date());
      const second = await db.vmAccount.findUniqueOrThrow({ where: { id: vmId } });
      expect(second.email).toBe(first.email);
      expect(second.passwordHash).toBe('');
    });

    it('never touches a product account that is not linked to the erased subject (tenant safety)', async () => {
      const { tenantId, accountId } = await seedSubjectWithLinks();
      const other = await db.vmAccount.create({
        data: {
          email: `other-${randomUUID()}@test`,
          displayName: 'Other',
          passwordHash: 'keep-me',
          mfaSecretEnc: 'keep-secret',
        },
      });
      created.vm.push(other.id);

      await eraser.erase(tenantId, accountId, new Date());

      const untouched = await db.vmAccount.findUniqueOrThrow({ where: { id: other.id } });
      expect(untouched.passwordHash).toBe('keep-me');
      expect(untouched.mfaSecretEnc).toBe('keep-secret');
      expect(untouched.erasedAt).toBeNull();
    });
  },
);

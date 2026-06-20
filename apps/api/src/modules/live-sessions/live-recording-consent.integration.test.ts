import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { ConsentService } from '../consent/application/consent.service';
import { CryptoShredService } from '../consent/infrastructure/crypto-shred.service';
import {
  PrismaConsentLedger,
  PrismaConsentPurposeRepository,
} from '../consent/infrastructure/prisma-consent.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };
const consent = new ConsentService(
  new PrismaConsentLedger(),
  new PrismaConsentPurposeRepository(),
  new CryptoShredService(),
  ids,
  clock,
  audit,
);

describe.skipIf(!hasTestDb)(
  '043 live_recording consent purpose (009 catalogue, fail-closed default)',
  () => {
    const db = createTestClient();
    beforeEach(async () => {
      await resetDatabase(db);
    });
    afterAll(async () => {
      await db.$disconnect();
    });

    it('isGranted is false when no consent exists (fail-closed) and true once granted', async () => {
      const tenantId = randomUUID();
      const subjectId = randomUUID();
      // false-on-absent: the protective default — a recording is never accessible without consent.
      expect(await consent.isGranted(tenantId, subjectId, 'live_recording')).toBe(false);

      await consent.record(tenantId, subjectId, 'live_recording', true, { source: 'test' });
      expect(await consent.isGranted(tenantId, subjectId, 'live_recording')).toBe(true);

      // withdrawing flips it back to denied (fail-closed again).
      await consent.record(tenantId, subjectId, 'live_recording', false, { source: 'test' });
      expect(await consent.isGranted(tenantId, subjectId, 'live_recording')).toBe(false);
    });

    it('the live_recording purpose is in the catalogue', async () => {
      const tenantId = randomUUID();
      const purposes = await consent.listPurposes(tenantId);
      expect(purposes.some((p) => p.key === 'live_recording')).toBe(true);
    });
  },
);

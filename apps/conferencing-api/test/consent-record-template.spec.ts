/**
 * T026 (feature 009 US2) — the consent_record append-only TEMPLATE authored by 009 for
 * feature 012's table (SC-003, FR-008; US2-AS4). RECONCILED for 012: feature 012 has now
 * CREATED the real `consent_record` table (the additive migration), so 009's
 * `to_regclass`-guarded BEFORE-UPDATE/DELETE block has BOUND automatically. This test no
 * longer CREATEs/DROPs a *simulated* table (that would clobber the now-real table mid-suite
 * and break other suites) — it asserts against the REAL table that the trigger is bound and
 * the guarded block is idempotent (a re-run is a safe no-op). The full tamper-attempt with a
 * seeded real row lives in 012's consent-immutability.spec.ts. (012 OWNS the consent
 * table/content; 009 owns the enforcement mechanism.)
 */
import type { PrismaClient } from '@repo/conferencing-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PRISMA } from '../src/database/database.module.js';
import { createHarness, type Harness } from './helpers.js';

const GUARDED_BLOCK = `
DO $$
BEGIN
  IF to_regclass('public.consent_record') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS consent_record_no_update ON consent_record';
    EXECUTE 'CREATE TRIGGER consent_record_no_update BEFORE UPDATE ON consent_record FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS consent_record_no_delete ON consent_record';
    EXECUTE 'CREATE TRIGGER consent_record_no_delete BEFORE DELETE ON consent_record FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END;
$$;
`;

describe('consent_record append-only template (T026, reconciled for 012)', () => {
  let h: Harness;
  let prisma: PrismaClient;

  beforeAll(async () => {
    h = await createHarness();
    prisma = h.app.get<PrismaClient>(PRISMA);
  });

  afterAll(async () => {
    await h.close();
  });

  it('the REAL consent_record table exists (created by feature 012)', async () => {
    const rows = await prisma.$queryRawUnsafe<{ reg: string | null }[]>(
      `SELECT to_regclass('public.consent_record')::text AS reg`,
    );
    expect(rows[0]?.reg).toBe('consent_record');
  });

  it('the 009 append-only triggers are bound to the real table', async () => {
    const rows = await prisma.$queryRawUnsafe<{ tgname: string }[]>(
      `SELECT tgname FROM pg_trigger WHERE tgrelid = 'consent_record'::regclass AND NOT tgisinternal ORDER BY tgname`,
    );
    const names = rows.map((r) => r.tgname);
    expect(names).toContain('consent_record_no_update');
    expect(names).toContain('consent_record_no_delete');
  });

  it('re-applying the guarded block is an idempotent no-op (CI/prod reproducibility)', async () => {
    // The block DROP IF EXISTS + re-CREATEs the triggers — safe to run repeatedly. It must
    // NOT drop the table (it never does) and must leave the triggers intact.
    await expect(prisma.$executeRawUnsafe(GUARDED_BLOCK)).resolves.toBeDefined();
    const rows = await prisma.$queryRawUnsafe<{ tgname: string }[]>(
      `SELECT tgname FROM pg_trigger WHERE tgrelid = 'consent_record'::regclass AND NOT tgisinternal`,
    );
    expect(rows.length).toBeGreaterThanOrEqual(2);
  });
});

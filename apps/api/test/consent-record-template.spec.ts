/**
 * T026 (feature 009 US2) — the consent_record append-only TEMPLATE authored here
 * for feature 012's table (SC-003, FR-008; US2-AS4). When the table exists the
 * `to_regclass`-guarded block binds the SAME audit_append_only() function so an
 * UPDATE/DELETE is refused; when absent the block is a no-op. (012 OWNS the
 * consent table/content; 009 owns the enforcement mechanism.)
 */
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@repo/database';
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

describe('consent_record append-only template (T026)', () => {
  let h: Harness;
  let prisma: PrismaClient;

  beforeAll(async () => {
    h = await createHarness();
    prisma = h.app.get<PrismaClient>(PRISMA);
  });

  afterAll(async () => {
    await h.close();
  });

  it('the guarded block is a NO-OP when consent_record does not exist', async () => {
    // ensure absent, then run the block — it must not error
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS consent_record');
    await expect(prisma.$executeRawUnsafe(GUARDED_BLOCK)).resolves.toBeDefined();
  });

  it('binds the same append-only template once 012 creates the table; UPDATE/DELETE refused', async () => {
    // simulate 012's table (012 owns its real shape; this is the enforcement test)
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS consent_record (
        id text PRIMARY KEY,
        outcome text NOT NULL
      )`);
    await prisma.$executeRawUnsafe(GUARDED_BLOCK);

    const id = randomUUID();
    await prisma.$executeRawUnsafe(
      `INSERT INTO consent_record (id, outcome) VALUES ($1, $2)`,
      id,
      'ALLOWED',
    );

    await expect(
      prisma.$executeRawUnsafe(`UPDATE consent_record SET outcome = 'BLOCKED' WHERE id = $1`, id),
    ).rejects.toThrow(/append-only/i);
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM consent_record WHERE id = $1`, id),
    ).rejects.toThrow(/append-only/i);

    // the row is unchanged + present
    const rows = await prisma.$queryRawUnsafe<{ outcome: string }[]>(
      `SELECT outcome FROM consent_record WHERE id = $1`,
      id,
    );
    expect(rows[0]?.outcome).toBe('ALLOWED');

    // cleanup so the simulated table does not leak to other suites
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS consent_record');
  });
});

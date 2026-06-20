import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PrismaInvoiceNumberAllocator } from './prisma-invoice-number-allocator';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

describe.skipIf(!hasTestDb)('PrismaInvoiceNumberAllocator (038, FR-009, INV-3/4/5)', () => {
  const db = createTestClient();
  const allocator = new PrismaInvoiceNumberAllocator();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const allocate = (tenantId: string, docType: 'tax_invoice' | 'credit_note', fy: string) =>
    db.$transaction((tx) => allocator.allocate(tx, tenantId, docType, fy));

  it('INV-4 SC-004: concurrent finalizations get contiguous, distinct, gap-free numbers', async () => {
    const tenantId = randomUUID();
    const fy = '2026-27';
    const N = 25;
    const results = await Promise.all(
      Array.from({ length: N }, () => allocate(tenantId, 'tax_invoice', fy)),
    );
    const seqs = results.map((r) => r.seqValue).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: N }, (_, i) => i + 1)); // 1..N, no gaps, no dups
    expect(new Set(seqs).size).toBe(N);
  });

  it('INV-5 FY-RESET: a new financial year starts a fresh series at 1', async () => {
    const tenantId = randomUUID();
    const a = await allocate(tenantId, 'tax_invoice', '2025-26');
    const b = await allocate(tenantId, 'tax_invoice', '2026-27');
    expect(a.seqValue).toBe(1);
    expect(b.seqValue).toBe(1); // independent counter for the new FY
  });

  it('separate doc types and tenants have independent counters', async () => {
    const t1 = randomUUID();
    const t2 = randomUUID();
    const fy = '2026-27';
    expect((await allocate(t1, 'tax_invoice', fy)).seqValue).toBe(1);
    expect((await allocate(t1, 'credit_note', fy)).seqValue).toBe(1);
    expect((await allocate(t2, 'tax_invoice', fy)).seqValue).toBe(1);
    expect((await allocate(t1, 'tax_invoice', fy)).seqValue).toBe(2);
  });

  it('INV-3: a rolled-back transaction consumes no number', async () => {
    const tenantId = randomUUID();
    const fy = '2026-27';
    await allocate(tenantId, 'tax_invoice', fy); // seq 1 committed
    // allocate then throw to roll back
    await expect(
      db.$transaction(async (tx) => {
        await allocator.allocate(tx, tenantId, 'tax_invoice', fy); // would be seq 2
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    // the next committed allocation is seq 2 — the rolled-back one consumed nothing
    expect((await allocate(tenantId, 'tax_invoice', fy)).seqValue).toBe(2);
  });
});

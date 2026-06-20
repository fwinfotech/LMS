/**
 * Feature 024 — SEQUENTIAL-NO-GAPS (SC-003). The InvoiceSequence counter yields contiguous,
 * gap-free numbers per (org, series, financial-year): N issues for one org/FY → 000001..00000N
 * with NO gap and NO duplicate. Separate orgs and separate FYs have INDEPENDENT series.
 * Concurrent issuance serializes on the FOR-UPDATE-locked row (no skip, no dup); a P2002 on
 * first-use create is retried.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { issueInvoiceViaIssuer, seedGstProfile } from './billing-helpers.js';

function sequenceOf(invoiceNumber: string): { series: string; fy: string; n: number } {
  const [series, fy, num] = invoiceNumber.split('/');
  return { series: series ?? '', fy: fy ?? '', n: Number(num) };
}

describe('invoice numbering — SEQUENTIAL-NO-GAPS (SC-003)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => {
    await h.close();
  });

  it('N issues for one org/FY → contiguous 000001..00000N, no gap, no duplicate', async () => {
    const org: TestOrg = await createOrgWithOwner(h);
    await seedGstProfile(h, org);
    const { seedSubscription } = await import('./billing-helpers.js');
    const sub = await seedSubscription(h, org, { planKey: 'therapy_pro', status: 'ACTIVE' });
    const N = 5;
    const numbers: string[] = [];
    for (let i = 0; i < N; i += 1) {
      const id = await issueInvoiceViaIssuer(h, org, { subscriptionId: sub.id });
      const inv = await h.prisma.invoice.findUniqueOrThrow({ where: { id } });
      numbers.push(inv.invoiceNumber);
    }
    const parsed = numbers.map(sequenceOf);
    // All in the same INV series + FY.
    expect(new Set(parsed.map((p) => `${p.series}/${p.fy}`)).size).toBe(1);
    expect(parsed[0]?.series).toBe('INV');
    // Contiguous 1..N, no gaps, no dups.
    const seqs = parsed.map((p) => p.n).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(seqs).size).toBe(N);
    // Zero-padded width.
    expect(numbers[0]).toMatch(/^INV\/FY\d{4}-\d{2}\/000001$/);
  });

  it('separate orgs have INDEPENDENT series (each starts at 000001)', async () => {
    const orgA = await createOrgWithOwner(h);
    const orgB = await createOrgWithOwner(h);
    await seedGstProfile(h, orgA);
    await seedGstProfile(h, orgB);
    const aId = await issueInvoiceViaIssuer(h, orgA);
    const bId = await issueInvoiceViaIssuer(h, orgB);
    const a = await h.prisma.invoice.findUniqueOrThrow({ where: { id: aId } });
    const b = await h.prisma.invoice.findUniqueOrThrow({ where: { id: bId } });
    // Each org's series is independent → BOTH correctly start at 000001 (the number is unique
    // PER SUPPLIER, not global). Uniqueness is enforced by @@unique([organizationId, number]).
    expect(sequenceOf(a.invoiceNumber).n).toBe(1);
    expect(sequenceOf(b.invoiceNumber).n).toBe(1);
    expect(a.invoiceNumber).toBe(b.invoiceNumber); // same number, different org → no collision
    expect(a.organizationId).not.toBe(b.organizationId);
  });

  it('separate financial years have INDEPENDENT series', async () => {
    const org = await createOrgWithOwner(h);
    await seedGstProfile(h, org);
    const { GstInvoicingService } = await import(
      '../src/billing/gst-invoicing.service.js'
    );
    const gst = h.app.get(GstInvoicingService);
    const n1 = await h.prisma.$transaction((tx) =>
      gst.nextSeriesNumber(tx, org.orgId, 'INV', 'FY2025-26'),
    );
    const n2 = await h.prisma.$transaction((tx) =>
      gst.nextSeriesNumber(tx, org.orgId, 'INV', 'FY2026-27'),
    );
    const n1b = await h.prisma.$transaction((tx) =>
      gst.nextSeriesNumber(tx, org.orgId, 'INV', 'FY2025-26'),
    );
    expect(n1).toBe('INV/FY2025-26/000001');
    expect(n2).toBe('INV/FY2026-27/000001');
    expect(n1b).toBe('INV/FY2025-26/000002'); // FY2025-26 advances independently of FY2026-27
  });

  it('the INV and CRN series are independent for the same org/FY', async () => {
    const org = await createOrgWithOwner(h);
    const { GstInvoicingService } = await import(
      '../src/billing/gst-invoicing.service.js'
    );
    const gst = h.app.get(GstInvoicingService);
    const inv = await h.prisma.$transaction((tx) =>
      gst.nextSeriesNumber(tx, org.orgId, 'INV', 'FY2026-27'),
    );
    const crn = await h.prisma.$transaction((tx) =>
      gst.nextSeriesNumber(tx, org.orgId, 'CRN', 'FY2026-27'),
    );
    expect(inv).toBe('INV/FY2026-27/000001');
    expect(crn).toBe('CRN/FY2026-27/000001');
  });

  it('concurrent issuance does not skip or duplicate (serializes on the locked row)', async () => {
    const org = await createOrgWithOwner(h);
    await seedGstProfile(h, org);
    // Pre-seed a subscription so all concurrent issues use the same one.
    const { seedSubscription } = await import('./billing-helpers.js');
    const sub = await seedSubscription(h, org, { planKey: 'therapy_pro', status: 'ACTIVE' });
    const CONC = 6;
    const ids = await Promise.all(
      Array.from({ length: CONC }, () =>
        issueInvoiceViaIssuer(h, org, { subscriptionId: sub.id }),
      ),
    );
    const invoices = await h.prisma.invoice.findMany({
      where: { id: { in: ids } },
    });
    const seqs = invoices
      .filter((i) => i.financialYear !== null)
      .map((i) => sequenceOf(i.invoiceNumber).n)
      .sort((a, b) => a - b);
    // No duplicate numbers, contiguous from 1 (all concurrent issues land in the same FY).
    expect(new Set(invoices.map((i) => i.invoiceNumber)).size).toBe(CONC);
    expect(new Set(seqs).size).toBe(CONC);
    expect(seqs[0]).toBe(1);
    expect(seqs[seqs.length - 1]).toBe(CONC);
  });
});

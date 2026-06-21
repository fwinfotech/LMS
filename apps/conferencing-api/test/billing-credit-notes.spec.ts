/**
 * Feature 024 — credit notes over the REST surface: TENANT-ISOLATED (SC-006 — a foreign
 * invoice/credit-note id → 404), audited (SC-007 — creditnote.issued), mirrored tax split,
 * its own gap-free CRN series. Credit notes are append-only — there is NO mutate/delete route.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  getCreditNote,
  getCreditNotes,
  issueInvoiceViaIssuer,
  postCreditNote,
  seedGstProfile,
} from './billing-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

describe('credit notes (TENANT-ISOLATED, audited)', () => {
  let h: Harness;
  let org: TestOrg;
  let invoiceId: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    await seedGstProfile(h, org, { supplierStateCode: '27', placeOfSupplyStateCode: '27' });
    invoiceId = await issueInvoiceViaIssuer(h, org);
  });
  afterAll(async () => {
    await h.close();
  });

  it('POST issues a credit note with a gap-free CRN number + mirrored intra-state split + audit', async () => {
    const res = await postCreditNote(h, org.orgId, org.owner.accessToken, invoiceId, {
      reason: 'Service cancelled mid-period',
      lines: [{ description: 'Refund base fee', quantity: 1, unitPriceMinor: 100000 }],
    });
    expect(res.status).toBe(201);
    expect(res.body['creditNoteNumber']).toMatch(/^CRN\/FY\d{4}-\d{2}\/000001$/);
    expect(res.body['invoiceId']).toBe(invoiceId);
    // Mirrored intra-state split: cgst+sgst == taxAmount, igst == 0.
    const cgst = res.body['cgstMinor'] as number;
    const sgst = res.body['sgstMinor'] as number;
    const igst = res.body['igstMinor'] as number;
    const tax = res.body['taxAmountMinor'] as number;
    expect(igst).toBe(0);
    expect(cgst + sgst).toBe(tax);
    expect(cgst).toBe(9000); // round(100000 * 9 / 100)
    expect(sgst).toBe(9000);
    // The audit event landed.
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'creditnote.issued',
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
  });

  it('a second credit note advances the CRN series gap-free (000002)', async () => {
    const res = await postCreditNote(h, org.orgId, org.owner.accessToken, invoiceId, {
      lines: [{ description: 'Further refund', quantity: 1, unitPriceMinor: 5000 }],
    });
    expect(res.status).toBe(201);
    expect(res.body['creditNoteNumber']).toMatch(/^CRN\/FY\d{4}-\d{2}\/000002$/);
  });

  it('GET lists + GET :id returns the document with line-item split', async () => {
    const list = await getCreditNotes(h, org.orgId, org.owner.accessToken);
    expect(list.status).toBe(200);
    const items = list.body['items'] as Array<{ id: string }>;
    expect(items.length).toBeGreaterThanOrEqual(2);
    const one = await getCreditNote(h, org.orgId, org.owner.accessToken, items[0]!.id);
    expect(one.status).toBe(200);
    const lineItems = one.body['lineItems'] as Array<Record<string, number>>;
    expect(lineItems.length).toBeGreaterThanOrEqual(1);
    expect(lineItems[0]).toHaveProperty('cgstMinor');
  });

  it('TENANT-ISOLATED: another org cannot credit this org’s invoice (404)', async () => {
    const other = await createOrgWithOwner(h);
    await seedGstProfile(h, other);
    const res = await postCreditNote(h, other.orgId, other.owner.accessToken, invoiceId, {
      lines: [{ description: 'x', quantity: 1, unitPriceMinor: 1000 }],
    });
    expect(res.status).toBe(404);
  });

  it('TENANT-ISOLATED: another org cannot read this org’s credit note (404)', async () => {
    const list = await getCreditNotes(h, org.orgId, org.owner.accessToken);
    const items = list.body['items'] as Array<{ id: string }>;
    const other = await createOrgWithOwner(h);
    const res = await getCreditNote(h, other.orgId, other.owner.accessToken, items[0]!.id);
    expect(res.status).toBe(404);
  });

  it('a credit note with no lines is a 422 (CREDIT_NOTE_NO_LINES)', async () => {
    const res = await postCreditNote(h, org.orgId, org.owner.accessToken, invoiceId, {
      lines: [],
    });
    // Empty array fails class-validator ArrayMinSize (400) before reaching the service.
    expect([400, 422]).toContain(res.status);
  });
});

/**
 * Feature 024 — e-invoice / IRN over the REST surface: deterministic + idempotent (SC-005 —
 * a re-POST returns the SAME IRN, ONE row, no network), TENANT-ISOLATED (SC-006 — a foreign
 * invoice → 404), audited (SC-007 — invoice.einvoice_generated). The source invoice is NEVER
 * mutated (the IRN lives on a separate append-only row).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  getEInvoice,
  issueInvoiceViaIssuer,
  postEInvoice,
  seedGstProfile,
} from './billing-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

describe('e-invoice / IRN (idempotent, deterministic, TENANT-ISOLATED, audited)', () => {
  let h: Harness;
  let org: TestOrg;
  let invoiceId: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    await seedGstProfile(h, org);
    invoiceId = await issueInvoiceViaIssuer(h, org);
  });
  afterAll(async () => {
    await h.close();
  });

  it('POST generates a 64-char IRN + ack number + signed QR + audit', async () => {
    const res = await postEInvoice(h, org.orgId, org.owner.accessToken, invoiceId);
    expect(res.status).toBe(201);
    expect(res.body['irn']).toMatch(/^[0-9a-f]{64}$/);
    expect(res.body['ackNumber']).toBeTruthy();
    expect(res.body['signedQrPayload']).toBeTruthy();
    expect(res.body['status']).toBe('GENERATED');

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'invoice.einvoice_generated',
    });
    expect(events.length).toBe(1);
  });

  it('a re-POST is idempotent: SAME IRN, ONE row, ONE audit event (no second generation)', async () => {
    const first = await getEInvoice(h, org.orgId, org.owner.accessToken, invoiceId);
    expect(first.status).toBe(200);
    const re = await postEInvoice(h, org.orgId, org.owner.accessToken, invoiceId);
    expect(re.status).toBe(201);
    expect(re.body['irn']).toBe(first.body['irn']);

    const rows = await h.prisma.invoiceIrn.findMany({ where: { invoiceId } });
    expect(rows.length).toBe(1);
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'invoice.einvoice_generated',
    });
    expect(events.length).toBe(1); // still exactly one — no second generation
  });

  it('the IRN is DETERMINISTic in mock mode (same invoice ⇒ same IRN)', async () => {
    const { MockEInvoiceAdapter } = await import('../src/billing/einvoice.port.js');
    const adapter = h.app.get(MockEInvoiceAdapter);
    const request = {
      invoiceId: 'inv-xyz',
      invoiceNumber: 'INV/FY2026-27/000001',
      supplierGstin: '27AAACA1234A1Z5',
      customerGstin: null,
      placeOfSupplyStateCode: '27',
      totalMinor: 589410,
      taxAmountMinor: 89910,
      currency: 'INR',
    };
    const a = adapter.generateIrn(request);
    const b = adapter.generateIrn(request);
    expect(a.irn).toBe(b.irn);
    expect(a.ackNumber).toBe(b.ackNumber);
    expect(a.ackDate.getTime()).toBe(b.ackDate.getTime());
    expect(a.irn).toHaveLength(64);
  });

  it('TENANT-ISOLATED: another org cannot generate an IRN for this org’s invoice (404)', async () => {
    const other = await createOrgWithOwner(h);
    const res = await postEInvoice(h, other.orgId, other.owner.accessToken, invoiceId);
    expect(res.status).toBe(404);
  });

  it('GET on an invoice with no IRN yet → 404', async () => {
    const freshInvoiceId = await issueInvoiceViaIssuer(h, org);
    const res = await getEInvoice(h, org.orgId, org.owner.accessToken, freshInvoiceId);
    expect(res.status).toBe(404);
  });
});

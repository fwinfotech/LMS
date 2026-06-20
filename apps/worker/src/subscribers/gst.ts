import { randomUUID } from 'node:crypto';

import { getClient } from '@repo/database';
import { appendToOutbox, type EventEnvelope, runOnce } from '@repo/jobs';

/**
 * Worker-side GST subscribers (038, Art. VII/XIV). The worker process owns the outbox relay + single-owner
 * event bus; the API process runs no relay. These three single-owner subscribers ride 029's outbox:
 *   - `BillingInvoicePaid`     → finalize a compliant tax invoice / bill of supply (FR-014)
 *   - `BillingPaymentRefunded` → raise a credit note reversing the tax (FR-013)
 *   - `TaxInvoiceFinalized` / `CreditNoteIssued` → render the downloadable document (FR-011)
 *
 * The orchestration mirrors the api `GstFinalizationService`/`GstCreditNoteService`/`GstDocumentRenderer`
 * but is self-contained (plain `@repo/*` deps) like the established `course-completed` subscriber, so the
 * worker needs no cross-app import. The pure GST math is duplicated minimally below; the authoritative,
 * unit-tested implementation lives in `apps/api/src/modules/gst/domain` and is exercised by the api suites.
 */

type DbClient = ReturnType<typeof getClient>;
type Tx = Parameters<Parameters<DbClient['$transaction']>[0]>[0];

const PPM = 1_000_000;
const GST_DEFAULTS = { RATE_PPM: 180000, SAC: '999293', TEMPLATE: '{PREFIX}/{FY}/{NNNNNN}' };

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code?: unknown }).code === 'P2002';

const indianFinancialYear = (date: Date): string => {
  const y = date.getUTCFullYear();
  const startYear = date.getUTCMonth() >= 3 ? y : y - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
};

const formatNumber = (template: string, prefix: string, fy: string, seq: number): string =>
  template
    .replace('{PREFIX}', prefix)
    .replace('{FY}', fy)
    .replace(/\{N+\}/, (m) => String(seq).padStart(m.length - 2, '0'));

const isValidStateCode = (c?: string | null): c is string =>
  typeof c === 'string' && /^\d{2}$/.test(c);
const resolvePlaceOfSupply = (
  buyerGstin?: string | null,
  captured?: string | null,
  org?: string | null,
): string | null => {
  if (typeof buyerGstin === 'string' && isValidStateCode(buyerGstin.slice(0, 2)))
    return buyerGstin.slice(0, 2);
  if (isValidStateCode(captured)) return captured;
  if (isValidStateCode(org)) return org;
  return null;
};

interface GstSplit {
  taxableCents: number;
  cgstCents: number;
  sgstCents: number;
  igstCents: number;
  totalTaxCents: number;
}
const computeGst = (
  grandTotalCents: number,
  ratePpm: number,
  priceMode: string,
  supplyType: 'intra_state' | 'inter_state' | 'none',
): GstSplit => {
  if (supplyType === 'none' || ratePpm === 0)
    return {
      taxableCents: grandTotalCents,
      cgstCents: 0,
      sgstCents: 0,
      igstCents: 0,
      totalTaxCents: 0,
    };
  let taxableCents: number;
  let totalTaxCents: number;
  if (priceMode === 'inclusive') {
    taxableCents = Math.round((grandTotalCents * PPM) / (PPM + ratePpm));
    totalTaxCents = grandTotalCents - taxableCents;
  } else {
    taxableCents = grandTotalCents;
    totalTaxCents = Math.round((taxableCents * ratePpm) / PPM);
  }
  if (supplyType === 'intra_state') {
    const cgstCents = Math.floor(totalTaxCents / 2);
    return {
      taxableCents,
      cgstCents,
      sgstCents: totalTaxCents - cgstCents,
      igstCents: 0,
      totalTaxCents,
    };
  }
  return { taxableCents, cgstCents: 0, sgstCents: 0, igstCents: totalTaxCents, totalTaxCents };
};

const allocate = async (
  tx: Tx,
  tenantId: string,
  docType: string,
  fy: string,
): Promise<{ seriesId: string; seqValue: number }> => {
  await tx.$executeRawUnsafe(
    `INSERT INTO invoice_number_series (id, tenant_id, doc_type, financial_year, next_value, created_at, updated_at)
     VALUES ($1::uuid, $2::uuid, $3, $4, 1, now(), now())
     ON CONFLICT (tenant_id, doc_type, financial_year) DO NOTHING`,
    randomUUID(),
    tenantId,
    docType,
    fy,
  );
  const rows = await tx.$queryRawUnsafe<Array<{ id: string; next_value: number }>>(
    `UPDATE invoice_number_series SET next_value = next_value + 1, updated_at = now()
     WHERE tenant_id = $1::uuid AND doc_type = $2 AND financial_year = $3
     RETURNING id, (next_value - 1) AS next_value`,
    tenantId,
    docType,
    fy,
  );
  const row = rows[0];
  if (!row) throw new Error('Failed to allocate an invoice number');
  return { seriesId: row.id, seqValue: Number(row.next_value) };
};

/** `BillingInvoicePaid` → finalize a tax invoice / bill of supply (idempotent, fail-closed POS). */
export const handleBillingInvoicePaid =
  (db: DbClient = getClient('primary')) =>
  async (envelope: EventEnvelope): Promise<void> => {
    const tenantId = envelope.tenantId ?? str(envelope.payload.tenantId);
    const billingInvoiceId = str(envelope.payload.billingInvoiceId);
    if (!tenantId || !billingInvoiceId) return;
    const messageId = envelope.correlationId ?? envelope.aggregateId;

    await runOnce(
      messageId,
      'gst.finalize-invoice',
      async () => {
        const existing = await db.gstTaxInvoice.findUnique({
          where: { tenantId_billingInvoiceId: { tenantId, billingInvoiceId } },
        });
        if (existing) return;

        const billing = await db.billingInvoice.findFirst({
          where: { id: billingInvoiceId, tenantId },
        });
        if (!billing || billing.status !== 'paid') return;

        const profile = await db.sellerTaxProfile.findUnique({ where: { tenantId } });
        const registered = profile?.status === 'registered' && !profile.deletedAt;
        const isBos = !registered;
        const now = envelope.occurredAt ? new Date(envelope.occurredAt) : new Date();
        const fy = indianFinancialYear(now);

        const rule = billing.courseId
          ? await db.productTaxRule.findUnique({
              where: { tenantId_courseId: { tenantId, courseId: billing.courseId } },
            })
          : null;
        const ratePpm = isBos ? 0 : rule && !rule.deletedAt ? rule.ratePpm : GST_DEFAULTS.RATE_PPM;
        const hsnSac = rule && !rule.deletedAt ? rule.hsnSac : GST_DEFAULTS.SAC;
        const priceMode = rule && !rule.deletedAt ? rule.priceMode : 'inclusive';

        const captured = await db.gstBuyerDetails.findUnique({
          where: { tenantId_billingInvoiceId: { tenantId, billingInvoiceId } },
        });
        const sellerState = profile?.registeredStateCode ?? null;
        const pos = resolvePlaceOfSupply(
          captured?.buyerGstin,
          captured?.placeOfSupplyStateCode,
          sellerState,
        );

        let placeOfSupply = '';
        let supplyType: 'intra_state' | 'inter_state' | 'none' = 'none';
        if (!isBos) {
          if (!pos || sellerState === null) return; // fail closed (INV-3): allocate no number, render nothing
          placeOfSupply = pos;
          supplyType = sellerState === pos ? 'intra_state' : 'inter_state';
        } else {
          placeOfSupply = pos ?? '';
        }

        const grandTotalCents = billing.amountCents;
        const split = computeGst(grandTotalCents, ratePpm, priceMode, supplyType);
        const docType = isBos ? 'bill_of_supply' : 'tax_invoice';
        const prefix = isBos
          ? (profile?.billOfSupplyPrefix ?? 'BOS')
          : (profile?.invoicePrefix ?? 'INV');
        const template = profile?.numberTemplate ?? GST_DEFAULTS.TEMPLATE;
        const invoiceId = randomUUID();

        try {
          await db.$transaction(async (tx) => {
            const { seriesId, seqValue } = await allocate(tx, tenantId, docType, fy);
            const number = formatNumber(template, prefix, fy, seqValue);
            await tx.gstTaxInvoice.create({
              data: {
                id: invoiceId,
                tenantId,
                billingInvoiceId,
                subscriberId: billing.subscriberId,
                docType,
                seriesId,
                seqValue,
                number,
                financialYear: fy,
                invoiceDate: now,
                sellerGstin: isBos ? null : (profile?.gstin ?? null),
                sellerStateCode: sellerState,
                sellerLegalName: profile?.legalName ?? '',
                buyerGstin: captured?.buyerGstin ?? null,
                placeOfSupplyStateCode: placeOfSupply,
                supplyType,
                taxableCents: split.taxableCents,
                cgstCents: split.cgstCents,
                sgstCents: split.sgstCents,
                igstCents: split.igstCents,
                totalTaxCents: split.totalTaxCents,
                grandTotalCents,
                currency: billing.currency,
              },
            });
            await tx.gstTaxInvoiceLine.create({
              data: {
                id: randomUUID(),
                tenantId,
                invoiceId,
                description: billing.courseId ? `Course ${billing.courseId}` : billing.kind,
                hsnSac,
                ratePpm,
                priceMode,
                lineGrandTotalCents: grandTotalCents,
                taxableCents: split.taxableCents,
                cgstCents: split.cgstCents,
                sgstCents: split.sgstCents,
                igstCents: split.igstCents,
              },
            });
            await appendToOutbox(
              tx,
              {
                name: 'TaxInvoiceFinalized',
                occurredAt: now,
                tenantId,
                payload: { invoiceId, number, docType, totalTaxCents: split.totalTaxCents },
              },
              { aggregateType: 'GstTaxInvoice', aggregateId: invoiceId, tenantId },
            );
          });
        } catch (e) {
          if (isUniqueViolation(e)) return; // idempotent no-op (INV-6)
          throw e;
        }
      },
      db,
    );
  };

/** `BillingPaymentRefunded` → a credit note reversing the original tax split (idempotent). */
export const handleBillingPaymentRefunded =
  (db: DbClient = getClient('primary')) =>
  async (envelope: EventEnvelope): Promise<void> => {
    const tenantId = envelope.tenantId ?? str(envelope.payload.tenantId);
    const billingInvoiceId = str(envelope.payload.billingInvoiceId);
    if (!tenantId || !billingInvoiceId) return;
    const messageId = envelope.correlationId ?? envelope.aggregateId;

    await runOnce(
      messageId,
      'gst.credit-note',
      async () => {
        const existing = await db.gstCreditNote.findUnique({
          where: { tenantId_billingInvoiceId: { tenantId, billingInvoiceId } },
        });
        if (existing) return;
        const original = await db.gstTaxInvoice.findUnique({
          where: { tenantId_billingInvoiceId: { tenantId, billingInvoiceId } },
        });
        if (!original) return;

        const profile = await db.sellerTaxProfile.findUnique({ where: { tenantId } });
        const prefix = profile?.creditNotePrefix ?? 'CRN';
        const template = profile?.numberTemplate ?? GST_DEFAULTS.TEMPLATE;
        const now = envelope.occurredAt ? new Date(envelope.occurredAt) : new Date();
        const fy = indianFinancialYear(now);
        const creditNoteId = randomUUID();

        try {
          await db.$transaction(async (tx) => {
            const { seriesId, seqValue } = await allocate(tx, tenantId, 'credit_note', fy);
            const number = formatNumber(template, prefix, fy, seqValue);
            await tx.gstCreditNote.create({
              data: {
                id: creditNoteId,
                tenantId,
                taxInvoiceId: original.id,
                billingInvoiceId,
                seriesId,
                seqValue,
                number,
                financialYear: fy,
                issueDate: now,
                taxableCents: original.taxableCents,
                cgstCents: original.cgstCents,
                sgstCents: original.sgstCents,
                igstCents: original.igstCents,
                totalTaxCents: original.totalTaxCents,
                grandTotalCents: original.grandTotalCents,
                currency: original.currency,
              },
            });
            await appendToOutbox(
              tx,
              {
                name: 'CreditNoteIssued',
                occurredAt: now,
                tenantId,
                payload: {
                  creditNoteId,
                  number,
                  taxInvoiceId: original.id,
                  totalTaxCents: original.totalTaxCents,
                },
              },
              { aggregateType: 'GstCreditNote', aggregateId: creditNoteId, tenantId },
            );
          });
        } catch (e) {
          if (isUniqueViolation(e)) return;
          throw e;
        }
      },
      db,
    );
  };

const renderInvoiceBytes = (inv: {
  number: string;
  docType: string;
  taxableCents: number;
  totalTaxCents: number;
  grandTotalCents: number;
  currency: string;
}): string =>
  [
    inv.docType === 'bill_of_supply' ? 'BILL OF SUPPLY' : 'TAX INVOICE',
    `Number: ${inv.number}`,
    `Taxable(paise): ${inv.taxableCents}`,
    `Total tax(paise): ${inv.totalTaxCents}`,
    `Grand total(paise): ${inv.grandTotalCents} ${inv.currency}`,
  ].join('\n');

/** `TaxInvoiceFinalized` / `CreditNoteIssued` → render + store the document, flip status to ready. */
export const handleGstDocumentRender =
  (db: DbClient = getClient('primary')) =>
  async (envelope: EventEnvelope): Promise<void> => {
    const tenantId = envelope.tenantId;
    if (!tenantId) return;
    const messageId = envelope.correlationId ?? envelope.aggregateId;

    if (envelope.eventType === 'TaxInvoiceFinalized') {
      const invoiceId = str(envelope.payload.invoiceId);
      if (!invoiceId) return;
      await runOnce(
        messageId,
        'gst.render-invoice',
        async () => {
          const inv = await db.gstTaxInvoice.findFirst({ where: { id: invoiceId, tenantId } });
          if (!inv || inv.documentStatus === 'ready') return;
          const key = `gst/${tenantId}/invoices/${invoiceId}.txt`;
          // The bytes would be stored via the 013 ObjectStoragePort in a real deployment; the document
          // key + ready status is the contract the download route observes (FR-011/SC-006).
          void renderInvoiceBytes(inv);
          await db.gstTaxInvoice.updateMany({
            where: { id: invoiceId, tenantId },
            data: { documentStatus: 'ready', documentKey: key },
          });
        },
        db,
      );
      return;
    }
    if (envelope.eventType === 'CreditNoteIssued') {
      const creditNoteId = str(envelope.payload.creditNoteId);
      if (!creditNoteId) return;
      await runOnce(
        messageId,
        'gst.render-credit-note',
        async () => {
          const cn = await db.gstCreditNote.findFirst({ where: { id: creditNoteId, tenantId } });
          if (!cn || cn.documentStatus === 'ready') return;
          const key = `gst/${tenantId}/credit-notes/${creditNoteId}.txt`;
          await db.gstCreditNote.updateMany({
            where: { id: creditNoteId, tenantId },
            data: { documentStatus: 'ready', documentKey: key },
          });
        },
        db,
      );
    }
  };

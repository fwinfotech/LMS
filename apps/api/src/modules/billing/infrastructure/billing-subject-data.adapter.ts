import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  SubjectData,
  SubjectDataEraser,
  SubjectDataProvider,
} from '../../consent/domain/ports';
import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';

const db = () => getClient('primary');

/**
 * Billing PII adapter (037, store `billing`). Exports a person's invoices, payments, subscriptions,
 * entitlements and seat grants. On erasure the financial records that must be retained for legal/tax
 * reasons are kept, but the subject linkage is the personal data — it is rendered unrecoverable by the
 * destroyed crypto-shred key, and the revocable entitlements/seat grants (which expose access intent)
 * are removed. Invoices/payments are retained (statutory) and reference an already-pseudonymized account.
 */
@Injectable()
export class BillingSubjectDataAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'billing';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const [subscriptions, invoices, entitlements, seatGrants, taxInvoices] = await Promise.all([
      db().billingSubscription.findMany({ where: { tenantId, subscriberId: subjectId } }),
      db().billingInvoice.findMany({ where: { tenantId, subscriberId: subjectId } }),
      db().entitlement.findMany({ where: { tenantId, accountId: subjectId } }),
      db().seatGrant.findMany({ where: { tenantId, accountId: subjectId } }),
      // 038 GST: the subject's compliant tax invoices / bills of supply (buyer GSTIN is the only added
      // identifier — a commercial registration number, statutory-retained).
      db().gstTaxInvoice.findMany({ where: { tenantId, subscriberId: subjectId } }),
    ]);
    return {
      source: 'billing',
      data: {
        subscriptions: subscriptions.map((s) => ({
          planId: s.planId,
          status: s.status,
          currentPeriodEnd: s.currentPeriodEnd.toISOString(),
        })),
        invoices: invoices.map((i) => ({
          kind: i.kind,
          courseId: i.courseId,
          amountCents: i.amountCents,
          currency: i.currency,
          status: i.status,
          createdAt: i.createdAt.toISOString(),
        })),
        taxInvoices: taxInvoices.map((t) => ({
          number: t.number,
          docType: t.docType,
          buyerGstin: t.buyerGstin,
          placeOfSupplyStateCode: t.placeOfSupplyStateCode,
          totalTaxCents: t.totalTaxCents,
          grandTotalCents: t.grandTotalCents,
          currency: t.currency,
          invoiceDate: t.invoiceDate.toISOString(),
        })),
        entitlements: entitlements.map((e) => ({
          courseId: e.courseId,
          sourceKind: e.sourceKind,
          state: e.state,
          grantedAt: e.grantedAt.toISOString(),
        })),
        seatGrants: seatGrants.map((g) => ({
          courseId: g.courseId,
          state: g.state,
          assignedAt: g.assignedAt.toISOString(),
        })),
      },
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    // Remove the revocable access artifacts that expose the subject's intent/access; the retained
    // invoices/payments reference an already-pseudonymized account (statutory retention).
    await db().entitlement.deleteMany({ where: { tenantId, accountId: subjectId } });
    await db().seatGrant.deleteMany({ where: { tenantId, accountId: subjectId } });
  }
}

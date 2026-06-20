import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { CreditNotePort } from '../../billing-lifecycle.ports';

const db = () => getClient('primary');

/**
 * `CreditNotePort` bound to 038 (042 → 038). The GST credit note is raised ASYNCHRONOUSLY by 038's worker
 * subscriber off the `BillingPaymentRefunded` event the refund repository appends in-transaction. This
 * adapter reads back the issued CRN number (or null if the worker has not yet processed the event / the
 * org never finalized a tax invoice). It never builds the credit note — 038 owns that (no double-build).
 */
@Injectable()
export class GstCreditNoteAdapter implements CreditNotePort {
  async refForInvoice(tenantId: string, billingInvoiceId: string): Promise<string | null> {
    const cn = await db().gstCreditNote.findUnique({
      where: { tenantId_billingInvoiceId: { tenantId, billingInvoiceId } },
      select: { number: true },
    });
    return cn?.number ?? null;
  }
}

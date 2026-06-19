import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { RefundReport, RefundReportPort } from '../domain/resolver-ports';

const db = () => getClient('primary');

/**
 * Reads a settled refund's line items from 029 (039, FR-015). 029 has not yet built its refund slice;
 * this adapter is the seam where it plugs in. It derives the refunded course ids from the original
 * purchase invoice: for a single-course invoice that is `void` (fully refunded) the one course is
 * refunded and `full` is true. When 029 ships multi-line refunds, this method maps the line items
 * instead — the port shape is stable. Tenant-scoped (INV-5).
 *
 * NOTE (039 scope): the billing-side refund TRIGGER that fires `EntitlementGrantService
 * .revokeForRefundedResources` with this report is wired in feature 042-refund-renewal-dunning. 039
 * provides only the revoke CAPABILITY (this adapter + the lifecycle method); the integration test exercises
 * it by calling the lifecycle directly. There is no production caller in 039 until 042 adds the billing
 * refund operation.
 */
@Injectable()
export class RefundReportAdapter implements RefundReportPort {
  async forRefund(tenantId: string, refundRef: string): Promise<RefundReport | null> {
    // refundRef is the original purchase invoice id (029 has no refund table yet).
    const invoice = await db().billingInvoice.findFirst({
      where: { id: refundRef, tenantId, kind: 'course' },
    });
    if (!invoice || !invoice.courseId) return null;
    return {
      purchaseRef: invoice.id,
      accountId: invoice.subscriberId,
      refundedCourseIds: [invoice.courseId],
      full: invoice.status === 'void',
    };
  }
}

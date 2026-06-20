import { Inject, Injectable } from '@nestjs/common';
import type { IdGenerator } from '@repo/shared-kernel';

import { ID_GENERATOR } from '../../../common/tokens';
import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { GstForbiddenError, GstInvalidStateError, GstNotFoundError } from '../domain/errors';
import type {
  BillingInvoiceReader,
  GstBuyerDetailsRepository,
  GstTaxInvoiceRepository,
} from '../domain/ports';
import type { GstBuyerDetailsSnapshot } from '../domain/types';
import {
  BILLING_INVOICE_READER,
  GST_BUYER_DETAILS_REPOSITORY,
  GST_TAX_INVOICE_REPOSITORY,
} from '../gst.tokens';

export interface SetBuyerDetailsInput {
  readonly buyerGstin?: string | null;
  readonly placeOfSupplyStateCode?: string | null;
}

/**
 * Buyer GSTIN + place-of-supply capture for an open 029 invoice (038, FR-003/005). Self-scoped: only the
 * invoice's buyer (`subscriberId`) or an org admin may set it (FR-016). Blocked once the tax invoice is
 * finalized — buyer details are then immutable (FR-019, INV-7).
 */
@Injectable()
export class GstBuyerDetailsService {
  constructor(
    @Inject(GST_BUYER_DETAILS_REPOSITORY)
    private readonly details: GstBuyerDetailsRepository,
    @Inject(GST_TAX_INVOICE_REPOSITORY)
    private readonly invoices: GstTaxInvoiceRepository,
    @Inject(BILLING_INVOICE_READER)
    private readonly billing: BillingInvoiceReader,
    private readonly policy: PolicyService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
  ) {}

  async setBuyerDetails(
    actor: Principal,
    billingInvoiceId: string,
    input: SetBuyerDetailsInput,
  ): Promise<GstBuyerDetailsSnapshot> {
    const invoice = await this.billing.find(actor.tenantId, billingInvoiceId);
    if (!invoice) throw new GstNotFoundError('No such invoice in this organization');

    const isOwner = invoice.subscriberId === actor.accountId;
    const isAdmin = this.policy.canManageMembers(actor, actor.tenantId);
    if (!isOwner && !isAdmin) {
      throw new GstForbiddenError('Only the buyer or an administrator may set buyer details');
    }

    // Once a tax invoice/bill of supply is finalized, the snapshotted buyer details are immutable.
    const finalized = await this.invoices.findByBillingInvoice(actor.tenantId, billingInvoiceId);
    if (finalized) throw new GstInvalidStateError();

    const existing = await this.details.find(actor.tenantId, billingInvoiceId);
    return this.details.upsert({
      id: existing?.id ?? this.ids.uuid(),
      tenantId: actor.tenantId,
      billingInvoiceId,
      buyerGstin: input.buyerGstin ?? null,
      placeOfSupplyStateCode: input.placeOfSupplyStateCode ?? null,
    });
  }
}

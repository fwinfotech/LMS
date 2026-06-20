import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { GstBuyerDetailsService } from './application/gst-buyer-details.service';
import { GstConfigService } from './application/gst-config.service';
import { GstCreditNoteService } from './application/gst-credit-note.service';
import { GstFinalizationService } from './application/gst-finalization.service';
import { GstQueryService } from './application/gst-query.service';
import {
  BILLING_INVOICE_READER,
  GST_BUYER_DETAILS_REPOSITORY,
  GST_CREDIT_NOTE_REPOSITORY,
  GST_OBJECT_STORAGE,
  GST_TAX_INVOICE_REPOSITORY,
  INVOICE_NUMBER_ALLOCATOR,
  PRODUCT_TAX_RULE_REPOSITORY,
  SELLER_TAX_PROFILE_REPOSITORY,
} from './gst.tokens';
import { LocalGstObjectStorage } from './infrastructure/gst-object-storage.adapter';
import {
  PrismaBillingInvoiceReader,
  PrismaGstBuyerDetailsRepository,
  PrismaProductTaxRuleRepository,
  PrismaSellerTaxProfileRepository,
} from './infrastructure/prisma-config.repositories';
import {
  PrismaGstCreditNoteRepository,
  PrismaGstTaxInvoiceRepository,
} from './infrastructure/prisma-gst-document.repositories';
import { PrismaInvoiceNumberAllocator } from './infrastructure/prisma-invoice-number-allocator';
import { GstController } from './presentation/gst.controller';

/**
 * GST tax & compliant invoicing module (038, Art. XII). Provides the admin config + buyer-details + read
 * services and the Prisma repos / row-locked number allocator / object storage behind their ports.
 *
 * Event wiring: the finalization (`BillingInvoicePaid`), credit-note (`BillingPaymentRefunded`), and
 * document-render (`TaxInvoiceFinalized`/`CreditNoteIssued`) subscribers run in the **worker** process's
 * outbox relay (see `apps/worker`), where the single-owner event bus lives — the API process runs no
 * relay (Art. VII/XIV). The finalization/credit-note services are exported so the worker can construct
 * them; the API exposes only the HTTP read/config surface.
 */
@Module({
  imports: [AuthModule],
  controllers: [GstController],
  providers: [
    GstConfigService,
    GstBuyerDetailsService,
    GstFinalizationService,
    GstCreditNoteService,
    GstQueryService,
    { provide: SELLER_TAX_PROFILE_REPOSITORY, useClass: PrismaSellerTaxProfileRepository },
    { provide: PRODUCT_TAX_RULE_REPOSITORY, useClass: PrismaProductTaxRuleRepository },
    { provide: GST_BUYER_DETAILS_REPOSITORY, useClass: PrismaGstBuyerDetailsRepository },
    { provide: GST_TAX_INVOICE_REPOSITORY, useClass: PrismaGstTaxInvoiceRepository },
    { provide: GST_CREDIT_NOTE_REPOSITORY, useClass: PrismaGstCreditNoteRepository },
    { provide: INVOICE_NUMBER_ALLOCATOR, useClass: PrismaInvoiceNumberAllocator },
    { provide: BILLING_INVOICE_READER, useClass: PrismaBillingInvoiceReader },
    { provide: GST_OBJECT_STORAGE, useClass: LocalGstObjectStorage },
  ],
  exports: [GstFinalizationService, GstCreditNoteService, GstQueryService, GstConfigService],
})
export class GstModule {}

import type { getClient } from '@repo/database';

import type { DocType } from '../gst.defaults';
import type {
  BillingInvoiceView,
  GstBuyerDetailsSnapshot,
  GstCreditNoteSnapshot,
  GstTaxInvoiceSnapshot,
  ProductTaxRuleSnapshot,
  SellerTaxProfileSnapshot,
} from './types';

type DbClient = ReturnType<typeof getClient>;
/** The live client or a Prisma `$transaction` client — both expose the model delegates we use. */
export type TxClient = DbClient | Parameters<Parameters<DbClient['$transaction']>[0]>[0];

export interface SellerTaxProfileRepository {
  findByTenant(tenantId: string): Promise<SellerTaxProfileSnapshot | null>;
  upsert(
    input: Omit<SellerTaxProfileSnapshot, 'id'> & { id: string },
  ): Promise<SellerTaxProfileSnapshot>;
}

export interface ProductTaxRuleRepository {
  find(tenantId: string, courseId: string): Promise<ProductTaxRuleSnapshot | null>;
  upsert(
    input: Omit<ProductTaxRuleSnapshot, 'id'> & { id: string },
  ): Promise<ProductTaxRuleSnapshot>;
}

export interface CreateTaxInvoiceInput {
  /** Allocate the FY-bounded gap-free number inside the persisting transaction (INV-3/4/5). */
  readonly allocate: (tx: TxClient) => Promise<{ seriesId: string; seqValue: number }>;
  /** Build the invoice snapshot once the number has been allocated. */
  readonly buildInvoice: (allocated: {
    seriesId: string;
    seqValue: number;
  }) => Omit<GstTaxInvoiceSnapshot, 'documentStatus' | 'documentKey' | 'lines'>;
  readonly line: GstTaxInvoiceSnapshot['lines'][number];
}

export interface GstTaxInvoiceRepository {
  /** Persist invoice + its single line and append `TaxInvoiceFinalized` in one transaction. Returns
   *  null on a duplicate (tenant, billingInvoiceId) — an idempotent no-op (INV-6). The allocator runs
   *  inside the same transaction so a rollback consumes no number (INV-3/4). */
  create(input: CreateTaxInvoiceInput): Promise<GstTaxInvoiceSnapshot | null>;
  findById(tenantId: string, id: string): Promise<GstTaxInvoiceSnapshot | null>;
  findByBillingInvoice(
    tenantId: string,
    billingInvoiceId: string,
  ): Promise<GstTaxInvoiceSnapshot | null>;
  list(
    tenantId: string,
    filter: { subscriberId?: string },
    page: number,
    pageSize: number,
  ): Promise<{ items: GstTaxInvoiceSnapshot[]; total: number }>;
  setDocument(
    tenantId: string,
    id: string,
    status: 'ready' | 'failed',
    documentKey: string | null,
  ): Promise<void>;
}

export interface CreateCreditNoteInput {
  readonly allocate: (tx: TxClient) => Promise<{ seriesId: string; seqValue: number }>;
  readonly build: (allocated: {
    seriesId: string;
    seqValue: number;
  }) => Omit<GstCreditNoteSnapshot, 'documentStatus' | 'documentKey'>;
}

export interface GstCreditNoteRepository {
  /** Persist the credit note + append `CreditNoteIssued` in one tx; allocate CRN number in-tx. Returns
   *  null on a duplicate (tenant, billingInvoiceId) — idempotent no-op. */
  create(input: CreateCreditNoteInput): Promise<GstCreditNoteSnapshot | null>;
  findById(tenantId: string, id: string): Promise<GstCreditNoteSnapshot | null>;
  findByBillingInvoice(
    tenantId: string,
    billingInvoiceId: string,
  ): Promise<GstCreditNoteSnapshot | null>;
  setDocument(
    tenantId: string,
    id: string,
    status: 'ready' | 'failed',
    documentKey: string | null,
  ): Promise<void>;
}

/** FY-bounded gap-free counter (038, FR-009). Allocates inside the caller's transaction so a rolled-back
 *  finalization consumes no number. The only raw-SQL touch (row-locked counter). */
export interface InvoiceNumberAllocatorPort {
  allocate(
    tx: TxClient,
    tenantId: string,
    docType: DocType,
    fy: string,
  ): Promise<{
    seriesId: string;
    seqValue: number;
  }>;
}

export interface GstBuyerDetailsRepository {
  find(tenantId: string, billingInvoiceId: string): Promise<GstBuyerDetailsSnapshot | null>;
  upsert(
    input: Omit<GstBuyerDetailsSnapshot, 'id'> & { id: string },
  ): Promise<GstBuyerDetailsSnapshot>;
}

/** Reads the 029 BillingInvoice the GST module derives from — never mutates it. */
export interface BillingInvoiceReader {
  find(tenantId: string, billingInvoiceId: string): Promise<BillingInvoiceView | null>;
}

/** Stores the rendered document bytes and signs a download URL (013 object storage). */
export interface GstObjectStoragePort {
  put(storageKey: string, bytes: Buffer, contentType: string): Promise<void>;
  signDownload(storageKey: string, ttlSeconds: number): Promise<string>;
}

import type {
  BillingInvoiceReader,
  CreateCreditNoteInput,
  CreateTaxInvoiceInput,
  GstBuyerDetailsRepository,
  GstCreditNoteRepository,
  GstObjectStoragePort,
  GstTaxInvoiceRepository,
  InvoiceNumberAllocatorPort,
  ProductTaxRuleRepository,
  SellerTaxProfileRepository,
  TxClient,
} from '../domain/ports';
import type {
  BillingInvoiceView,
  GstBuyerDetailsSnapshot,
  GstCreditNoteSnapshot,
  GstTaxInvoiceSnapshot,
  ProductTaxRuleSnapshot,
  SellerTaxProfileSnapshot,
} from '../domain/types';
import type { DocType } from '../gst.defaults';

/** In-memory test doubles for the GST repos/allocator/storage — no DB, pure use-case unit testing. */

export class FakeSellerProfileRepo implements SellerTaxProfileRepository {
  private byTenant = new Map<string, SellerTaxProfileSnapshot>();
  async findByTenant(tenantId: string) {
    return this.byTenant.get(tenantId) ?? null;
  }
  async upsert(input: Omit<SellerTaxProfileSnapshot, 'id'> & { id: string }) {
    this.byTenant.set(input.tenantId, input);
    return input;
  }
  seed(p: SellerTaxProfileSnapshot): void {
    this.byTenant.set(p.tenantId, p);
  }
}

export class FakeProductRuleRepo implements ProductTaxRuleRepository {
  private rules = new Map<string, ProductTaxRuleSnapshot>();
  private key = (t: string, c: string) => `${t}:${c}`;
  async find(tenantId: string, courseId: string) {
    return this.rules.get(this.key(tenantId, courseId)) ?? null;
  }
  async upsert(input: Omit<ProductTaxRuleSnapshot, 'id'> & { id: string }) {
    this.rules.set(this.key(input.tenantId, input.courseId), input);
    return input;
  }
}

export class FakeBuyerDetailsRepo implements GstBuyerDetailsRepository {
  private map = new Map<string, GstBuyerDetailsSnapshot>();
  private key = (t: string, b: string) => `${t}:${b}`;
  async find(tenantId: string, billingInvoiceId: string) {
    return this.map.get(this.key(tenantId, billingInvoiceId)) ?? null;
  }
  async upsert(input: Omit<GstBuyerDetailsSnapshot, 'id'> & { id: string }) {
    this.map.set(this.key(input.tenantId, input.billingInvoiceId), input);
    return input;
  }
  seed(d: GstBuyerDetailsSnapshot): void {
    this.map.set(this.key(d.tenantId, d.billingInvoiceId), d);
  }
}

/** A fake allocator with a per-(tenant,docType,fy) counter; honors the transaction callback shape. */
export class FakeAllocator implements InvoiceNumberAllocatorPort {
  private counters = new Map<string, number>();
  private key = (t: string, d: string, fy: string) => `${t}:${d}:${fy}`;
  async allocate(_tx: TxClient, tenantId: string, docType: DocType, fy: string) {
    const k = this.key(tenantId, docType, fy);
    const next = (this.counters.get(k) ?? 0) + 1;
    this.counters.set(k, next);
    return { seriesId: `series-${k}`, seqValue: next };
  }
}

export class FakeTaxInvoiceRepo implements GstTaxInvoiceRepository {
  invoices: GstTaxInvoiceSnapshot[] = [];
  events: string[] = [];
  async create(input: CreateTaxInvoiceInput) {
    const allocated = await input.allocate({} as TxClient);
    const inv = input.buildInvoice(allocated);
    const dup = this.invoices.find(
      (i) => i.tenantId === inv.tenantId && i.billingInvoiceId === inv.billingInvoiceId,
    );
    if (dup) return null; // INV-6
    const snap: GstTaxInvoiceSnapshot = {
      ...inv,
      documentStatus: 'pending',
      documentKey: null,
      lines: [input.line],
    };
    this.invoices.push(snap);
    this.events.push('TaxInvoiceFinalized');
    return snap;
  }
  async findById(tenantId: string, id: string) {
    return this.invoices.find((i) => i.tenantId === tenantId && i.id === id) ?? null;
  }
  async findByBillingInvoice(tenantId: string, billingInvoiceId: string) {
    return (
      this.invoices.find(
        (i) => i.tenantId === tenantId && i.billingInvoiceId === billingInvoiceId,
      ) ?? null
    );
  }
  async list(tenantId: string, filter: { subscriberId?: string }, page: number, pageSize: number) {
    const all = this.invoices.filter(
      (i) =>
        i.tenantId === tenantId &&
        (filter.subscriberId === undefined || i.subscriberId === filter.subscriberId),
    );
    return { items: all.slice((page - 1) * pageSize, page * pageSize), total: all.length };
  }
  async setDocument(
    tenantId: string,
    id: string,
    status: 'ready' | 'failed',
    documentKey: string | null,
  ) {
    const inv = this.invoices.find((i) => i.tenantId === tenantId && i.id === id);
    if (inv) Object.assign(inv, { documentStatus: status, documentKey });
  }
}

export class FakeCreditNoteRepo implements GstCreditNoteRepository {
  notes: GstCreditNoteSnapshot[] = [];
  events: string[] = [];
  async create(input: CreateCreditNoteInput) {
    const allocated = await input.allocate({} as TxClient);
    const cn = input.build(allocated);
    const dup = this.notes.find(
      (n) => n.tenantId === cn.tenantId && n.billingInvoiceId === cn.billingInvoiceId,
    );
    if (dup) return null;
    const snap: GstCreditNoteSnapshot = { ...cn, documentStatus: 'pending', documentKey: null };
    this.notes.push(snap);
    this.events.push('CreditNoteIssued');
    return snap;
  }
  async findById(tenantId: string, id: string) {
    return this.notes.find((n) => n.tenantId === tenantId && n.id === id) ?? null;
  }
  async findByBillingInvoice(tenantId: string, billingInvoiceId: string) {
    return (
      this.notes.find((n) => n.tenantId === tenantId && n.billingInvoiceId === billingInvoiceId) ??
      null
    );
  }
  async setDocument(
    tenantId: string,
    id: string,
    status: 'ready' | 'failed',
    documentKey: string | null,
  ) {
    const cn = this.notes.find((n) => n.tenantId === tenantId && n.id === id);
    if (cn) Object.assign(cn, { documentStatus: status, documentKey });
  }
}

export class FakeBillingReader implements BillingInvoiceReader {
  private map = new Map<string, BillingInvoiceView>();
  private key = (t: string, b: string) => `${t}:${b}`;
  async find(tenantId: string, billingInvoiceId: string) {
    return this.map.get(this.key(tenantId, billingInvoiceId)) ?? null;
  }
  seed(v: BillingInvoiceView): void {
    this.map.set(this.key(v.tenantId, v.id), v);
  }
}

export class FakeObjectStorage implements GstObjectStoragePort {
  store = new Map<string, Buffer>();
  async put(storageKey: string, bytes: Buffer) {
    this.store.set(storageKey, bytes);
  }
  async signDownload(storageKey: string) {
    return `https://cdn.local/${encodeURIComponent(storageKey)}`;
  }
}

let idCounter = 0;
export const fakeIds = { uuid: () => `id-${++idCounter}` };
export const fixedClock = (iso: string) => ({ now: () => new Date(iso) });
export const noAudit = { record: async () => {}, records: [] as unknown[] };
export const recordingAudit = () => {
  const records: { action: string; metadata?: Record<string, unknown> }[] = [];
  return {
    records,
    record: async (r: { action: string; metadata?: Record<string, unknown> }) => {
      records.push(r);
    },
  };
};

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "cgstMinor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "financialYear" TEXT,
ADD COLUMN     "igstMinor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "isInterState" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "placeOfSupplyStateCode" TEXT,
ADD COLUMN     "sgstMinor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "supplierGstin" TEXT,
ADD COLUMN     "supplierStateCode" TEXT;

-- AlterTable
ALTER TABLE "InvoiceLineItem" ADD COLUMN     "cgstMinor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "igstMinor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sgstMinor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "taxRatePercent" INTEGER NOT NULL DEFAULT 0;

-- Feature 024 — the invoice number is gap-free + sequential PER SUPPLIER (org), not global.
-- Drop the global unique index and replace it with a composite (organizationId, invoiceNumber)
-- so two orgs can each hold 'INV/FY2026-27/000001'. No app code looked an invoice up by number
-- alone, so this is a safe constraint swap (the existing global numbers stay valid).
DROP INDEX IF EXISTS "Invoice_invoiceNumber_key";
CREATE UNIQUE INDEX "Invoice_organizationId_invoiceNumber_key" ON "Invoice"("organizationId", "invoiceNumber");

-- CreateTable
CREATE TABLE "billing_gst_profile" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "supplierLegalName" TEXT NOT NULL,
    "supplierGstin" TEXT NOT NULL,
    "supplierStateCode" TEXT NOT NULL,
    "customerGstin" TEXT,
    "placeOfSupplyStateCode" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_gst_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_sequence" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "series" TEXT NOT NULL,
    "financialYear" TEXT NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_sequence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_note" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "creditNoteNumber" TEXT NOT NULL,
    "reason" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "subtotalMinor" INTEGER NOT NULL,
    "taxRatePercent" INTEGER NOT NULL DEFAULT 0,
    "taxAmountMinor" INTEGER NOT NULL DEFAULT 0,
    "cgstMinor" INTEGER NOT NULL DEFAULT 0,
    "sgstMinor" INTEGER NOT NULL DEFAULT 0,
    "igstMinor" INTEGER NOT NULL DEFAULT 0,
    "totalMinor" INTEGER NOT NULL,
    "supplierGstin" TEXT,
    "supplierStateCode" TEXT,
    "placeOfSupplyStateCode" TEXT,
    "isInterState" BOOLEAN NOT NULL DEFAULT false,
    "financialYear" TEXT,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_note_line_item" (
    "id" TEXT NOT NULL,
    "creditNoteId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unitPriceMinor" INTEGER NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "taxRatePercent" INTEGER NOT NULL DEFAULT 0,
    "cgstMinor" INTEGER NOT NULL DEFAULT 0,
    "sgstMinor" INTEGER NOT NULL DEFAULT 0,
    "igstMinor" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "credit_note_line_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_irn" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "irn" TEXT NOT NULL,
    "ackNumber" TEXT NOT NULL,
    "ackDate" TIMESTAMP(3) NOT NULL,
    "signedQrPayload" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'GENERATED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_irn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_gst_profile_organizationId_key" ON "billing_gst_profile"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_sequence_organizationId_series_financialYear_key" ON "invoice_sequence"("organizationId", "series", "financialYear");

-- CreateIndex
CREATE UNIQUE INDEX "credit_note_organizationId_creditNoteNumber_key" ON "credit_note"("organizationId", "creditNoteNumber");

-- CreateIndex
CREATE INDEX "credit_note_organizationId_issuedAt_idx" ON "credit_note"("organizationId", "issuedAt");

-- CreateIndex
CREATE INDEX "credit_note_invoiceId_idx" ON "credit_note"("invoiceId");

-- CreateIndex
CREATE INDEX "credit_note_line_item_creditNoteId_idx" ON "credit_note_line_item"("creditNoteId");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_irn_invoiceId_key" ON "invoice_irn"("invoiceId");

-- CreateIndex
CREATE INDEX "invoice_irn_organizationId_idx" ON "invoice_irn"("organizationId");

-- AddForeignKey
ALTER TABLE "billing_gst_profile" ADD CONSTRAINT "billing_gst_profile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_sequence" ADD CONSTRAINT "invoice_sequence_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note" ADD CONSTRAINT "credit_note_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note" ADD CONSTRAINT "credit_note_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_line_item" ADD CONSTRAINT "credit_note_line_item_creditNoteId_fkey" FOREIGN KEY ("creditNoteId") REFERENCES "credit_note"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_irn" ADD CONSTRAINT "invoice_irn_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_irn" ADD CONSTRAINT "invoice_irn_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Feature 024 — GST-compliant invoicing append-only ledgers. A CreditNote (and its
-- line items) and an InvoiceIrn are byte-stable financial records once issued: a
-- post-issue commercial change produces a NEW credit note, never an edit (Article XIV,
-- the audit_event/consent_record/invoice/erasure_execution append-only precedent).
-- UPDATE/DELETE are refused at the DB level via the shared audit_append_only() function
-- (RAISEs on any UPDATE/DELETE). to_regclass guards keep this idempotent + standalone
-- (the 020/021/022 DO-block precedent). The source Invoice is NEVER mutated — a credit
-- note credits it WITHOUT touching it (its own append-only trigger from feature 015
-- already refuses a non-DRAFT UPDATE). InvoiceSequence + BillingGstProfile are
-- INTENTIONALLY MUTABLE (the gap-free counter advances; the profile is re-set) → NO
-- trigger. No-op until the tables exist; binds thereafter.
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.credit_note') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS credit_note_no_update ON credit_note';
    EXECUTE 'CREATE TRIGGER credit_note_no_update BEFORE UPDATE ON credit_note
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS credit_note_no_delete ON credit_note';
    EXECUTE 'CREATE TRIGGER credit_note_no_delete BEFORE DELETE ON credit_note
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.credit_note_line_item') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS credit_note_line_item_no_update ON credit_note_line_item';
    EXECUTE 'CREATE TRIGGER credit_note_line_item_no_update BEFORE UPDATE ON credit_note_line_item
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS credit_note_line_item_no_delete ON credit_note_line_item';
    EXECUTE 'CREATE TRIGGER credit_note_line_item_no_delete BEFORE DELETE ON credit_note_line_item
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
  IF to_regclass('public.invoice_irn') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS invoice_irn_no_update ON invoice_irn';
    EXECUTE 'CREATE TRIGGER invoice_irn_no_update BEFORE UPDATE ON invoice_irn
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS invoice_irn_no_delete ON invoice_irn';
    EXECUTE 'CREATE TRIGGER invoice_irn_no_delete BEFORE DELETE ON invoice_irn
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

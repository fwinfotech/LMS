# Feature Specification: GST-Compliant Invoicing — Tax Split, Gap-Free Numbering, Credit Notes & E-Invoicing/IRN

**Feature Branch**: `024-gst-invoicing`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Extend feature 015 billing so India-resident organizations receive GST-compliant tax invoices: CGST/SGST/IGST split driven by place-of-supply, gap-free sequential invoice numbering per org/financial-year, credit notes, and an e-invoicing/IRN adapter (mock).

## Overview

Feature 015 issues an immutable `Invoice` with a single flat tax line (a documented 18% GST simplification — `invoice-issuer.service.ts:41-43`) and a non-gap-safe number (`INV-<year>-<count+1>`, `invoice-issuer.service.ts:126`). For an India-registered customer (a therapy practice, a law firm, a training provider) this is not a compliant **tax invoice**: GST law requires the tax to be split into **CGST + SGST** for an **intra-state** supply and **IGST** for an **inter-state** supply (decided by the **place of supply** vs the supplier's state), requires a **gap-free, sequential** invoice series per financial year, requires **credit notes** for post-issue adjustments (the invoice itself never changes), and — above a turnover threshold — requires an **e-invoice** with an **IRN** (Invoice Reference Number) obtained from the IRP.

This feature makes invoicing **GST-compliant** without reshaping the billing module: it extends the existing `InvoiceIssuer` write path (the single seam every issue flows through), adds a per-org **GST profile** (supplier identity + place of supply), splits tax by place of supply, makes numbering **gap-free per org + financial year**, adds **credit notes** (their own gap-free series, issued against an immutable invoice), and adds an **e-invoicing/IRN port** with a deterministic **mock adapter** (no live IRP call — the Razorpay-mock precedent). Invoices stay **append-only/immutable**; a correction is a **new credit note**, never an edit.

The guiding principles are the same as 015: **money-sensitive immutability** (an issued invoice/credit note is a byte-stable financial record — Article XIV append-only), **server-authoritative issuance** (numbering + tax are computed server-side inside the issuing transaction; clients never supply a number or a tax amount), **idempotency** (gap-free sequencing via a transactional counter + natural-key uniqueness; IRN generation is idempotent per invoice), **tenant isolation** (every invoice/credit note/sequence/profile is org-scoped), **default-deny authorization** (writes are Owner-only `billing:manage`; reads are `billing:read`), **boundary validation** (the GST profile + credit-note inputs are class-validator-validated; GSTIN + 2-digit state codes are format-checked), and **tamper-evident audit** (issuance, credit notes, IRN generation, and profile changes each emit a `BILLING_ACTIONS` event through the unchanged 009 recorder).

### Scope

- **Per-org GST profile** — supplier legal name + GSTIN + 2-digit state code, optional customer GSTIN, and the **place-of-supply state code** (defaults to the supplier state for B2C/unregistered). Set/edited by the Owner (`billing:manage`); read by `billing:read`. The values are **snapshotted onto each invoice at issue time** (the profile is mutable; the invoice copy is immutable).
- **Place-of-supply tax split** — at issue, the supplier state vs place-of-supply state decides **intra-state (CGST + SGST, each = rate/2)** or **inter-state (IGST = rate)**. Per-line and per-invoice CGST/SGST/IGST are stored; the line tax sums **exactly** to the invoice tax (the TAX-TOTALS-RECONCILE invariant; round-per-line then sum).
- **Gap-free sequential numbering per org + financial year** — a transactional `InvoiceSequence` counter keyed `(org, series, financial-year)` replaces the racy global count. Numbers are contiguous (`INV/FY2026-27/000001`, `000002`, …) with **no gaps, no duplicates**; each org and each financial year has its own series; financial year = Apr 1–Mar 31 (Asia/Kolkata).
- **Credit notes** — issued against an **existing immutable invoice** (the invoice is never mutated). A credit note has its own gap-free `CRN/FY…/000001` series, mirrors the source invoice's tax split, and is itself append-only once issued.
- **E-invoicing / IRN (mock adapter)** — an `EInvoicePort` with a deterministic `MockEInvoiceAdapter` (no network, no vendor SDK — the `MockRazorpayAdapter` precedent) stamps an **IRN + ack number + signed QR payload** onto a separate `InvoiceIrn` row (one per invoice; idempotent re-generation). Live IRP is a later operational swap with no interface change.
- **Every change audited** — invoice issuance, credit-note issuance, IRN generation, and GST-profile changes each write a typed `BILLING_ACTIONS` event to the 009 hash-chained log in the same transaction. Payloads are PII-free (numbers, state codes, minor totals — never a GSTIN in a redaction-forbidden field).

### Out of Scope (explicit follow-ups — never silently dropped)

- A generated **PDF / printable** invoice or credit-note document (this feature stores the structured fields + IRN/QR; rendering is a later UI/doc task).
- **HSN/SAC codes** per line, **reverse-charge**, **export / zero-rated / SEZ**, and **composition-scheme** handling.
- **Multi-currency** (INR only, per the existing `currency` default).
- **GSTR-1 / GSTR-3B export** and reconciliation reports (depends on 018 analytics surfaces).
- **IRN cancellation** within the 24h window (the model carries a `CANCELLED` status slot for a later task; this feature only generates).

## Success Criteria

- **SC-001** An invoice issued for an intra-state supply has `cgstMinor + sgstMinor == taxAmountMinor`, `igstMinor == 0`; an inter-state supply has `igstMinor == taxAmountMinor`, `cgstMinor == sgstMinor == 0`. (TAX-TOTALS-RECONCILE)
- **SC-002** The sum of per-line CGST/SGST/IGST equals the invoice CGST/SGST/IGST exactly. (TAX-TOTALS-RECONCILE)
- **SC-003** Issuing N invoices for one org in one financial year yields contiguous numbers with no gap and no duplicate; separate orgs and separate FYs have independent series. (SEQUENTIAL-NO-GAPS)
- **SC-004** A raw UPDATE/DELETE on an issued invoice, credit note, or IRN row is refused by the database. A credit note credits an invoice without mutating it. (INVOICE-IMMUTABLE)
- **SC-005** IRN generation is idempotent (re-POST returns the same IRN, one row) and deterministic in mock mode. (no network)
- **SC-006** An org cannot read/credit/IRN another org's invoice (404). (TENANT-ISOLATED)
- **SC-007** Issuance, credit notes, IRN generation, and profile changes each appear in the 009 hash-chained audit log. (AUDIT-COMPLETE)
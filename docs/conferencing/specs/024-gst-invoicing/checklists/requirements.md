# Specification Quality Checklist: GST-Compliant Invoicing — Tax Split, Gap-Free Numbering, Credit Notes & E-Invoicing/IRN

**Purpose**: Validate specification completeness/quality AND record that each success criterion is shipped + proven by a named safety-invariant test (reverse documentation — feature 024 is built + merged).
**Created**: 2026-06-20
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All success criteria have clear acceptance criteria
- [x] User scenarios cover primary flows (set GST profile → issue split invoice → credit note → IRN)
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

---

## Success Criteria → shipped status + proving test

Every SC is **DONE / shipped**. Each maps to a loudly-named safety-invariant test (the file the orchestrator can re-run to re-prove it).

| SC | Requirement (abbreviated) | Status | Proving test (invariant) |
| --- | --- | --- | --- |
| **SC-001** | Intra-state ⇒ `cgst + sgst == taxAmount`, `igst == 0`; inter-state ⇒ `igst == taxAmount`, `cgst == sgst == 0` (TAX-TOTALS-RECONCILE) | ✅ DONE | [`billing-gst-tax-split.spec.ts`](../../../apps/api/test/billing-gst-tax-split.spec.ts) — *"INTRA-state: rate splits into CGST + SGST halves, IGST=0"*, *"INTER-state: full rate is IGST"*, + the issuer wiring tests *"INTRA-state profile … line sum reconciles"* / *"INTER-state profile … IGST==taxAmount"* |
| **SC-002** | Sum of per-line CGST/SGST/IGST == invoice CGST/SGST/IGST exactly (round-then-sum) | ✅ DONE | [`billing-gst-tax-split.spec.ts`](../../../apps/api/test/billing-gst-tax-split.spec.ts) — *"round-then-sum: sum(line tax) == invoice tax across many odd-paise lines"* (the pure `InvoiceTaxCalculator`) |
| **SC-003** | N issues for one org/FY → contiguous, no gap, no duplicate; orgs + FYs independent (SEQUENTIAL-NO-GAPS) | ✅ DONE | [`billing-invoice-sequence.spec.ts`](../../../apps/api/test/billing-invoice-sequence.spec.ts) — *"N issues … contiguous 000001..00000N"*, *"separate orgs have INDEPENDENT series"*, *"separate financial years … INDEPENDENT"*, *"INV and CRN series are independent"*, *"concurrent issuance does not skip or duplicate"* |
| **SC-004** | Raw UPDATE/DELETE on an issued invoice / credit note / IRN refused by the DB; a credit note credits without mutating (INVOICE-IMMUTABLE) | ✅ DONE | [`billing-invoice-immutable.spec.ts`](../../../apps/api/test/billing-invoice-immutable.spec.ts) — *"raw UPDATE/DELETE on an ISSUED invoice … refused by the DB trigger"*, *"… on a CreditNote …"*, *"… on an InvoiceIrn …"*, *"a credit note credits the invoice WITHOUT mutating the source"* |
| **SC-005** | IRN generation idempotent (re-POST same IRN, one row) + deterministic in mock mode, no network | ✅ DONE | [`billing-einvoice.spec.ts`](../../../apps/api/test/billing-einvoice.spec.ts) — *"a re-POST is idempotent: SAME IRN, ONE row, ONE audit event"*, *"the IRN is DETERMINISTic in mock mode"* |
| **SC-006** | An org cannot read/credit/IRN another org's invoice (404) (TENANT-ISOLATED) | ✅ DONE | [`billing-credit-notes.spec.ts`](../../../apps/api/test/billing-credit-notes.spec.ts) — *"another org cannot credit … (404)"* / *"… cannot read this org's credit note (404)"*; [`billing-einvoice.spec.ts`](../../../apps/api/test/billing-einvoice.spec.ts) — *"another org cannot generate an IRN … (404)"*; backstopped by [`billing-tenant-isolation.spec.ts`](../../../apps/api/test/billing-tenant-isolation.spec.ts) + the cross-cutting `ISOLATION_MATRIX` |
| **SC-007** | Issuance, credit notes, IRN generation, profile changes all appear in the 009 hash-chained audit log (AUDIT-COMPLETE) | ✅ DONE | [`billing-audit-completeness.spec.ts`](../../../apps/api/test/billing-audit-completeness.spec.ts) — *"feature 024: invoice.issued / billing.gst_profile_set / creditnote.issued / invoice.einvoice_generated all land in the audit log"* |

## Edge / negative cases → shipped status

| Case | Status | Where |
| --- | --- | --- |
| No GST profile ⇒ flat-tax fallback (zero CGST/SGST/IGST, pre-024 behavior) | ✅ DONE | `billing-gst-tax-split.spec.ts` *"no GST profile → flat fallback … pre-024 behavior preserved"*; `InvoiceIssuer` fallback branch |
| FY boundary computed in Asia/Kolkata, not UTC | ✅ DONE | `billing-gst-tax-split.spec.ts` *"the IST boundary is NOT the UTC boundary (the bug it replaces)"* (`toFinancialYear`) |
| Credit note with no lines | ✅ DONE | `billing-credit-notes.spec.ts` *"a credit note with no lines is a 422 (CREDIT_NOTE_NO_LINES)"* + DTO `ArrayMinSize(1)` |
| Malformed GSTIN / state code rejected at the boundary | ✅ DONE | `SetGstProfileDto` GSTIN regex + 2-digit `STATE_CODE_REGEX` under the global ValidationPipe |
| IRN POST while `EINVOICE_ENABLED=false` | ✅ DONE | `EInvoiceService.generate` → 422 `EINVOICE_DISABLED` |
| Non-Owner write (`billing:read` only) | ✅ DONE | `billing:manage` (Owner-only) on every write; `billing-authorization-matrix.spec.ts` |

## Notes

### Validation record (Session 2026-06-20, reverse-documentation)

All checklist items pass; all seven success criteria are shipped + merged. Evidence per group:

**Content Quality** — The spec is behavior-only. The mechanism nouns it names — the `InvoiceIssuer` write seam, the `EInvoicePort` / `MockEInvoiceAdapter`, the `InvoiceSequence` counter, the `BillingGstProfile`, the 009 hash-chained audit log — are **build-order ownership/seam references** (which seam this feature extends, which mock adapter stands in for the live IRP, which store it audits through), the same convention as 015/019, not a language/framework/route-shape choice. The GST split (CGST/SGST/IGST by place of supply), gap-free per-FY numbering, credit notes, and IRN are stated as the **regulatory behavior** the feature must exhibit, not a chosen library.

**Requirement Completeness** — No `NEEDS CLARIFICATION` remains. Each SC states an observable, testable outcome with a named invariant (TAX-TOTALS-RECONCILE / SEQUENTIAL-NO-GAPS / INVOICE-IMMUTABLE / TENANT-ISOLATED / AUDIT-COMPLETE). Scope is bounded: explicit Out-of-Scope excludes the PDF/printable document, HSN/SAC + reverse-charge + export/SEZ/zero-rated + composition scheme, multi-currency (INR only — multi-currency arrived later in 040), GSTR-1/3B export, and IRN cancellation within the 24h window (the `status` `CANCELLED` slot exists for that later task). Dependencies/assumptions identify the 015 billing module it extends, the 009 audit recorder it emits through, and the mock-IRP no-live posture.

**Feature Readiness** — Each SC maps to at least one loudly-named test (table above), all green in the merged build. The primary flow (set GST profile → server-issued split invoice → credit note → IRN) is exercised end-to-end across `billing-gst-tax-split`, `billing-credit-notes`, `billing-einvoice`, and `billing-audit-completeness`. No implementation detail leaks into the SCs (seam/port references only).

**Discrepancy note** — `spec.md` defines success via **Success Criteria (SC-001…SC-007)**, not a numbered FR list; this checklist maps the SCs (the feature's testable requirements) accordingly. The `CREDIT_NOTE_NO_LINES` 422 is shipped as a defensive service-layer guard in addition to the DTO `ArrayMinSize(1)` (which itself yields a 400 at the boundary) — both paths reject an empty credit note.

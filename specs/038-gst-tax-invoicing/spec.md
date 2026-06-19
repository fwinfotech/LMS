# Feature Specification: GST Tax & Compliant Invoicing

**Feature ID:** `038-gst-tax-invoicing`
**Status:** Draft
**Inputs:** `speckit-prompts/038-gst-tax-invoicing/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Compute Indian Goods & Services Tax on every billed amount and hand each buyer a legally-compliant tax
invoice — splitting the tax into central/state or integrated components by where the supply happens,
naming both the seller and (when given) the customer tax identifier, classifying every line with its
HSN/SAC code, numbering invoices in a gap-free series, and producing the invoice as a downloadable
document — so that a paid-learning platform can sell to Indian buyers and charge, record, and document
tax correctly.

> **Context (why this slice exists):** this extends **029 (billing & payments)**, which records only an
> `amount` and a `currency` on each invoice, treats those amounts as **tax-inclusive at the recorded
> price**, and explicitly defers tax — 029's **FR-018** ("apply applicable tax … reflect it on
> invoices") is marked *inferred/deferred* (the tax regime it left open is resolved here as the **India
> GST regime**), and the built `BillingInvoice` carries no tax, GSTIN, or HSN/SAC fields. This slice
> closes that gap
> for the India market: it adds the GST computation, the seller/customer tax identifiers, the line-level
> classification, the compliant numbering and document, and the credit-note path for refunds. It reuses
> the **asynchronous document-generation** pattern envisioned for **020 (certificates)** (a branded
> downloadable document produced off the request path by a worker — deferred there, applied here for the
> invoice PDF). It does not change how money is settled; it observes 029's settlement and refund events.

## Clarifications

### Session 2026-06-20

- Q: Where is the buyer's place-of-supply taken from, and what is charged when it is unknown? → A: Place-of-supply is resolved in priority order — the buyer's supplied **GSTIN state code** (if a buyer GSTIN is given), else an explicit **place-of-supply / billing state** captured at purchase, else the buyer organization's registered state; when none can be determined, finalization MUST **fail closed** (block invoice finalization and surface an "unknown place-of-supply" reason) rather than guess a state (money/compliance correctness over silent default).
- Q: Is the HSN/SAC code set per product by the seller, or a single platform default? → A: **Per-product, seller-configurable, falling back to a platform default** SAC for online educational services (`999293`); the seller may override per product, and the resolved code is recorded on the line at finalization (configurable-with-sensible-default).
- Q: Does the invoice-number series reset at the Indian financial-year boundary, and what is the naming convention? → A: Yes — each series is **bounded to the Indian financial year (1 April–31 March)** and resets to 1 at the boundary; the human-readable number follows a configurable template defaulting to `{PREFIX}/{FY}/{NNNNNN}` (e.g. `INV/2026-27/000123`), with separate prefixes for tax invoices (`INV`) and credit notes (`CRN`), all per-organization (FY-bounded gap-free series is the standard GST-audit convention).
- Q: When the seller is unregistered/exempt, should the document be a "Bill of Supply", and is reverse-charge in scope at launch? → A: Yes — an unregistered/exempt/below-threshold seller produces a document **headed "Bill of Supply"** carrying no GST split; **reverse-charge supply is OUT of scope at launch** (every in-scope supply is forward-charge), and a flag reserving reverse-charge is deferred to a later slice.
- Q: What GST rate authority applies to online educational courses? → A: The rate is **seller-configurable per product** (no platform-imposed rate), defaulting to the standard **18%** applicable to online educational services that are not statutorily exempt; sellers who are exempt configure 0%/exempt classification (configurable-with-sensible-default; rate authority stays with the seller who knows their exemption status).
- Q: Does an inclusive-price reversal use the per-line effective rate to back-compute the taxable base? → A: Yes — for a tax-inclusive line the taxable base is back-computed as `amount ÷ (1 + rate)` and the tax as the remainder, rounded to the currency's minor unit, so the buyer's recorded total is unchanged (consistent with FR-007/FR-008 and 029's tax-inclusive amounts).

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an Indian buyer (a learner, or an organization administrator buying on behalf of
  learners), I want a correct tax invoice the moment my purchase is paid, so that I have a legally valid
  document showing exactly what tax I was charged and how it was split.
  - Acceptance (Given/When/Then):
    - **Given** my purchase is settled and the seller is tax-registered, **When** the invoice is
      finalized, **Then** a tax invoice is produced for me showing the taxable value, the GST rate, the
      tax split, the totals, the seller and (if I supplied one) my own tax identifier, an HSN/SAC code
      per line, and a unique invoice number and date.
    - **Given** the seller's state and my place-of-supply are the same (an intra-state supply), **When**
      tax is computed, **Then** the tax is split into equal central and state halves, and their sum
      equals the integrated amount that an inter-state supply would have charged.
    - **Given** the seller's state and my place-of-supply differ (an inter-state supply), **When** tax is
      computed, **Then** a single integrated tax amount is charged and no central/state split appears.
    - **Given** an amount that 029 already recorded as tax-inclusive, **When** the invoice is taxed,
      **Then** the taxable base is back-computed from that amount and the total billed to me does **not**
      change (no double-charge).

- **P2:** As an organization administrator (the seller), I want to configure my tax registration, the
  rate and classification for what I sell, and how prices are interpreted, so that invoices come out
  correct and compliant for my organization without per-sale intervention.
  - Acceptance (Given/When/Then):
    - **Given** I am authorized, **When** I record my organization's tax identifier and its registered
      state, **Then** every invoice my organization issues names that identifier and uses that state to
      decide the supply type — scoped only to my organization.
    - **Given** I am authorized, **When** I set the GST rate and HSN/SAC code for a product and declare
      whether its price is tax-inclusive or tax-exclusive, **Then** subsequent invoices for that product
      apply that rate and classification and interpret the price accordingly.
    - **Given** an unauthorized person, **When** they attempt to change tax configuration, **Then** the
      attempt is refused.

- **P3:** As the seller, I want every invoice numbered in a continuous, gap-free series and a refund to
  produce a proper credit note, so that my records survive a tax audit.
  - Acceptance (Given/When/Then):
    - **Given** several invoices are finalized in my organization in the same period, **When** they are
      numbered, **Then** the numbers form a continuous sequence within the named series for that period
      with no gaps and no duplicates, even under concurrent finalization.
    - **Given** a settled purchase is later refunded, **When** the refund is recorded, **Then** a credit
      note is produced that references the original invoice, reverses the corresponding tax (with the
      same central/state or integrated split), and carries its own sequential credit-note number.

- **P4:** As a buyer or seller, I want the finished tax invoice and credit note as a downloadable
  document, so that I can store, print, or forward it.
  - Acceptance (Given/When/Then):
    - **Given** a finalized invoice, **When** its document is requested, **Then** it is prepared away from
      the request path and, once ready, can be downloaded showing all required tax-invoice details, with
      money and tax presented in the locale-correct Indian-currency format.
    - **Given** the document is not yet ready, **When** it is requested, **Then** the requester is told it
      is being prepared rather than receiving an error, and a later request returns the finished document.

## Functional requirements

- **FR-001:** The system MUST compute Indian GST on the taxable value of each invoice line using the rate
  configured for that product/supply, and MUST record the taxable value, the rate, and the computed tax
  per line and in total. The GST rate MUST be **seller-configurable per product** (the seller, who knows
  its own exemption status, owns rate authority); when unset it MUST default to **18%**, the standard rate
  applicable to non-exempt online educational services, and an exempt seller MUST be able to configure a
  0%/exempt classification.
- **FR-002:** The system MUST determine the supply type from the seller's registered state and the
  buyer's place-of-supply: an **intra-state** supply MUST split the tax into equal central (CGST) and
  state (SGST) components; an **inter-state** supply MUST charge a single integrated (IGST) component;
  and for the same line the two methods MUST yield the same total tax.
- **FR-003:** The system MUST derive the place-of-supply from the buyer, resolved in priority order: (1)
  the state encoded in the buyer's supplied GSTIN when present, (2) an explicit place-of-supply / billing
  state captured at purchase, (3) the buyer organization's registered state. When none of these yields a
  determinate state, the system MUST **fail closed** — block finalization of that invoice and surface an
  "unknown place-of-supply" reason — rather than defaulting to the seller's state or guessing.
- **FR-004:** The system MUST capture and store the seller's tax registration identifier (GSTIN) and its
  registered state per organization, and MUST name that identifier on every invoice that organization
  issues.
- **FR-005:** The system MUST allow an optional buyer tax identifier (GSTIN) to be supplied and, when
  present, MUST show it on the invoice; when absent the invoice MUST still be valid for an unregistered
  buyer.
- **FR-006:** The system MUST classify every invoice line with an HSN/SAC code and MUST show that code on
  the document. The code MUST be **seller-configurable per product**, falling back to a platform default
  SAC for online educational services (`999293`) when the seller has not set one; the resolved code MUST be
  captured on the line at finalization so it remains correct even if the product's classification changes
  later.
- **FR-007:** The system MUST support both **tax-inclusive** and **tax-exclusive** prices: for an inclusive
  price the taxable base MUST be back-computed from the recorded amount so the buyer's total is unchanged;
  for an exclusive price the tax MUST be added on top of the recorded amount.
- **FR-008:** Because 029 records existing amounts as tax-inclusive, the system MUST default to
  interpreting an unconfigured price as tax-inclusive, so that introducing tax computation never increases
  what an existing buyer is billed.
- **FR-009:** The system MUST assign each finalized tax invoice a number that is unique within a named
  series for the issuing organization, forms a continuous gap-free sequence within its period, and is
  never reused — even when several invoices are finalized at the same instant. Each series MUST be bounded
  to the **Indian financial year (1 April–31 March)** and MUST reset its counter to 1 at the financial-year
  boundary. The human-readable number MUST follow a per-organization configurable template defaulting to
  `{PREFIX}/{FY}/{NNNNNN}` (e.g. `INV/2026-27/000123`), with distinct prefixes for tax invoices (default
  `INV`) and credit notes (default `CRN`).
- **FR-010:** The system MUST record an invoice date for each finalized invoice and MUST present the
  document in the locale-correct Indian-currency format supplied by the localization capability.
- **FR-011:** The system MUST produce the finalized tax invoice as a downloadable document prepared away
  from the request path, and MUST tell a requester that the document is being prepared until it is ready,
  rather than failing; preparation MUST be safe to retry and MUST produce one document per invoice.
- **FR-012:** The document MUST carry every detail a compliant Indian tax invoice requires: the heading
  identifying it as a tax invoice, the seller's name and tax identifier and state, the buyer's details
  (and tax identifier when supplied), the invoice number and date, each line with its HSN/SAC code,
  taxable value, rate and tax, the central/state or integrated split, and the total tax and grand total.
- **FR-013:** The system MUST produce a credit note when a settled purchase is refunded, referencing the
  original invoice, reversing the same tax components and split, and numbered in its own gap-free
  sequential series; the credit note MUST likewise be available as a downloadable document.
- **FR-014:** The system MUST observe billing's settlement and refund events (029) as the trigger to
  finalize an invoice's tax and to raise a credit note, rather than being called inline by the payment
  path, and MUST act on each such event exactly once (a re-delivered event produces no duplicate invoice,
  number, or credit note).
- **FR-015:** The system MUST scope every tax configuration, tax invoice, invoice-number series, and
  credit note to exactly one organization, and MUST never read, number, or document another
  organization's billing data.
- **FR-016:** The system MUST restrict setting tax registration, rates, classifications, and price-mode
  to authorized administrators; a buyer may only supply their own buyer tax identifier and download
  documents for their own purchases.
- **FR-017:** The system MUST record finalizing a tax invoice and issuing a credit note as sensitive,
  reviewable actions in the append-only trail, capturing the actor, time, invoice/credit-note number, and
  the tax amounts.
- **FR-018:** When the seller is not tax-registered, exempt, or below the registration threshold, the
  system MUST still produce a buyer-facing document for the purchase, headed **"Bill of Supply"** (not
  "Tax Invoice"), carrying no GST and no central/state or integrated split, drawn from its own gap-free
  per-organization series. **Reverse-charge supply is out of scope at launch** — every in-scope supply is
  treated as forward-charge (seller-collected) — and the document MUST NOT assert a reverse-charge
  liability.
- **FR-019:** A finalized tax invoice's tax amounts, number, and date MUST be immutable once issued;
  corrections MUST flow only through a credit note (and, where applicable, a fresh invoice), never by
  editing an issued invoice.

## Key entities (plain-language business concepts)

- **Seller tax profile:** an organization's tax registration — its tax identifier (GSTIN), registered
  state, and registration status (registered / exempt / unregistered); one per organization; decides the
  seller side of every invoice and whether a tax invoice or a bill of supply is produced.
- **Tax rule (product tax config):** the GST rate, HSN/SAC classification, and price-mode
  (tax-inclusive or tax-exclusive) that apply when a given product/course is sold; belongs to one
  organization; falls back to the platform default when unset.
- **Place-of-supply:** the buyer-derived location that, compared against the seller's registered state,
  decides whether a supply is intra-state (central+state split) or inter-state (integrated).
- **Tax invoice:** the finalized, immutable tax document for one settled purchase — its number (from a
  series), date, seller and buyer details with tax identifiers, one or more lines each with HSN/SAC,
  taxable value, rate and tax, the central/state or integrated split, and the totals; belongs to one
  organization and one buyer; derived from a 029 invoice once paid.
- **Invoice number series:** a named, per-organization, period-bounded counter that yields gap-free,
  non-reused sequential numbers for tax invoices (and a parallel series for credit notes).
- **Credit note:** the tax-reversing document raised when a purchase is refunded — its own sequential
  number, a reference to the original tax invoice, and the reversed tax components and split.
- **Invoice document:** the downloadable rendering of a tax invoice or credit note, prepared off the
  request path, presenting all legally-required fields in locale-correct Indian-currency format.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** 100% of finalized tax invoices show a taxable value, a rate, the tax split, a per-line
  classification code, both required totals, and the seller's tax identifier; across the test suite 0
  finalized invoices are missing any legally-required field.
- **SC-002:** For every taxed line, the same-state split (two equal halves) and the cross-state single
  amount sum to an identical total tax — 0 discrepancies across the test suite.
- **SC-003:** Introducing tax on an amount previously recorded as tax-inclusive changes the buyer's grand
  total by 0 — no existing buyer is billed more by the addition of tax computation.
- **SC-004:** Invoice numbers within a series and period are continuous and unique — across the test
  suite there are 0 gaps and 0 duplicate numbers, including under concurrent finalization.
- **SC-005:** Every refunded purchase yields exactly 1 credit note that references its original invoice
  and reverses the same tax split; 0 refunds leave the tax unreversed.
- **SC-006:** A requested invoice document becomes available without ever returning an error while it is
  being prepared, and exactly 1 document is produced per invoice regardless of how many times preparation
  is triggered.
- **SC-007:** 0 tax configurations, invoices, number series, or credit notes are ever read, numbered, or
  documented across organizations.
- **SC-008:** 0 issued tax invoices have their tax amounts, number, or date altered after issuance; every
  correction is traceable to a credit note.
- **SC-009:** 100% of attempts to change tax registration, rates, or classification by someone without
  administrator authority are refused.

## Assumptions

- Assumes feature **029 (billing & payments)** is delivered (provides the paid invoice with its amount
  and currency, the buyer, the settlement that signals a purchase is payable-with-tax, and the refund this
  feature reverses via a credit note). 029 records amounts as **tax-inclusive** and defers tax (FR-018),
  so this slice supplies the tax layer over 029's existing invoices without re-pricing them.
- Assumes feature **006 (tenancy & organizations)** is delivered (the organization every tax profile,
  invoice, series, and credit note is scoped to, and the seller's registered state).
- Assumes feature **008 (auth, identity & authorization)** is delivered (administrator authority to set
  tax registration/rates/classification; buyer scoping for document download).
- Assumes feature **007 (internationalization & localization)** is delivered (locale-correct Indian-rupee
  money and tax formatting; INR default per 029 FR-013).
- Assumes features **003 (jobs & events foundation)** and **025 (audit)** are delivered (the outbox this
  feature observes for settlement/refund events and uses to run document generation off the request path,
  and the append-only trail for finalize/credit-note actions). The **asynchronous downloadable-document**
  pattern follows the one envisioned but deferred in **020 (certificates)**.
- The MVP targets the **India GST regime only** in a single currency (INR); other tax regimes are out of
  scope. The clarify pass (see **Clarifications**) resolved the previously-open points: the GST rate is
  seller-configurable per product defaulting to 18% for non-exempt online educational services;
  place-of-supply resolves from buyer GSTIN state → captured billing state → buyer-org state and fails
  closed when unknown; the HSN/SAC code is seller-configurable per product defaulting to SAC `999293`;
  invoice-number series are bounded to and reset at the Indian financial year (1 April–31 March) using a
  configurable `{PREFIX}/{FY}/{NNNNNN}` template; an unregistered/exempt seller issues a "Bill of Supply"
  and reverse-charge supply is out of scope at launch. None of these blocks the core compute-tax → number
  → document → credit-note flow.

**Implements** BILLING-GST; **satisfies** Articles IV, IX, X, XV (also II, V, VII, XIV as inherited).

---

## Definition of Done (inherited by every feature — Lumen constitution)

Every feature, in addition to its own acceptance scenarios, is **not done** until:

- **Tests (Art. XX):** every code task ships with a test; unit + integration + contract pass; any safety
  invariant it touches is covered by `test:invariants:gate`.
- **Contract-first (Art. XI):** new/changed routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- **Strict TS (Art. XVII):** compiles clean under strict mode, no `any`.
- **Clean/Hexagonal (Art. XII) & use-case purity (Art. III):** rules in the domain; thin controllers;
  infra behind ports; use cases free of HTTP/SQL/Redis.
- **Multi-tenancy (Art. IV):** tenant-scoped data carries `tenant_id`, filtered by tenant, no cross-tenant path.
- **Security & authz (Art. V):** resource-scoped authorization in the application layer; rate-limited where
  public; no secrets/PII in logs.
- **Privacy/consent (Art. VI):** personal-data flows consent-gated; data-subject rights honored; erasure
  via crypto-shred (never deletes audit).
- **Async/events (Art. VII, XIV):** jobs idempotent + retry-safe with DLQ; state changes via outbox; one
  subscriber owns each event.
- **API semantics (Art. X):** machine-readable error codes + correlation IDs; `Idempotency-Key` on
  non-idempotent POSTs; pagination/filter/sort; `/v1`.
- **Frontend (Art. XIX) & a11y/design-system (Art. XVI):** UI consumes `@repo/api-client` +
  `@repo/design-tokens`/`ui-*`; TanStack Query owns server state; WCAG 2.1 AA; light/dark;
  `prefers-reduced-motion`; localized (Art. XV), timezone-correct, INR-aware.
- **Observability (Art. XIII):** traces/logs/metrics with correlation IDs.
- **Audit (Art. II/IX):** sensitive actions write append-only, hash-chained `AuditRecord`s.
- **Gates green:** `pnpm turbo run typecheck lint build && pnpm turbo run test:integration &&
  pnpm test:invariants:gate` and `ci.yml` pass.

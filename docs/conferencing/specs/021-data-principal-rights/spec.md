# Feature 021 — Data-Principal Rights-Request Portal (DPDP)

## Summary
An org-admin lifecycle for the four DPDP data-principal rights — ACCESS, CORRECTION, ERASURE, WITHDRAWAL — captured as a `DataPrincipalRightsRequest` that moves RECEIVED → IDENTITY_VERIFIED → FULFILLED | REJECTED. An `IdentityVerificationPort` (mock auto-verify adapter, extensible) MUST gate fulfilment (no fulfilment without verified identity). The platform sets a server-authoritative SLA `dueAt` on receipt and an idempotent overdue sweeper surfaces breaches. Every transition is recorded append-only and audited. ERASURE fulfilment runs the shipped Feature 020 erasure engine; the request row itself is never erased (it survives as a pseudonymous compliance reference).

Builds ON Feature 020 (Subject-Data Erasure Engine, shipped) and Feature 012 (Consent admin RBAC + audit). Reuses the consent:read / consent:manage permissions — no new permission.

## User stories
- US1 (Receive a request): An Owner/Admin records a data-principal rights request (type + pseudonymous subject + optional PII-minimized contact hint + reason). The platform assigns a server-authoritative SLA deadline and the request enters RECEIVED. [P1]
- US2 (Verify identity before acting): The platform refuses any fulfilment until the requester's identity is verified through the IdentityVerificationPort; verification flips RECEIVED → IDENTITY_VERIFIED. [P1, safety]
- US3 (Fulfil a verified request): An Owner/Admin fulfils a verified request. ERASURE invokes the Feature 020 engine (pseudonymizes PII, retains append-only audit/consent as pseudonymous refs). ACCESS/CORRECTION/WITHDRAWAL are recorded fulfilments in this slice. The request moves to FULFILLED. [P1]
- US4 (Reject with a reason): An Owner/Admin rejects a non-terminal request with a PII-free reason; the request moves to REJECTED. [P2]
- US5 (Track SLA / overdue): The platform flags requests whose deadline passed while still open, exactly once, as a compliance signal (never auto-acting). [P2]
- US6 (Evidence): Owner/Admin/Auditor list and inspect requests + their append-only transition trail; the trail and audit are tamper-evident. [P2]

## Functional requirements
- FR-001 A request carries requestType ∈ {ACCESS, CORRECTION, ERASURE, WITHDRAWAL}, a subjectType ∈ {ACCOUNT, GUEST} with the matching id, a derived pseudonymous subjectKey (`acct:<id>` | `guest:<id>`), an optional PII-minimized contact hint, an optional PII-free reason.
- FR-002 On receipt the server sets dueAt = createdAt + RIGHTS_REQUEST_SLA_DAYS (server-authoritative; the client cannot set it) and status RECEIVED, and writes the initial transition.
- FR-003 Fulfilment is DEFAULT-DENIED unless status === IDENTITY_VERIFIED (NO-FULFIL-BEFORE-VERIFY). Otherwise 409 RIGHTS_REQUEST_NOT_VERIFIED.
- FR-004 Identity verification routes through IdentityVerificationPort (mock auto-verify adapter ships; extensible to KYC/email-OTP). The method label is recorded.
- FR-005 ERASURE fulfilment runs the Feature 020 ErasureOrchestratorService keyed by the rights-request id; the resulting executionId is stored. A re-fulfil replays idempotently and runs nothing twice.
- FR-006 Status transitions are idempotent (a re-verify / re-fulfil / re-reject is a no-op via the natural-key guard) and recorded append-only.
- FR-007 Every transition emits an audit event (rights_request.received | identity_verified | fulfilled | rejected | overdue). Payloads are PII-free (facts/ids/method/reason only — never names/emails).
- FR-008 An overdue sweeper flags open past-due requests exactly once with a SYSTEM audit event; it never auto-rejects or auto-fulfils.
- FR-009 All admin routes are tenant-scoped and default-deny: consent:read for reads, consent:manage (MFA-gated) for writes. A foreign org/id is 404 (indistinguishable from nonexistent).
- FR-010 The request row + transition ledger survive an ERASURE fulfilment of their own subject (they hold no raw PII — only the pseudonymous subjectKey).

## Success criteria
- SC-001 A fulfil before verify is refused (409) and triggers no erasure execution (proven).
- SC-002 An ERASURE fulfilment produces exactly one erasure_execution keyed by the rights-request id; a re-fulfil produces no second execution.
- SC-003 The transition ledger is UPDATE/DELETE-refused at the DB level.
- SC-004 A foreign org/id → 404; an Auditor can list but cannot verify/fulfil/reject.
- SC-005 An overdue open request is flagged once; a fulfilled/rejected one never.
- SC-006 No audit payload contains subject PII.

## Safety invariants (named loudly in tests)
- NO-FULFIL-BEFORE-VERIFY, APPEND-ONLY, TENANT-ISOLATED, IDEMPOTENT-FULFIL, OVERDUE-EXACTLY-ONCE.

## Out of scope (follow-ups, not dropped)
- Self-service data-principal submission surface (this slice is admin-recorded only).
- Automated CORRECTION mutation + automated WITHDRAWAL through ConsentModule (recorded-transition only here; needs a @Global seam to avoid an import cycle).
- ACCESS export bundle generation (reuse accounts.service.export() shape) — recorded fulfilment only here.
- Admin/web UI surfaces.
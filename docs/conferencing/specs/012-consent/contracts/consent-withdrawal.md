# Contract — Withdrawal & erasure (DPDP data-principal rights)

Withdrawal is a first-class, **immutable**, DPDP-aligned action (US4/C4). Two paths:

1. **Self-service** (the subject) — over the **participant session plane** (`@Public()`,
   the 002 session token in-handler).
2. **Admin-on-behalf** (Owner/Admin acting on a **verified data-principal request**) — over
   the **admin plane** (`consent:manage`), with the acting party recorded **distinctly**
   from the subject + a basis (FR-015/FR-027).

A withdrawal **never erases** the prior acceptance (both stand as history) and **invalidates
consent going forward**. An **erasure** request (distinct from withdrawal) is **recorded**
and **routed** to the retention/erasure execution path (014/010) — this feature does **not**
force-delete artifacts (FR-017/C4/R9).

---

## POST `/session/{meetingId}/consent/withdraw` — self-service withdrawal

**Auth**: the session token (body). **Audit**: `consent.withdrawn`. Creates an **immutable**
`ConsentRecord(decision = WITHDRAW)` for the subject's `(policy, version)`; the prior
`ACCEPT` is **retained** (not erased); the acceptance is **invalidated going forward**
(FR-015).

Request (`WithdrawConsentDto`): `{ sessionToken, policyId, correlationId? }` (the policy,
not a specific version — the withdrawal targets the subject's standing consent for that
logical policy; the record pins the version that was effective when accepted).

Response `200` (`ConsentDecisionResultDto`): `{ recordId, decision: "WITHDRAW", policyId,
version, subjectKey, createdAt }`.

**Effects.**
- **Future joins** requiring that policy are **blocked** until a fresh acceptance
  (FR-015/SC-008).
- **In-progress session** (FR-016/SC-008): consent-gated actions **not yet taken** are now
  **denied** — the recording gate (008) / file gate (010) / template CONSENT step (011) now
  return `BLOCKED` for that subject (a *new* recording cannot start; a *new* consent-gated
  document cannot be exchanged). The participant is **not** retroactively erased from the
  live session. The **host is notified** of the withdrawal via the existing session
  realtime/notification seam (a non-reshaping push — the host may pause/adjourn per
  professional judgment).
- **Re-entry** after a withdrawal requires a **fresh acceptance**.

**Idempotent in effect** (R10): a `WITHDRAW` with no outstanding `ACCEPT` is a recorded
no-op-effect (the response carries the current standing); a duplicate withdrawal does not
double-effect — the **latest** decision for `(subject, version)` governs. (The contract
permits surfacing `409 CONSENT_DECISION_NOT_APPLICABLE` instead of a no-op for a
no-prior-accept withdrawal; the MVP records the no-op-effect and returns the standing — the
chosen behavior is asserted in tests.)

---

## POST `/orgs/{orgId}/consent-policies/{id}/withdrawals` — Admin-on-behalf withdrawal

**Auth**: `consent:manage` (Owner/Admin; MFA-gated). **Audit**: `consent.withdrawn` (actor
= the Admin, subject = the data principal, with `onBehalfBasis`). Records the withdrawal on
a **verified data-principal request** the Admin attests to; the subject's right is exercised
without the Admin being misrecorded as the consenting party (the edge case "An Admin acts on
a data-principal request on someone's behalf").

Request (`AdminWithdrawConsentDto`):

```jsonc
{
  "subjectType": "GUEST",                 // ACCOUNT | GUEST
  "subjectAccountId": null,
  "subjectGuestId": "…",                  // the data principal (one of account/guest)
  "onBehalfBasis": "VERIFIED_DATA_PRINCIPAL_REQUEST",
  "relationship": null,                    // null for an Admin-on-behalf; a label for guardian (V1/V2)
  "correlationId": "…"
}
```

Response `200` (`ConsentDecisionResultDto`). Same forward-invalidation effects as
self-service. The record's `actorAccountId` = the Admin; `subjectGuestId`/`subjectAccountId`
= the data principal; `onBehalfBasis` is recorded (never conflating actor and subject).

---

## POST `/orgs/{orgId}/consent-erasure-requests` — record a data-principal erasure request

**Auth**: `consent:manage` (Owner/Admin). **Audit**: `consent.erasure_requested`. **Records**
an erasure request (distinct from a withdrawal) and **routes** it to the
**`RETENTION_ERASURE_PORT`** seam (a safe-default no-op `RecordOnlyErasureAdapter` until
014/010 own the executor — R9). This feature **does not** delete artifacts; the request and
its routing are the audited acts here (FR-017/SC requirement that erasure is routed, not
executed here).

Request (`ConsentErasureRequestDto`): `{ subjectType, subjectAccountId?, subjectGuestId?,
reason?, correlationId? }`. Response `202` (`ErasureRequestResultDto`): `{ requestId,
subjectKey, routedTo: "retention_erasure_seam", recordedAt }`.

The **record of the request** (and of any withdrawal) is itself **never erased** — it is
evidence the right was exercised (FR-015/FR-017).

---

## Authorization summary

| Action | Who | Plane |
|---|---|---|
| Withdraw own consent | the subject (self-service) | participant session (token) |
| Withdraw on behalf (verified request) | Owner/Admin (`consent:manage`, MFA) | admin |
| Record an erasure request | Owner/Admin (`consent:manage`) | admin |
| (Auditor) view withdrawals/erasure records | Owner/Admin/Auditor (`consent:read`) | admin (read-only) |

A non-Admin attempting an on-behalf withdrawal / erasure request → `403 PERMISSION_DENIED`
(least privilege). An Auditor attempting any of these mutations → `403` (strictly read-only,
SC-007). See [errors.md](./errors.md).

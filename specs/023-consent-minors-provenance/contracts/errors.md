# Contract: Errors — Verifiable Parental Consent + Age-Gating (023)

All errors use the shared envelope (`apps/api/src/common/app.exception.ts`) — `{ statusCode, code, message, correlationId }` — and clients branch on the stable `code`. Codes added/declared by this feature live in `apps/api/src/common/error-codes.ts`; codes reused from 012 are noted.

## Codes

| HTTP | `code` | When | Surface |
|---|---|---|---|
| 403 | `CONSENT_REQUIRED` | The join gate denies a media credential because a required policy's effective version is unaccepted **OR** a declared minor has no VERIFIED guardian for it (default-deny). Records `consent.join_denied`; for the minor case also `consent.minor_consent_blocked`. *(reused 012 code — the participant join surface returns one unified block code regardless of minor-vs-adult cause)* | join gate / mint media token |
| 403 | `CONSENT_GUARDIAN_REQUIRED` | Declared: a minor's consent is blocked until a VERIFIED guardian ceremony exists for the version (default-deny). The gate/evaluator semantics; the participant join surface itself returns the unified `CONSENT_REQUIRED`. | minor gate semantics |
| 409 | `GUARDIAN_VERIFICATION_CONFLICT` | A duplicate active guardian ceremony for `(org, subject, version)` (start, `P2002`); or an attempt to revert a VERIFIED ceremony (complete). | start / complete ceremony |
| 409 | `CONSENT_VERSION_CONFLICT` | The policy has no currently-effective version to verify against (start); or accepting a non-effective/superseded version (extended accept). *(reused 012 code)* | start ceremony / accept |
| 404 | `CONSENT_POLICY_NOT_FOUND` | Unknown/foreign policy id (start), or unknown/foreign guardian-verification id (complete), or a foreign `:orgId` — tenant-indistinguishable from nonexistent. *(reused 012 code)* | ceremony / evidence |
| 404 | `NOT_FOUND` | Foreign `:orgId` on the age-declare upsert (the tenant client scopes the write). | declare age |
| 422 | `VALIDATION_FAILED` | A bad subject discriminator (`subjectAccountId` missing for `ACCOUNT` / `subjectGuestId` missing for `GUEST`), an out-of-enum `ageBand`/`status`, or any `ValidationPipe` rejection (`whitelist` + `forbidNonWhitelisted`). | all 023 writes |
| 403 | `PERMISSION_DENIED` | A non-`consent:manage` actor on a ceremony/declare endpoint, or a non-`consent:read` actor on the evidence view (Auditor is read-only). Recorded `access.denied` via the RBAC guard. | all 023 surfaces |

## Semantics

- **Default-deny.** A declared minor with no VERIFIED guardian is BLOCKED at every gate (join/recording/file/template + `getRequired`) — the evaluator forces `REQUIRED`. A `PENDING` or `REJECTED` ceremony, or a VERIFIED ceremony for a DIFFERENT version, leaves the block in place.
- **Tenant isolation (Article VII).** A foreign `:orgId`/`:id` is **404**, indistinguishable from a nonexistent resource — cross-org minor/guardian data is invisible (SC-005). Same-`subjectKey`-different-org profiles are independent.
- **Idempotency / invalid transitions (Article XII).** Age declaration is an idempotent upsert (no error on re-declare). Ceremony start converges on a duplicate → **409**, never a second row. Ceremony complete is idempotent (same-status no-op) and never silently coerces a VERIFIED-revert → **409**.
- **Tamper-evidence (Article VIII / FR-005).** A direct SQL `UPDATE` reverting a VERIFIED row, clearing its `verifiedAt`, or `DELETE`ing it `RAISE`s at the DB (the `guardian_verification_immutable()` trigger) — surfaced as a database error, never a silent success.
- **No PII in any error / audit.** Error messages and the four `consent.*` audit payloads carry facts/refs/labels only — never a DOB, a name, or the acknowledgment text.

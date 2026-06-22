# Contract: Typed error codes (feature 009)

The global filter renders every `AppException` as the binding envelope:

```json
{ "statusCode": 0, "code": "STRING", "message": "STRING", "correlationId": "STRING", "details": {} }
```

Clients branch on `code`, never on `message` (Article XI). This feature's read/evidence
surface **reuses existing codes** — it introduces **no new error code** (the only new
concept, a detected chain break, is a **200 result** with `intact: false`, not an
error). The reused codes keep their established meaning.

## Reused codes

| Code | Status | Meaning here | FR / spec |
|---|---|---|---|
| `VALIDATION_FAILED` | 400 | A malformed filter/query/param (bad action value, bad ISO date, bad uuid, bad range) — the global `ValidationPipe` (whitelist + forbidNonWhitelisted) rejects it before the handler. No partial read. | Article XVII, FR-018 |
| `PERMISSION_DENIED` | 403 | The caller lacks `audit:read` (a Host/Assistant/Participant hitting any audit surface), **or** an Auditor/anyone attempts a write — but **there is no write route to call**, so this is the non-permitted-role read case. **Recorded** `access.denied` (the 001/008 convention). | Article VI, FR-024; US4-AS6 |
| `NOT_FOUND` | 404 | The event / session ref / chain target is not in the caller's org — **tenant isolation** makes another org's audit data indistinguishable from nonexistent. | Article VII, FR-030; SC-013 |

> No 409 in this surface: the read/evidence endpoints have **no state transition** to
> conflict with. (Append idempotency / 409 invalid-transition semantics live in the
> *emitting* features — e.g. 008's `RECORDING_*` codes — not in the audit reader.)

## 403 vs 404 discipline (Articles VI, VII)

- **403 = authorization / default-deny refusal.** The caller is not *allowed* to read
  the audit surface (no `audit:read`): `PERMISSION_DENIED`. A trust-relevant **denial
  is audited** (`access.denied`). Auditor read-onlyness needs no 403 for writes
  because **no write route exists** (FR-024; the absence of the capability is the
  guarantee).
- **404 = not visible (tenant isolation).** An event id, session ref, or chain in
  another org — or addressed by a viewer of another org — is `NOT_FOUND`,
  indistinguishable from nonexistent (Article VII; the 004–008 pattern). The explorer
  never returns another org's rows (it reads through the tenant client), and the
  single-event / timeline / pack routes 404 a foreign id.

## Redaction is not an error (Article VI, FR-022/FR-023)

A field a viewer's role may not see is **absent/redacted** from a **200** response —
**not** a 403. A support viewer gets the timeline/event/pack with content fields
redacted (default-deny on ambiguous fields); a crafted request for a redacted field
still returns 200 **without** that field. Over-exposing would be the harm; refusing
the whole read would break troubleshooting. (A viewer wholly lacking `audit:read`
gets 403 before redaction is even reached.)

## Tamper detection is a result, not an error (FR-011/FR-027)

`GET …/audit/verify` and the evidence pack return **200** with the verification result
embedded. A detected break is `{ "intact": false, "brokenAtSequence": N, "reason": … }`
— surfaced, recorded (a `system` audit event), and carried with the evidence — **not**
an HTTP error. The integrity status must travel with the evidence (US1-AS6; Edge Case
"Chain break detected during an evidence-pack export").

## Frontend mapping (stack reference)

- `400 VALIDATION_FAILED` → inline form error on the offending filter field (the
  explorer/timeline filters); never a blank page.
- `403 PERMISSION_DENIED` → the audit explorer/timeline/pack surfaces are hidden from
  nav for non-permitted roles; a direct navigation shows "you don't have access".
- `404 NOT_FOUND` → "no such event / session in this organization" (indistinguishable
  from a foreign id — never reveals cross-tenant existence).
- `verification.intact === false` → a prominent, **non-color-only** tamper banner
  (WCAG 2.2 AA, FR-033) on the verify view and on any evidence pack covering the broken
  segment ("integrity check failed at sequence N"); the pack still exports (the status
  is the evidence).

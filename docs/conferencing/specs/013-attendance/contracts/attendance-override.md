# Contract: Host-verified attendance override

A host (or Owner/Admin) overrides a single participant's verdict for a session. The **derived
value is the default**; the override is explicit, attributed, audited, and **preserved across
re-derivation** (R4). The derived segments are never mutated (the override changes only the
verdict). Emits `attendance.overridden` through the 009 recorder (targets `MediaSession`).

## `POST /orgs/:orgId/attendance/:recordId/override`

`@OrgScoped`, `@RequirePermission('attendance:manage')` (Owner/Admin; Host own-scope via the
record's `Meeting.hostAccountId`). Auditor never holds `attendance:manage` → denied.

**Path**: `orgId` (uuid), `recordId` (uuid — the `AttendanceRecord`).

**Request body** (`OverrideAttendanceDto`):
```jsonc
{
  "verdict": "PRESENT",            // required: PRESENT | PARTIAL | ABSENT
  "reason": "attended by phone audio after a media glitch",  // optional
  "correlationId": "c-..."          // optional
}
```

**Response 200** (the updated report item, see attendance-report.md):
```jsonc
{
  "recordId": "…",
  "derivedVerdict": "PARTIAL",       // unchanged (the baseline)
  "effectiveVerdict": "PRESENT",     // now the override
  "overridden": true,
  "override": { "byAccountId": "…", "at": "…", "priorDerivedVerdict": "PARTIAL", "reason": "…" }
}
```

## Behavior

1. Resolve the record (tenant-scoped; host own-scope). Foreign/unknown → **404**.
2. Set `overrideVerdict = verdict`, `priorDerivedVerdict = derivedVerdict`,
   `overrideByAccountId`, `overrideAt`, `overrideReason`. **Do not** touch the segments or the
   derived fields.
3. Emit `attendance.overridden` (target `MediaSession`; `oldValue = { verdict: priorDerived }`,
   `newValue = { verdict, recordId }`; PII-light — the optional reason is included as a fact,
   never content).

## Idempotency / re-derivation

- Overriding to the same verdict again is a safe no-op (returns the same body).
- A subsequent finalize/re-derivation refreshes `derivedVerdict` but **keeps** `overrideVerdict`,
  so `effectiveVerdict` is stable (R4; SC-006).
- Certificate eligibility follows the **effective** verdict, so a participant made PRESENT by
  override becomes certifiable on the next issuance (FR-022/SC-008).

## Errors

- **403** `PERMISSION_DENIED` — non-host actor (participant/auditor/unrelated member) or a host
  acting on a session they do not own / in another org. Recorded (`attendance.action_denied`,
  with the attempted action; default-deny, FR-016).
- **404** `NOT_FOUND` — unknown/foreign record.
- **400** `VALIDATION_ERROR` — missing/invalid `verdict` (ValidationPipe).

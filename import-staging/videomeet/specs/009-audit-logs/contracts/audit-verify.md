# Contract: Chain verification — intact / broken-at-N (US1)

Conventions: [README.md](./README.md). On-demand proof that an organization's audit
chain has not been altered since it was written (FR-010, FR-011; SC-001, SC-012).
Permission `audit:read`; tenant-scoped (verification only ever reads the caller org's
chain — one org's tampering never affects another's result, FR-002).

A detected break is a **200 result** (`intact: false` + the break point), **not** an
HTTP error: the integrity status is part of the evidence and must be surfaced and
recorded, never swallowed (FR-011; US1-AS6).

---

## GET /orgs/:orgId/audit/verify

Re-walks the organization's chain from genesis (streamed/bounded — FR-012, R-H),
recomputes each event's `hash` from its canonical content + the prior `hash`, and
reports the result.

**Query parameters**

| Param | Type | Notes |
|---|---|---|
| `from` / `to` | ISO 8601 (optional) | bound the re-walk to a window (still anchored to the prior committed hash); omit to verify the whole chain |

**200 — intact**
```json
{
  "chainScope": "ORGANIZATION",
  "organizationId": "…",
  "intact": true,
  "lastVerifiedSequence": 4213,
  "checkedAt": "2026-06-12T10:25:00.000Z"
}
```

**200 — broken (tamper detected)**
```json
{
  "chainScope": "ORGANIZATION",
  "organizationId": "…",
  "intact": false,
  "brokenAtSequence": 1187,
  "reason": "HASH_MISMATCH",
  "lastVerifiedSequence": 1186,
  "checkedAt": "2026-06-12T10:25:00.000Z"
}
```

- `reason` ∈ `HASH_MISMATCH` (a row's recomputed hash ≠ stored hash — content edited)
  | `PREV_HASH_MISMATCH` (a row's `prevHash` ≠ the actual prior event's hash —
  insertion/deletion/reorder) | `SEQUENCE_GAP` (a missing sequence number).
- `brokenAtSequence` is the **first** broken event; every event after it is part of
  the broken segment (US1-AS3/AS4).
- An unaltered org's chain reports `intact: true`; an **independent** second org's
  chain still verifies intact even if this org's is broken (FR-002; US1-AS5).
- **The verification outcome is recorded** (FR-011) — a `system` audit event noting
  which org, the break point/sequence if any, and when verification ran — so a
  detected tamper is never silently ignored (this is the one place the *system*
  writes through the recorder as a side effect of a read; it is not a user-invokable
  write route).
- **Genesis** (sequence 1) with `prevHash == AUDIT_CHAIN_GENESIS` is **not** a false
  break (FR-004; Edge Case "Genesis event").

**Errors**: `400 VALIDATION_FAILED` (bad range), `403 PERMISSION_DENIED`.

---

### Notes

- Verification is a **read** for the caller (an Auditor may run it; it performs no
  user-facing write — FR-024). The system-recorded outcome is a side effect, exactly
  as a trust-relevant action records itself.
- The same verification result is **embedded in the evidence pack** for the events it
  covers (FR-027) so the pack's integrity is provable from the export itself.

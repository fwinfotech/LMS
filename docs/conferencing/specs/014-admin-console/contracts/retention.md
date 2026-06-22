# Contract: Per-data-class retention policy (US4; FR-007…FR-011)

Conventions: [README.md](./README.md). 014 **owns the organization-configurable
retention VALUE** for each data class — `CHAT`, `RECORDING`, `FILE`, `ATTENDANCE`,
`AUDIT_LOG` — and provides the **real value** the per-feature retention **seams**
(the five frozen ports) consume. The **enforcement sweeps stay owned** by
006/008/010/013 (Article X); this surface supplies the value, not the sweeper.

---

## GET /orgs/:orgId/admin/retention

Permission `retention:read` (Owner, Admin, Auditor). Returns the retention value
for **every** data class — the saved row, or the **safe default** (shortest
defensible per class; `AUDIT_LOG = RETAIN`) when unconfigured, plus the platform
**bounds** so the UI can validate before the round-trip.

**200**
```json
{
  "items": [
    { "dataClass": "CHAT",       "mode": "DAYS",   "retentionDays": 30,  "source": "DEFAULT", "minDays": 1, "maxDays": 3650 },
    { "dataClass": "RECORDING",  "mode": "DAYS",   "retentionDays": 7,   "source": "DEFAULT", "minDays": 1, "maxDays": 3650 },
    { "dataClass": "FILE",       "mode": "DAYS",   "retentionDays": 90,  "source": "ORG",     "minDays": 1, "maxDays": 3650 },
    { "dataClass": "ATTENDANCE", "mode": "DAYS",   "retentionDays": null,"source": "DEFAULT", "minDays": 30,"maxDays": 3650 },
    { "dataClass": "AUDIT_LOG",  "mode": "RETAIN", "retentionDays": null,"source": "DEFAULT", "minDays": 365,"maxDays": null }
  ]
}
```
- `source` ∈ `DEFAULT` (env/safe default, no row) | `ORG` (a saved row).
- `ATTENDANCE` default is **never-due** (evidence retained) → `retentionDays: null`
  with the safe-default semantics; an org may set a `DAYS` window within bounds.
- `AUDIT_LOG` default `RETAIN`; an org may set a `DAYS` horizon (the enforcement
  automation is a deferred slice — the value is administered now).

**Errors**: `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign org).

---

## PUT /orgs/:orgId/admin/retention/:dataClass

Permission `retention:manage` (Owner/Admin; **mutating + privileged → MFA-gated**).
Upserts the retention value for one data class (one row per `(org, dataClass)`;
last validated write wins, FR-031).

**Path**: `:dataClass` ∈ {`CHAT`,`RECORDING`,`FILE`,`ATTENDANCE`,`AUDIT_LOG`}.

**Request body**
```json
{ "mode": "DAYS", "retentionDays": 30 }
```
- `mode = DAYS` → `retentionDays` required, **validated against the class bounds**
  (`minDays`…`maxDays`); out of bounds → **400 RETENTION_OUT_OF_BOUNDS** and
  **nothing is saved** (the prior valid value stands, FR-010).
- `mode = RETAIN` → `retentionDays` must be omitted/null; only valid for
  `AUDIT_LOG` (and any class the platform allows to retain indefinitely).

**200** the saved row (same item shape as GET, `source: "ORG"`).

**Audit** (FR-028): `admin.retention.updated` with `oldValue`/`newValue`
(`{ dataClass, mode, retentionDays }`), `targetType: "RetentionPolicy"`,
`targetId: <dataClass>`, actor, correlation id — **in the same transaction**.

**Seam-consumption proof** (SC-004): after a PUT, the owning feature's
retention-due computation reflects the org value through its **unchanged** port —
e.g. setting `RECORDING = 30 days` makes a finalized recording's
`retentionDueAt = meetingEndedAt + 30d` (the `RECORDING_RETENTION_POLICY_PORT`
binding now resolves the org row); the deletion **sweep** (008) then enforces it on
schedule. A per-class test asserts the deletion-due value + an interface-unchanged
assertion.

**Errors**: `400 VALIDATION_FAILED`, `400 RETENTION_OUT_OF_BOUNDS`,
`403 PERMISSION_DENIED` (incl. **Auditor**, recorded), `403 MFA_ENROLLMENT_REQUIRED`,
`404 NOT_FOUND` (foreign org / unknown dataClass).

# Contract: Entitlement resolution (US2; FR-012…FR-016)

Conventions: [README.md](./README.md). 015 owns the **entitlement resolution** — the
single source of truth other features query to **gate a premium/compliance capability**
and read a **numeric limit**. The HTTP `GET` below exposes the resolved value for the
admin/owner SPAs and for diagnostics; the **in-process** `EntitlementService` (same
computation) is what the four plan-limit adapters and any other feature call. The
resolution reflects the org's **active** subscription + add-ons + active seat grants and
the subscription **status** (grace/past-due/lapsed policy), **org-scoped**.

---

## GET /orgs/:orgId/billing/entitlements

Permission `billing:read` (Owner, Admin, Auditor). Returns the resolved entitlements.

**200**
```json
{
  "status": "ACTIVE",
  "seatAllowance": 7,
  "limits": {
    "maxDurationMinutes": null,
    "maxConcurrentActiveMeetings": 10,
    "maxRoomParticipants": 50,
    "maxMediaParticipants": 50,
    "fileMaxSizeBytes": 104857600,
    "fileAllowedMimeTypes": null,
    "maxSeats": 100
  },
  "features": ["recording", "attendance_certificates", "compliance_pack", "legal_hold"]
}
```
- `status` ∈ `TRIALING` | `ACTIVE` | `PAST_DUE` | `LAPSED` | `CANCELLED` | `NONE`
  (`NONE` = no plan configured yet).
- A `null` numeric limit = **unbounded** (the safe-permissive default applies to numeric
  limits; FR-013).
- `features` is the entitled premium/compliance gate-key set (plan ∪ enabled add-ons).
  Any key **absent** is **not entitled** (default-deny; FR-013/FR-015).

**Resolution policy** (research B4; FR-016):

| Subscription state | Numeric limits | Premium gates |
|---|---|---|
| `TRIALING` / `ACTIVE` | plan limits | plan ∪ add-on features |
| `PAST_DUE` within grace (`pastDueSince + PAST_DUE_GRACE_DAYS`) | plan limits | plan ∪ add-on features |
| `PAST_DUE` beyond grace / `LAPSED` / `CANCELLED` | free-tier (or none) limits | free-tier (or none) — paid gates **withdrawn** (default-deny) |
| **No subscription row** (`NONE`) | **all `null` (unbounded)** — safe-permissive | **empty** — premium gates **not entitled** |

**Errors**: `401`, `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign org).

---

## In-process consumption (the build-order fill — FR-012…FR-014, SC-002)

The four existing, **frozen** plan-limit ports are repointed to billing-owned adapters
that read this resolution (research A8/B2); **the interfaces are unchanged** and the
**enforcement stays with each consuming feature**:

| Port (owner) | Method (unchanged) | Resolves from |
|---|---|---|
| `PlanLimitsPort` (002 meetings) | `getLimits(orgId)` → `{ maxDurationMinutes, maxConcurrentActiveMeetings }` | `limits.maxDurationMinutes`, `limits.maxConcurrentActiveMeetings` |
| `RoomCapacityPort` (003 lobby) | `capacityFor(meetingId)` → `number \| null` | the meeting's org → `limits.maxRoomParticipants` |
| `MediaCapacityPort` (004 media) | `capacityFor(meetingId)` → `number \| null` | the meeting's org → `limits.maxMediaParticipants` |
| `FilePlanLimitsPort` (010 files) | `limitsFor(orgId)` → `{ allowedMimeTypes, maxSizeBytes }` | `min(orgConfigured, limits.fileMaxSizeBytes)` + `limits.fileAllowedMimeTypes ?? orgConfigured` |

- When **no plan is configured** each adapter returns the **documented safe-permissive
  default** (the unchanged default adapter's value: `null`/unbounded; for files the
  org-configured allow-list + size with "no tighter limit"). A test per port asserts the
  org's plan value flows through the **unchanged** seam, plus an **interface-unchanged**
  assertion, plus the no-plan safe default (SC-002/SC-003).
- A premium/compliance feature gate is queried via the in-process helper
  `EntitlementService.isEntitled(orgId, featureKey)` → `boolean` (default-deny when the
  key is absent or the subscription is not entitled).

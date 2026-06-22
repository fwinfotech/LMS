# Contract: Plan & add-on catalog (US6; FR-001)

Conventions: [README.md](./README.md). The **catalog** is platform-level reference data
the whole product shares — the plans, add-ons, entitlements, and pricing a sales rep
needs to **quote** (US6-AS3) and the owner needs to **choose** a plan (US1). It is
**not org-scoped** (the same for every org), but requires authentication.

---

## GET /billing/plans

Permission `billing:read` (Owner, Admin, Auditor). Returns the **active** plan catalog
+ the active add-on catalog with their entitlements and pricing.

**200**
```json
{
  "currency": "INR",
  "plans": [
    {
      "key": "free",
      "name": "billing.plan.free.name",
      "description": "billing.plan.free.desc",
      "vertical": null,
      "interval": "MONTH",
      "perSeatPriceMinor": 0,
      "flatPriceMinor": 0,
      "baseSeats": 1,
      "entitlements": {
        "limits": { "maxDurationMinutes": 40, "maxConcurrentActiveMeetings": 1,
                    "maxRoomParticipants": 5, "maxMediaParticipants": 5,
                    "fileMaxSizeBytes": 10485760, "maxSeats": 1 },
        "features": []
      }
    },
    {
      "key": "therapy_pro",
      "name": "billing.plan.therapyPro.name",
      "vertical": "therapy",
      "interval": "MONTH",
      "perSeatPriceMinor": 99900,
      "flatPriceMinor": 0,
      "baseSeats": 5,
      "entitlements": {
        "limits": { "maxDurationMinutes": null, "maxConcurrentActiveMeetings": 10,
                    "maxRoomParticipants": 50, "maxMediaParticipants": 50,
                    "fileMaxSizeBytes": 104857600, "maxSeats": 100 },
        "features": ["recording", "attendance_certificates"]
      }
    }
  ],
  "addOns": [
    {
      "key": "compliance_pack",
      "name": "billing.addon.compliance.name",
      "priceMinor": 49900,
      "entitlements": { "limits": {}, "features": ["compliance_pack", "legal_hold"] }
    },
    {
      "key": "recording_storage",
      "name": "billing.addon.recordingStorage.name",
      "priceMinor": 29900,
      "entitlements": { "limits": { "fileMaxSizeBytes": 524288000 }, "features": [] }
    }
  ]
}
```

- `name`/`description` are **i18n keys** (localized in the SPA; en+hi); `vertical` is
  presentation-only.
- A `null` numeric limit = **unbounded** for that capability on that plan.
- `entitlements.features` is the set of premium/compliance gate keys the plan/add-on
  unlocks (the `EntitlementService` reads these; default-deny on any key not present).
- Retired (`isActive: false`) plans/add-ons are **omitted** (kept for existing
  subscriptions, not selectable).

**Errors**: `401` (no token), `403 PERMISSION_DENIED`.

---

## Quote composition (US6-AS3) — no separate endpoint

A sales-rep quote is **composed client-side** from this catalog: pick a plan + add-ons
+ seat count, sum `flatPriceMinor + perSeatPriceMinor × seats + Σ addOn.priceMinor`,
apply `GST_RATE_PERCENT`. The catalog exposes everything needed (plans, add-ons,
entitlements, pricing) to produce the quote; no quote is persisted at this phase.

# Contract: Add-ons (US6; FR-011)

Conventions: [README.md](./README.md). 015 owns the org's **add-on enablement**, which
**extends/reverts entitlements** beyond the base plan and is reflected on invoices and
in entitlement resolution.

---

## GET /orgs/:orgId/billing/add-ons

Permission `billing:read` (Owner, Admin, Auditor). Returns each catalog add-on with the
org's current enablement state.

**200**
```json
{
  "items": [
    { "key": "compliance_pack", "name": "billing.addon.compliance.name",
      "priceMinor": 49900, "status": "ENABLED",
      "features": ["compliance_pack", "legal_hold"] },
    { "key": "recording_storage", "name": "billing.addon.recordingStorage.name",
      "priceMinor": 29900, "status": "DISABLED",
      "features": [] }
  ]
}
```
- `status` ∈ `ENABLED` | `DISABLED` (DISABLED = not enabled, or previously reverted).
- `name` is an i18n key (en+hi); `features` are the gate keys the add-on unlocks.

**Errors**: `401`, `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign org).

---

## PUT /orgs/:orgId/billing/add-ons/:addOnKey

Permission `billing:manage` (Owner; **mutating + privileged → MFA-gated**). Enables or
disables one add-on. Idempotent (re-enabling an enabled add-on is a no-op; the
`@@unique([subscriptionId, addOnId, status])` makes the enable insert idempotent).

**Path**: `:addOnKey` ∈ the catalog keys (e.g. `compliance_pack`).

**Request body**
```json
{ "status": "ENABLED" }
```

**200** the add-on item (same shape as a GET item) reflecting the new state.

**Audit** (FR-027): `addon.enabled` or `addon.disabled` with `newValue`
(`{ addOnKey, status }`), `targetType: "SubscriptionAddOn"`, `targetId: <key>`, actor,
correlation id — **in the same transaction**.

**Entitlement-extension proof** (SC-009): after enabling, the `entitlements` GET
includes the add-on's gate keys (the add-on's gated capability becomes **entitled**);
after disabling, they revert; the next invoice reflects the add-on price.

**Errors**: `400 VALIDATION_FAILED`, `403 PERMISSION_DENIED` (incl. Auditor/Host/
Assistant/Participant, recorded), `403 MFA_ENROLLMENT_REQUIRED`,
`404 NOT_FOUND` (foreign org / unknown `addOnKey` / retired add-on),
`409 ADDON_STATE_CONFLICT` (a no-op transition surfaced explicitly only if the design
chooses to reject it; default behavior is an idempotent no-op returning the current state).

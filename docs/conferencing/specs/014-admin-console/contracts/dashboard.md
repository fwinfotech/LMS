# Contract: Dashboard, health score & compliance-readiness checklist (US2, US6; FR-020…FR-024)

Conventions: [README.md](./README.md). **Server-computed, composed read views** over
signals that already exist — **not** a new analytics engine (analytics/trends are
feature 018). All values are computed server-side (FR-021/FR-022); none is
client-supplied or stored. Org-scoped; reads only (viewing changes no state).

---

## GET /orgs/:orgId/admin/dashboard

Permission `org:settings:read` (+ the response respects each composed signal's own
permission/redaction). The console's landing surface: recent activity + key counts +
the health score + the checklist summary, **scoped to the acting organization**.

**200**
```json
{
  "counts": {
    "members": 12,
    "upcomingMeetings": 4,
    "activeMeetings": 1,
    "recordings": 37,
    "openComplianceItems": 2
  },
  "recentActivity": [
    { "sequence": 4213, "action": "recording.viewed", "actor": { "type": "ACCOUNT", "displayName": "Org Admin" }, "at": "2026-06-13T08:00:00.000Z" },
    { "sequence": 4210, "action": "admin.retention.updated", "actor": { "type": "ACCOUNT", "displayName": "Owner" }, "at": "2026-06-13T07:55:00.000Z" }
  ],
  "health": { "score": 82, "band": "GOOD" },
  "checklistSummary": { "pass": 5, "attention": 1 }
}
```
- `recentActivity` **composes the 009 audit explorer** (a bounded newest slice),
  rendered with the **viewer's** redaction profile (FR-020) — never bodies/media.
- `counts` computed via the tenant client over existing tables (members, meetings,
  recordings) + the checklist's attention count (`openComplianceItems`).
- `health.band` ∈ `GOOD | FAIR | AT_RISK` (text/icon, not color alone, FR-032).
- **Reads only** (SC-008): no state changes by viewing.
- Tenant-scoped: another org sees only its own (SC-013).

**Errors**: `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign org).

---

## GET /orgs/:orgId/admin/compliance

Permission `compliance:read` (Owner, Admin, Auditor). The full health score +
compliance-readiness checklist (the dashboard shows a summary; this is the detail
with per-check explanations + remediation links).

**200**
```json
{
  "health": {
    "score": 82,
    "band": "GOOD",
    "contributors": [
      { "key": "checklist", "weight": 0.7, "value": 0.83 },
      { "key": "operationalHealth", "weight": 0.3, "value": 0.80 }
    ]
  },
  "checklist": {
    "items": [
      { "id": "retention.configured",     "status": "PASS",      "explanationKey": "compliance.retention.ok",      "remediationSection": "/settings/retention" },
      { "id": "consent.policy.current",   "status": "PASS",      "explanationKey": "compliance.consent.ok",        "remediationSection": "/consent" },
      { "id": "mfa.privileged.enforced",  "status": "ATTENTION", "explanationKey": "compliance.mfa.gap",           "remediationSection": "/members" },
      { "id": "audit.trail.intact",       "status": "PASS",      "explanationKey": "compliance.audit.ok",          "remediationSection": "/audit" },
      { "id": "waitingroom.default.safe", "status": "PASS",      "explanationKey": "compliance.waitingroom.ok",    "remediationSection": "/settings/meeting-defaults" },
      { "id": "legalhold.available",      "status": "PASS",      "explanationKey": "compliance.legalhold.ok",      "remediationSection": "/settings/legal-holds" }
    ],
    "summary": { "pass": 5, "attention": 1 }
  }
}
```
- **Server-computed** (FR-021/FR-022) from existing signals:
  - `retention.configured` — `RetentionPolicy` rows per data class.
  - `consent.policy.current` — 012 `ConsentPolicy`/`ConsentPolicyVersion`.
  - `mfa.privileged.enforced` — 001 `Account.mfaState` × Owner/Admin memberships.
  - `audit.trail.intact` — **composes 009 `AuditChainService` verification** (a
    detected break → `ATTENTION`, FR-023; never re-verifies — 009 owns integrity).
  - `waitingroom.default.safe` — `OrgMeetingDefaults.admissionPolicy === WAITING_ROOM`.
  - `legalhold.available` — legal-hold administration present (PASS once 014 ships).
- **Default-deny on "compliant"** (FR-023, SC-009): an unavailable/unconfirmed
  signal yields `ATTENTION` (or an explicit "not yet configured"), **never** a false
  `PASS`. The health score reflects the reduced posture.
- `remediationSection` links the Owner to the console section to fix it (FR-024) —
  the checklist composes/links existing surfaces; it is a readiness summary, not a
  config store.
- Reads only; tenant-scoped.

**Errors**: `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign org).

---

## Notes

- The exact health-score **weights/thresholds** are an implementation choice (spec
  C3) realized in a single pure `computeHealthScore()` function — unit-tested for a
  well-configured case, a degraded-signal case, and an incomplete-signal
  (default-deny) case (SC-009). The spec fixes the **inputs**, the PASS/ATTENTION
  semantics, the default-deny rule, and that computation is server-side.
- The dashboard's activity/counts are **current-posture/recent-activity** views;
  trend charts / KPIs / usage heatmaps are **feature 018** (out of scope, spec C8).

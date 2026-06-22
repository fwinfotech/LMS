# Contract — Evidence (acceptances view/export + the 009 evidence-pack consent seam)

Consent records are **immutable, exportable evidence** (US3). Two surfaces:

1. **Standalone consent evidence** — the admin plane (`consent:read`, Owner/Admin/Auditor;
   read-only) lists/exports a policy's or a session's consent decisions.
2. **The 009 session evidence pack consent seam** — this feature **populates** the pack's
   already-final `consent` section so an exported pack carries the session's consent
   decisions (FR-023/SC-006). 009 owns the pack assembly; 012 supplies its consent portion.

Every consent decision is **immutable in-band** (the `consent_record` append-only trigger,
SC-005); a **read-only Auditor** can view/export but **never** create/edit/withdraw/delete
(SC-007); **tenant isolation** holds on every surface (an org never sees another's records).

---

## GET `/orgs/{orgId}/consent-policies/{id}/acceptances` — acceptances by version

**Auth**: `consent:read` (Owner/Admin/Auditor). **Not audited** (a read). Lists the
`ConsentRecord` rows for the policy, paginated, newest-first, each self-describing.

Query: `version?` (filter to one version), `decision?` (ACCEPT|DECLINE|WITHDRAW),
`subjectKey?`, plus the standard cursor pagination.

Response `200` (`ConsentAcceptanceListDto`):

```jsonc
{
  "items": [
    {
      "recordId": "…",
      "policyId": "…",
      "policyKey": "therapy.telehealth_consent",
      "version": 2,                          // the EXACT version (auditor can tell v1-accept from v2-accept)
      "decision": "ACCEPT",                   // ACCEPT | DECLINE | WITHDRAW
      "subject": { "type": "GUEST", "guestId": "…" },   // redacted by viewer role
      "actor":   { "type": "GUEST", "guestId": "…" },   // distinct for Admin-on-behalf/guardian
      "onBehalfBasis": null,                  // e.g. 'VERIFIED_DATA_PRINCIPAL_REQUEST' | 'GUARDIAN'
      "relationship": null,
      "meetingId": "…",                       // the session context, when captured at join
      "createdAt": "2026-06-12T10:00:00.000Z"
    }
  ],
  "nextCursor": null
}
```

Each row shows the **subject + exact policy version + decision + timestamp + acting party**
(FR-022) — a court/regulator-ready artifact. An auditor inspecting them can distinguish
v1-accept from v2-accept unambiguously (US2-AS3 / US3-AS1).

## GET `/orgs/{orgId}/consent-policies/{id}/acceptances/export` — export (CSV/JSON)

**Auth**: `consent:read`. Returns the same rows as a **self-describing evidence artifact**
(CSV or JSON via an `Accept`/`?format=` switch, the 006/009 export precedent). Read-only;
an Auditor may export. Tenant-scoped.

---

## Immutability (the tamper-attempt guarantee)

The records surfaced here are **DB-immutable**: any direct `UPDATE`/`DELETE` on
`consent_record` is **refused** by the BEFORE-UPDATE/DELETE trigger feature 009 authored
(now bound to the table this feature creates). There is **no** mutating endpoint over a
consent record — a "change of mind" is a **new** record via accept/decline/withdraw. This is
proven by a tamper-attempt test (SC-005/US3-AS2): an attempted in-band edit raises the
trigger's exception.

---

## The 009 evidence-pack consent seam (populated here)

Feature 009's `EvidencePackService.compose(sessionRef, profile)` already returns a final
pack shape with a `consent: ConsentEvidenceDto[]` field (currently `[]`). This feature
implements **`composeConsent(meetingRef)`** — mirroring the existing `composeFileAccess`
(010) — to populate it from the session's `ConsentRecord` rows.

`ConsentEvidenceDto` (already defined in `apps/api/src/audit/dto/audit-events.dto.ts`,
**shape unchanged**):

```jsonc
{ "consentRef": "<recordId>", "outcome": "ACCEPT", "actor": { … }, "createdAt": "…" }
```

`composeConsent` reads
`tenantPrisma.tenant.consentRecord.findMany({ where: { meetingId }, orderBy: { createdAt: 'asc' } })`
and maps each row → `{ consentRef: row.id, outcome: row.decision, actor:
recordingActor(row.actorType, row.actorAccountId, row.actorGuestId), createdAt:
row.createdAt.toISOString() }`. **Facts only** — never the notice body. **Redacted by the
viewer profile** (the pack already applies role redaction). **Tenant-scoped** (another org's
rows never appear — the pack already NOT_FOUNDs a foreign session). The pack's **shape and
assembly are unchanged**; only the consent field's population is added (the exact
`composeFileAccess` precedent, where 010 populated `fileAccess`).

After this lands, the pack is **complete for consent**: an exported pack for a session
carries that session's accept/decline/withdraw decisions alongside the timeline + recording +
file-access seams (FR-023/SC-006/US3-AS3), redacted to the viewer's role.

---

## Authorization & tenancy

| Surface | Who | Mutating? |
|---|---|---|
| List/export acceptances | Owner/Admin/Auditor (`consent:read`) | No (Auditor read-only invariant) |
| Evidence-pack consent seam | (009's pack auth — `audit:read`, redacted by role) | No |

No org can view/export/audit another org's consent on **any** surface (Article VII /
SC-007), enforced at the data-access layer (`ConsentRecord` ∈ `TENANT_OWNED_MODELS`; the
pack already tenant-scopes the session).

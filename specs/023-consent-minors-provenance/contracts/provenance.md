# Contract: Acknowledgment provenance (extended accept + evidence)

Feature 023 EXTENDS two existing 012 surfaces — the participant accept and the acceptances evidence view/export — to capture and surface stronger acknowledgment provenance (DPDP s.6). All three new fields are additive + optional + null-safe for legacy rows. The raw `acknowledgmentText` is retained on the immutable record for evidence but is NEVER surfaced in the list view nor copied into an audit payload.

---

## `POST /session/:meetingId/consent/accept` (extended)

The PUBLIC participant accept (`@Public()`; the 002 `guest_session`/`meeting_host` token is verified in-handler from the request body / Bearer; the subject acts for themselves). Returns **200**. Emits the existing `consent.accepted` (immutable `ConsentRecord` through the 009 recorder).

**Path params**: `meetingId` (uuid).

**Request body** (`AcceptConsentDto` — 023 additions in **bold**):
```jsonc
{
  "sessionToken": "…",                     // the 002 guest_session/meeting_host token
  "policyVersionId": "…",                  // MUST be the currently-effective version (a stale id → 409)
  "presentedLocale": "hi",                 // NEW (optional) the locale the notice was presented in (e.g. en | hi)
  "acknowledgmentText": "I have read …",   // NEW (optional) the exact text affirmed (evidence; NEVER audited)
  "acknowledgmentMethod": "CHECKBOX",      // NEW (optional) how it was acknowledged (CHECKBOX | TYPED | CLICK)
  "correlationId": "c-…"                   // optional; falls back to x-correlation-id
}
```

**Response 200** (`ConsentDecisionResultDto`): unchanged — `recordId`, `decision`, `policyId`, `version`, `subjectKey`, `createdAt`, `allSatisfied`.

### Behavior
1. The controller spreads each provenance field only when defined; `ConsentSessionService.createRecord` persists them onto the immutable `ConsentRecord` (spread-when-defined → legacy rows stay `null`).
2. The fields are covered by the existing 009 `consent_record` append-only trigger (no trigger change).
3. **No PII in audit:** the `consent.accepted` event NEVER carries `acknowledgmentText` in `newValue`/`oldValue`.

---

## `GET /orgs/:orgId/consent-policies/:id/acceptances` (extended)

Admin evidence view (`@OrgScoped`, `@RequirePermission('consent:read')`; Owner/Admin/Auditor, read-only). Newest-first. Returns **200** (`ConsentAcceptanceListDto`).

Each `ConsentAcceptanceItemDto` gains (023 additions in **bold**):
```jsonc
{
  "recordId": "…", "policyId": "…", "policyKey": "…", "version": 2,
  "decision": "ACCEPT",
  "subject": { "type": "GUEST", "guestId": "…" },
  "actor":   { "type": "GUEST", "guestId": "…" },
  "onBehalfBasis": null, "relationship": null, "meetingId": "…",
  "presentedLocale": "hi",                 // NEW (null for legacy rows)
  "acknowledgmentMethod": "CHECKBOX",      // NEW (null for legacy rows)
  "createdAt": "2026-06-21T10:30:00.000Z"
}
```
The raw `acknowledgmentText` is **intentionally NOT** surfaced here (retained on the record only).

## `GET /orgs/:orgId/consent-policies/:id/acceptances/export?format=csv|json` (extended)

Same permission (`consent:read`, read-only, `cache-control: no-store`). The CSV adds `presentedLocale` + `acknowledgmentMethod` columns; the CSV never contains the acknowledgment text. `format=json` returns the item list.

## Backward compatibility
A plain accept with no provenance shows `null` for `presentedLocale`/`acknowledgmentText`/`acknowledgmentMethod` on the record AND in the evidence view (US4-AS2; the provenance spec asserts the nulls). The entire 012 adult corpus is unaffected.

## Errors
- **409** `CONSENT_VERSION_CONFLICT` — accepting a non-effective/superseded version (existing 012 behavior; version-pinned).
- **403** `PERMISSION_DENIED` — non-`consent:read` actor on the evidence view.
- **404** `CONSENT_POLICY_NOT_FOUND` — foreign `:orgId`/`:id` (tenant-indistinguishable).

# Contract: Identity/access event history (US7)

Conventions: [README.md](./README.md). Read-only consumption surface over the `AuditEvent`
recording interface (research R10). Writes happen only as side effects of the other
endpoints — **no write API exists here at all**, which is how Auditor read-onlyness is made
structural (US7-AS4): there is no endpoint an Auditor could call to alter history.

---

## GET /orgs/:orgId/audit/identity-events

Permission: `audit:read` (Owner, Admin, Auditor — FR-017 "View identity/access audit events").
Hosts/Assistants/Participants → 403 (`access.denied` recorded).

**Query parameters**

| Param | Type | Notes |
|---|---|---|
| `action` | string (catalog value, repeatable) | e.g. `invitation.accepted` |
| `actorAccountId` | uuid | |
| `targetType` / `targetId` | string | e.g. `Membership` + id |
| `targetAccountId` | uuid | convenience: events whose target resolves to this account — powers the per-member access-history view (SC-010: invite → role changes → revocation in one query) |
| `from` / `to` | ISO 8601 | createdAt range |
| `limit` / `cursor` | pagination | newest first |

**200**
```json
{
  "items": [
    {
      "id": "…",
      "action": "membership.role_changed",
      "actor": { "type": "ACCOUNT", "accountId": "…", "displayName": "Org Admin", "kind": "member" },
      "target": { "type": "Membership", "id": "…", "accountId": "…", "displayName": "Dr. Rao" },
      "oldValue": { "role": "HOST" },
      "newValue": { "role": "ADMIN" },
      "correlationId": "…",
      "createdAt": "2026-06-11T10:15:00.000Z"
    }
  ],
  "nextCursor": null
}
```

- `actor.type` ∈ `ACCOUNT | GUEST | SYSTEM`; guest actors carry
  `{ "type": "GUEST", "guestId": "…", "displayName": "Asha", "kind": "guest" }` — visually
  and semantically distinguished from members (FR-038, US3-AS5).
- Erased accounts render as `{ "displayName": "Erased user", "accountId": "<pseudonymous id>" }`
  — entries persist under the pseudonymous reference (FR-042/C7).
- Payloads never contain credentials, secrets, tokens, or session identifiers (FR-043).
- Tenant isolation: rows are read through the tenant-scoped client — another org's events
  are unreachable by construction (FR-010, US7-AS5).

**Errors**: 400 `VALIDATION_FAILED` (bad filter), 403 `PERMISSION_DENIED` (audited).

## GET /orgs/:orgId/audit/identity-events/:eventId

Permission: `audit:read`. **200** single event (same shape); **404** unknown/foreign id.

---

### Deliberately absent

`POST/PATCH/DELETE` under `/audit/**` do not exist in the contract — default-deny plus the
absence of routes satisfies "no such capability exists" (US7-AS4). Export-as-evidence beyond
JSON listing arrives with feature 009's backbone.

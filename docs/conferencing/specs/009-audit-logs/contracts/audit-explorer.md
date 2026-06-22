# Contract: Audit explorer — filterable events, single event, export (US4)

Conventions: [README.md](./README.md). Read-only consumption over the hardened
`AuditEvent` store. This **generalizes** the feature-001 identity-only list
(`/orgs/:orgId/audit/identity-events`) to the **whole catalog** and adds a
**session/room** filter and a **filtered export**. The existing identity-events
route is **retained** (a stable per-feature view) and is now a redaction-aware,
chain-aware subset; the new general route is the cross-feature explorer.

**Routing note (implementation):** the existing audit controller is rebased from
`@Controller('orgs/:orgId/audit/identity-events')` to `@Controller('orgs/:orgId/audit')`
so the one class can host both surfaces (a NestJS controller has a single base
path); the identity list keeps its exact public URL via the per-method sub-path
`@Get('identity-events')` (and `@Get('identity-events/:eventId')`), and the general
explorer is `@Get('events')` / `@Get('events/:eventId')` / `@Get('events/export')`.
The public URLs below are therefore unchanged for identity-events and new for the
general routes. (Tasks T033/T037/T038.)

Permission: `audit:read` (Owner, Admin, Auditor). Every response is redacted by the
viewer profile (support / auditor / admin), tenant-scoped, and carries each event's
chain `sequence`.

---

## GET /orgs/:orgId/audit/events

The cross-feature filterable explorer (FR-018, FR-019; SC-007).

**Query parameters** (all optional; combined filters **intersect**)

| Param | Type | Notes |
|---|---|---|
| `action` | string (catalog value, repeatable) | e.g. `recording.viewed`, `lobby.admitted` |
| `actorAccountId` | uuid | the acting member |
| `actorGuestId` | uuid | the acting guest |
| `sessionRef` | string | a session/room reference (`mediaSessionId`) — events for one session (resolved via `targetId`/denormalized session columns) |
| `meetingRef` | string | a meeting reference — events for one meeting |
| `targetType` / `targetId` | string | e.g. `Recording` + id |
| `targetAccountId` | uuid | convenience: events whose target resolves to this account (per-member history) |
| `from` / `to` | ISO 8601 | `createdAt` range |
| `limit` / `cursor` | pagination | newest-first; stable `(createdAt desc, id desc)` |

**200**
```json
{
  "items": [
    {
      "id": "…",
      "sequence": 4213,
      "action": "recording.viewed",
      "actor": { "type": "ACCOUNT", "accountId": "…", "displayName": "Org Admin", "kind": "member" },
      "target": { "type": "Recording", "id": "…" },
      "oldValue": null,
      "newValue": { "capability": "VIEW" },
      "correlationId": "…",
      "createdAt": "2026-06-12T10:15:00.000Z"
    }
  ],
  "nextCursor": null
}
```

- `actor.type` ∈ `ACCOUNT | GUEST | SYSTEM`; guests carry `{ kind: "guest", guestId, displayName }`,
  system carries `{ kind: "system" }` — visually/semantically distinguished (FR-029).
- Erased accounts render as `{ displayName: "Erased user", accountId: "<pseudonymous id>" }`
  (attribution survives erasure, FR-029/SC-016).
- `sequence` is the event's per-org chain position (anchors it to the verifiable chain).
- **Redaction** (US6): for a **support** viewer the content-bearing fields are absent/
  redacted (metadata only); a crafted request for a redacted field still does not
  return it. Payloads never contain secrets/tokens/bodies/media for any role (FR-016).
- **Tenant isolation**: rows read through the tenant client — another org's events
  are unreachable (FR-030; SC-013).

**Errors**: `400 VALIDATION_FAILED` (bad filter), `403 PERMISSION_DENIED` (non-permitted role; recorded `access.denied`).

---

## GET /orgs/:orgId/audit/events/:eventId

Permission `audit:read`. **200** a single redacted event (same shape, with `sequence`);
**404 NOT_FOUND** unknown/foreign id (tenant isolation).

---

## GET /orgs/:orgId/audit/events/export

A **faithful export of a filtered selection** for a dispute/audit (FR-021; SC-007).
Same query parameters as the explorer (no `cursor`; the server pages internally and
streams the full filtered set, bounded). Returns the selected events with their full
fields — actor, action, target, timestamp, before/after where applicable, correlation
id, and `sequence` — **plus** the chain-verification result for the org so the export
is anchored to the verifiable chain.

**200** (`application/json`; `Content-Disposition: attachment`)
```json
{
  "exportedAt": "2026-06-12T10:20:00.000Z",
  "organizationId": "…",
  "filter": { "action": ["recording.viewed"], "from": "2026-06-01T00:00:00.000Z" },
  "verification": { "intact": true, "lastVerifiedSequence": 4213, "checkedAt": "2026-06-12T10:20:00.000Z" },
  "events": [ { "id": "…", "sequence": 4213, "action": "recording.viewed", "...": "..." } ]
}
```

- The export is **read-only** and identical for an Auditor (a read; no write occurs —
  FR-024/US4-AS6).
- Redaction applies to the exported events (support gets metadata only).
- Tenant-scoped (another org's events never appear).
- A heavy export is a designed-for async-job escalation (Deferred dependencies); V1
  composes synchronously with bounded paging.

**Errors**: `400 VALIDATION_FAILED`, `403 PERMISSION_DENIED`.

---

### Deliberately absent

`POST/PATCH/DELETE` under `/audit/**` do not exist (FR-007/FR-024; US2-AS3). There is
no route an Auditor (or anyone) could call to alter, insert out-of-band, or delete an
audit event — events arise only as a side effect of trust-relevant actions via the
`AuditRecorder`, and the database refuses any in-band mutation regardless.

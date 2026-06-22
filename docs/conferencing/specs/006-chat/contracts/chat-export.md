# Contract: Compliance export (feature 006 — US8)

The **compliance export** is the staff/admin surface — **not** a `@Public()`
participant surface. It is `@OrgScoped` + `@RequirePermission('chat:export')` (the
004 staff-read shape), gated to a **compliance role** (Owner / Admin / read-only
Auditor / compliance officer). Default-deny for everyone else (FR-022/R4). The
export is **recorded** and **composed for the 009 evidence pack** via the audit seam
(FR-023). `chat:export` is a **new permission** added to the feature-001 RBAC
catalog under this feature and mapped to Owner/Admin/Auditor (the Auditor role is
strictly read-only — Article VI — and an export is a read).

---

## `GET /orgs/:orgId/session/:meetingId/chat/export` — export a session's chat (US8)

Produce a **compliance artifact** listing, for **each** message in the session, the
**author, timestamp, scope (room | announcement | private), and recipient scope** —
including **tombstoned** messages shown as deleted with their retained metadata (no
body/file content for tombstoned rows). For a permitted compliance role the export
**includes private-message bodies with their parties identified** (a compliance
record must be complete); this exposure is available **only** to the permitted
compliance role, never to ordinary participants, enforced server-side (FR-023). The
export action is recorded `chat.exported` (in-handler, after the RBAC guard passes);
a **denied** attempt is short-circuited by the `@RequirePermission('chat:export')`
guard before the handler runs and is therefore recorded by that guard's standard
`access.denied` audit event (the feature-001/002 convention for an RBAC-guard
refusal — carrying the attempted `chat:export` permission), not a chat-specific
denial event.

**Auth**: org session (member access token) + `chat:export` permission. The
`@OrgScoped` guard binds the request-scoped `TenantPrismaService` (tenant isolation
at the data-access layer — a session in another org is `NOT_FOUND`).

**Query**: `?format=json` (default; `csv` may attach later — JSON is the
evidence-pack interchange at MVP).

**Response** `200` (`ChatExportDto`):

```jsonc
{
  "meetingId": "uuid",
  "exportedByActor": "acct:…",
  "exportedAt": "ISO-8601",
  "correlationId": "…",
  "messageCount": 42,
  "messages": [
    {
      "id": "uuid",
      "scope": "ROOM | ANNOUNCEMENT | PRIVATE",
      "author": { "resolvedIdentityKey": "…", "displayName": "…", "role": "HOST|ASSISTANT|PARTICIPANT" },
      "recipients": [ { "resolvedIdentityKey": "…", "role": "…" } ],   // present for PRIVATE
      "createdAt": "ISO-8601",
      "state": "ACTIVE | TOMBSTONED",
      "body": "… | null",      // null when TOMBSTONED
      "fileRef": "… | null",   // null when TOMBSTONED
      "deletion": { "reason": "RETENTION_EXPIRY|MODERATION|SELF|ADMIN_HARD", "deletedByActor": "…|system", "deletedAt": "ISO-8601" } // present when TOMBSTONED
    }
  ]
}
```

The artifact is what feature 009 composes into the session's evidence pack (via the
audit seam). It is generated **on demand** from `ChatMessage` (+ recipients) — no
export blob is persisted by this feature (R4).

**Errors**:

| Status | Code | When |
|---|---|---|
| `403` | `PERMISSION_DENIED` | caller lacks `chat:export` — default-deny (FR-022). Recorded by the RBAC guard's standard `access.denied` event (attempted `chat:export`), the feature-001/002 convention; the guard short-circuits before the handler, so no chat-specific `*_denied` event is emitted |
| `404` | `NOT_FOUND` | meeting/session in another org, or no chat for this meeting (indistinguishable — tenant isolation) |

> The export proves a message **existed** even after content removal (tombstoned
> rows are listed as deleted with metadata) and includes private parties for the
> compliance role only (SC-011). An export of a session with **only** tombstoned
> messages is **not empty** and does not error (Edge Cases).

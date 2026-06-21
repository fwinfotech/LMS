# Contract: Support diagnostics (US3; FR-016…FR-019)

Conventions: [README.md](./README.md). A **read-only**, **org-scoped**,
**content-redacted** surface that exposes an organization's **operational health**
and **session timelines** to a support viewer **without ever** exposing message
bodies, file contents, or recording media. Reuses the **feature-009 SUPPORT
redaction profile** (field-level, default-deny, enforced at the serialization
layer). "Support" is a **profile/permission**, not a 7th role (Article VI).

The diagnostics endpoints **force the SUPPORT redaction profile** regardless of the
caller's role — a permitted viewer (any `diagnostics:read` holder) sees the
metadata/health/timeline they need but never protected content (a support request
only ever redacts MORE).

---

## GET /orgs/:orgId/admin/diagnostics/health

Permission `diagnostics:read` (Owner, Admin, Auditor). Operational health for the
organization — component/service health + recent operational signals. **No content.**

**200**
```json
{
  "components": [
    { "name": "api",       "status": "UP" },
    { "name": "database",  "status": "UP" },
    { "name": "scheduler", "status": "UP", "detail": "last tick 2026-06-13T09:14:00.000Z" },
    { "name": "media-sfu", "status": "DEGRADED" }
  ],
  "checkedAt": "2026-06-13T09:15:00.000Z"
}
```
- `status` ∈ `UP | DEGRADED | DOWN`; conveyed with text (+ icon in the UI), never
  color alone (WCAG, FR-032).
- Assembled by a `ServiceHealthReader` that **composes existing operational
  signals** (DB reachability, scheduler last-tick if exposed, adapter-mocked
  SFU/storage health) — composing a richer service-health source if one exists,
  else the minimal composition; **never** secrets, credentials, tokens, or session
  identifiers (baseline scrub, FR-018).
- Read-only; tenant-scoped.

**Errors**: `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign org).

---

## GET /orgs/:orgId/admin/diagnostics/sessions/:sessionRef/timeline

Permission `diagnostics:read`. The chronological "what happened" for a session —
sequence + metadata (who joined, who was admitted, when the recording started) —
**redacted by the SUPPORT profile** so bodies/files/media are absent.

**Query** (optional): `limit`/`cursor`.

**200**
```json
{
  "sessionRef": "<mediaSessionId>",
  "items": [
    { "sequence": 11, "action": "lobby.admitted",    "actor": { "type": "ACCOUNT", "displayName": "Host" }, "at": "…", "oldValue": null, "newValue": { "arrivalId": "…" } },
    { "sequence": 14, "action": "recording.started",  "actor": { "type": "ACCOUNT", "displayName": "Host" }, "at": "…", "oldValue": null, "newValue": { "recordingId": "…" } },
    { "sequence": 18, "action": "chat.message_sent",  "actor": { "type": "GUEST",   "displayName": "Client" }, "at": "…", "oldValue": null, "newValue": {} }
  ],
  "nextCursor": null
}
```
- **Redaction** (FR-017, SC-007): rendered through the 009 SUPPORT profile —
  content-bearing keys (`messageBody`/`body`/`text`/`content`/`fileContent`/
  `mediaUrl`/`transcript`/…) are **stripped at the serialization layer**; a **crafted
  request** for a redacted field still does not return it; an ambiguous/unknown
  content field defaults to **hidden** (default-deny). The `chat.message_sent`
  event above shows metadata with an **emptied** `newValue` (the body is gone) —
  the viewer sees the event *happened* without the content.
- This **composes** the existing 009 session-timeline read; it does not re-implement
  it (same underlying `AuditEvent` store + `redactEventForViewer`).
- Read-only; tenant-scoped (a foreign session → **404**, SC-013).

**Errors**: `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign/unknown session or org).

---

## Read-only & negative guarantees (verified by tests)

- **No write route** exists on `/diagnostics/**` (FR-016) — any state-changing
  attempt has no endpoint to hit; the surface inspects, never changes.
- **Cross-tenant**: a support viewer of org A cannot open org B's diagnostics
  (org-scoped; foreign org → 404).
- **Bypass-proof redaction**: the redaction is the **009 pure function at
  serialization**, so a hand-crafted query asking for a content field still cannot
  retrieve it (US3-AS3); negative + default-deny + read-only cases are in the test
  matrix (SC-007).

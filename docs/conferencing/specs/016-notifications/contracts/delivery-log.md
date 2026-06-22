# Contract: Delivery Log (read)

The exactly-once ledger + evidence trail — what was rendered/sent/suppressed/deduped/bounced, to
whom (PII-minimized), of which kind, in which locale, with what status, when, and under which
dedupe key. Read-only. Owner/Admin/Auditor (`notification:read`); the Auditor is strictly
read-only and can never trigger/resend (SC-008). Tenant-isolated (SC-011).

Base path: `/orgs/{orgId}/notifications/log`

---

## GET `/orgs/{orgId}/notifications/log`

List the org's delivery-log entries, newest first, cursor-paginated (the existing
`buildPage`/`pageLimit` cursor convention). `notification:read`.

**Query (optional)**: `kind` (NotificationKind), `status` (NotificationDeliveryStatus),
`channel` (NotificationChannel), `cursor`, `limit`.

**200 `NotificationLogListDto`**
```jsonc
{
  "items": [
    {
      "id": "uuid",
      "kind": "MEETING_REMINDER",
      "channel": "EMAIL",
      "state": "STARTING_SOON",
      "locale": "hi",
      "status": "RENDERED",            // RENDERED | SENT | DEDUPED | SUPPRESSED | DELIVERED | BOUNCED | FAILED
      "dedupeKey": "org123:MEETING_REMINDER:occurrence:occ1:rcpt:ab12cd:1440",
      "sourceRef": "occurrence:occ1",
      "recipientRef": "ab12cd...",      // non-reversible hash — NOT the raw address (FR-006)
      "recipientDisplayName": "Asha P.",
      "reason": null,                   // set for SUPPRESSED/BOUNCED/FAILED
      "correlationId": "corr-...",
      "createdAt": "2026-06-13T08:00:00.000Z",
      "updatedAt": "2026-06-13T08:00:00.000Z"
    }
  ],
  "nextCursor": "uuid-or-null"
}
```

> The list does NOT return `renderedBody` (kept off the list for payload size + PII caution);
> the single-entry GET returns it for the admin "what exactly was sent" view.

---

## GET `/orgs/{orgId}/notifications/log/{id}`

Read one delivery-log entry, including the rendered subject/body (the admin "what was sent" view).
`notification:read`.

**200 `NotificationLogEntryDto`** — the list item shape + `renderedSubject`, `renderedBody`,
`providerMessageId`, `lastWebhookAt`.
**404 `NOTIFICATION_NOT_FOUND`** — unknown id OR another org's (tenant isolation; indistinguishable).

**Notes**:
- There is **no** POST/PUT/DELETE on the log and **no resend/trigger** endpoint — delivery is
  driven by upstream intents, not by an operator action (the Auditor read-only invariant +
  exactly-once integrity). A resend would require a new logical intent from the source feature.
- Recipient PII handling: the API returns the non-reversible `recipientRef` + the non-secret
  `recipientDisplayName`; the raw address is never returned or logged (FR-006/SC-006).

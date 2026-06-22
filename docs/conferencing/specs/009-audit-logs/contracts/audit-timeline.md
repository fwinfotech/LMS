# Contract: Session timeline — chronological reconstruction (US5)

Conventions: [README.md](./README.md). A **composed read view** (not a stored entity)
that reconstructs one session's events into a single chronological narrative
(FR-020; SC-008). Permission `audit:read`; redacted by viewer profile; tenant-scoped.

---

## GET /orgs/:orgId/audit/sessions/:sessionRef/timeline

`:sessionRef` is the session/room reference (`mediaSessionId`) — the cross-feature
session key that 003–008 denormalize onto their events (and onto the audit event
`targetId` / session columns). The timeline gathers **only** that session's events,
correlated by session/room reference **and** correlation id, and merges them across
emitting features (lobby, media, screen-share, chat-metadata, breakout, recording,
consent-seam) into one ordered sequence.

**Query parameters**

| Param | Type | Notes |
|---|---|---|
| `limit` / `cursor` | pagination | chronological page (oldest-first); large sessions page forward |

**Ordering**: `(createdAt asc, sequence asc)` — the per-org chain `sequence` is the
**deterministic tiebreak** for identical/near-identical timestamps (FR-020; US5-AS5),
so the narrative is reproducible.

**200**
```json
{
  "session": { "sessionRef": "…", "meetingRef": "…" },
  "items": [
    { "id": "…", "sequence": 4102, "action": "lobby.admitted",   "actor": { "kind": "member", "...": "..." }, "target": { "type": "LobbyArrival", "id": "…" }, "createdAt": "2026-06-12T10:00:01.000Z" },
    { "id": "…", "sequence": 4108, "action": "recording.started", "actor": { "kind": "member", "...": "..." }, "target": { "type": "MediaSession", "id": "…" }, "newValue": { "segmentSequence": 0 }, "createdAt": "2026-06-12T10:00:05.000Z" },
    { "id": "…", "sequence": 4140, "action": "screen_share.started", "...": "..." }
  ],
  "nextCursor": null
}
```

- The items are explorer items (same shape, with `sequence`), in chronological order.
- **Only** this session's events appear — no other session's events leak in
  (FR-020; US5-AS2).
- **Redaction** (US6): a **support** viewer sees the sequence + metadata (who/what/
  when/which session) but **never** message bodies, file contents, or recording media;
  ambiguous content defaults to hidden (default-deny).
- **Tenant isolation**: a session in another org → `404 NOT_FOUND` (US5-AS6).

**Errors**: `400 VALIDATION_FAILED`, `403 PERMISSION_DENIED`, `404 NOT_FOUND`
(unknown/foreign session ref).

---

### Notes

- The timeline is a **read composition** over `AuditEvent` (Key Entity "Session
  Timeline" — "not a separate stored entity"); it adds no table.
- A meeting with multiple session segments (e.g. a re-join, a recording in segments)
  is addressed by `mediaSessionId`; a per-**meeting** timeline (all segments) is the
  same view filtered by `meetingRef` via the explorer (`GET …/audit/events?meetingRef=…`).

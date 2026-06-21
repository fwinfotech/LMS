# Contract: Session evidence pack — one-click export (US7)

Conventions: [README.md](./README.md). The flagship compliance deliverable: a
**one-click, self-describing, machine-readable** bundle of a session's full trail
(FR-025…FR-028; SC-011). Permission `audit:read`; redacted by viewer profile;
tenant-scoped. Composed **server-side at export time** (Key Entity "Session Evidence
Pack" — "Composed at export time"); it is **not** a stored entity.

A detected chain break is **surfaced in the pack's `verification`** (`intact: false`)
rather than presenting a clean-looking pack over a tampered chain (FR-027; US7 /
Edge Case "Chain break detected during an evidence-pack export").

---

## GET /orgs/:orgId/audit/sessions/:sessionRef/evidence-pack

`:sessionRef` is the session/room reference (`mediaSessionId`). In **one action** the
server composes and returns the pack.

**200** (`application/json`; `Content-Disposition: attachment; filename="evidence-pack-<sessionRef>.json"`)
```json
{
  "generatedAt": "2026-06-12T10:30:00.000Z",
  "organizationId": "…",
  "session": { "sessionRef": "…", "meetingRef": "…" },

  "timeline": [
    { "id": "…", "sequence": 4102, "action": "lobby.admitted", "createdAt": "…", "...": "..." },
    { "id": "…", "sequence": 4108, "action": "recording.started", "createdAt": "…", "...": "..." }
  ],

  "recording": {
    "items": [
      {
        "recordingId": "…",
        "status": "FINALIZED",
        "startedBy": { "kind": "member", "accountId": "…", "displayName": "Dr. Rao" },
        "startedAt": "…", "stoppedAt": "…", "stopReason": "HOST_STOPPED",
        "contentHash": "sha256-hex…",
        "integrityVerifiedAt": "…", "integrityMismatch": false,
        "accessTrail": [
          { "eventType": "URL_ISSUED", "actor": { "kind": "member", "...": "..." }, "capability": "VIEW", "createdAt": "…" },
          { "eventType": "VIEWED",     "actor": { "kind": "member", "...": "..." }, "createdAt": "…" }
        ]
      }
    ]
  },

  "fileAccess": [],          // seam — feature 010; present-but-empty until 010 lands (FR-026)
  "consent": [],             // seam — feature 012; present-but-empty until 012 lands (FR-026)

  "verification": {
    "intact": true,
    "lastVerifiedSequence": 4213,
    "checkedAt": "2026-06-12T10:30:00.000Z"
  }
}
```

- **Timeline** — the session's chronological audit narrative (the timeline view),
  redacted by role (FR-025).
- **Recording** — composed from 008's `Recording` + `RecordingLifecycleEvent` +
  `RecordingAccessEvent` for this `mediaSessionId`: lifecycle facts, the `contentHash`,
  and the **access trail** (issuance + each use + denial). **Facts only — never media
  content** (FR-025). Absent/`items: []` if the session was not recorded.
- **`fileAccess` / `consent`** — **seams** (FR-026): present-but-empty now so the pack
  shape is final; they **populate automatically** when 010 (file-access events) and
  012 (consent records) land — no pack reshape. Their portions respect redaction.
- **`verification`** — the chain-verification result for the events the pack contains
  (FR-027), so the pack's integrity is provable from the export itself; a break is
  surfaced here (`intact: false` + `brokenAtSequence`).
- **Redaction** (FR-028; US7-AS6): the pack carries metadata/evidence appropriate to
  compliance (timeline, recording metadata/hash, access trail, consent/file-access
  records) but **not** the redacted private content a lower-privilege (support) viewer
  may not see.
- **Read-only / Auditor** (US7-AS5): exporting the pack is a **read**; an Auditor may
  export it and no write occurs.
- **Tenant isolation** (US7-AS5): a session in another org → `404 NOT_FOUND`.

**Errors**: `403 PERMISSION_DENIED` (non-permitted role), `404 NOT_FOUND`
(unknown/foreign session ref).

---

### Notes

- **Format / signing**: at MVP/V1 the pack is a complete, self-describing JSON export
  whose integrity is grounded in the embedded `verification` result + the verifiable
  hash chain it draws from. A separately org-key-signed pack and a rendered PDF
  certificate are **designed-for, not built** (out of scope per spec; the format
  accommodates adding a top-level `signature` / a PDF rendering later without reshape).
- **Heavy sessions**: composed synchronously with bounded paging for V1; a BullMQ
  async job for very large sessions is a designed-for escalation (Deferred
  dependencies), the pack being composed server-side and streamable.

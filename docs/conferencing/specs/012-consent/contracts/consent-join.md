# Contract — Participant session plane + the JOIN gate

`@Public()` surfaces; the 002 `guest_session`/`meeting_host` token is verified
**in-handler** (raw client, scoped by the token's `org` claim — the 004/006/008/010/011
split). The subject acts for **themselves**; no org permission is consulted. Base path:
`/session/{meetingId}/consent`.

This is the headline feature: **a required consent must be accepted before joining;
declining holds the person in the lobby** (US1/C1). The server-authoritative gate is the
**media credential issuance** point (feature 004 `mintToken`) — the prompt below is the
participant-facing surface, and the gate is the non-bypassable backstop.

---

## GET `/session/{meetingId}/consent/required` — the meeting's required notices for me

**Auth**: the session token (Bearer or `?sessionToken=`). **Not audited** (a self-read).
Resolves the subject from the token and returns the **required-consent determination**
(data-model §8) for this person: the set of policies whose **latest effective version**
they must accept, with each notice's localized content and the subject's current standing.

Response `200` (`RequiredConsentDto`):

```jsonc
{
  "meetingId": "…",
  "items": [
    {
      "policyId": "…",
      "policyKey": "therapy.telehealth_consent",
      "vertical": "THERAPY",
      "requiredVersionId": "…",
      "version": 2,                                 // the currently-effective version
      "bodyI18nKey": "consent.therapy.telehealth.body.v2",
      "bodyByLocale": { "en": "…", "hi": "…" },     // org overrides if any; else render the i18n key
      "acknowledgmentLabelI18nKey": "consent.therapy.telehealth.ack",
      "standing": "REQUIRED"                          // REQUIRED (no outstanding accept) | ACCEPTED (already satisfied)
    }
  ],
  "allSatisfied": false                                // true ⇒ consent does not block this person's join
}
```

A meeting with **no** required policy returns `{ items: [], allSatisfied: true }` (the
safe default — consent not required ⇒ not blocked, US1-AS4). A person who already accepted
the latest effective version sees `standing: "ACCEPTED"` and `allSatisfied: true`
(persistence across reconnects, FR-013).

---

## POST `/session/{meetingId}/consent/accept` — accept a required notice

**Auth**: the session token (body). **Audit**: `consent.accepted`. Creates an **immutable**
`ConsentRecord(decision = ACCEPT)` naming the subject, the **exact policy + version**, the
acting party (= subject for first-party), the timestamp, and the correlationId (FR-006).

Request (`AcceptConsentDto`):

```jsonc
{
  "sessionToken": "…",
  "policyVersionId": "…",      // MUST be the currently-effective version (a stale id → 409)
  "correlationId": "…"          // optional; falls back to x-correlation-id
}
```

Response `200` (`ConsentDecisionResultDto`): `{ recordId, decision: "ACCEPT", policyId,
version, subjectKey, createdAt, allSatisfied }`. Once **every** required policy is
accepted, `allSatisfied: true` and consent **no longer blocks** the join (the person may
proceed to media). **Idempotent in effect** (R10): re-accepting the same effective version
returns the current standing without a misleading double-effect.

Errors: `409 CONSENT_VERSION_CONFLICT` (accepting a non-effective/superseded version — an
accept is **version-pinned** and never satisfies a different effective version, the
late-race edge case); `404 CONSENT_POLICY_NOT_FOUND` (unknown/foreign version); `403
INVALID_TOKEN`.

---

## POST `/session/{meetingId}/consent/decline` — decline a required notice

**Auth**: the session token (body). **Audit**: `consent.declined`. Creates an **immutable**
`ConsentRecord(decision = DECLINE)` and **does not connect** the person — they remain
**held in the lobby** with a clear, localized "consent required to join" outcome (composing
with 003's state; C1). They may later **accept** (a fresh record) to proceed; a decline
never silently admits and never drops the requirement (FR-014).

Request (`DeclineConsentDto`): `{ sessionToken, policyVersionId, reason?, correlationId? }`.
Response `200` (`ConsentDecisionResultDto`): `{ recordId, decision: "DECLINE", …,
allSatisfied: false }`.

---

## The server-authoritative JOIN gate (feature 004 `mintToken`)

The participant prompt above is enforced by an **additive seam on the media-credential
path** so it can never be bypassed by skipping the UI (R3). When an admitted identity
requests a media credential (`POST` the existing feature-004 media-token endpoint),
`MediaService.mintToken` — right after its existing `requireAdmitted` default-deny —
consults the **`JOIN_CONSENT_GATE_PORT`** (bound to a safe-default no-op in `MediaModule`,
repointed to 012's `JoinConsentGateAdapter`):

```
evaluateForJoin({ meetingId, occurrenceId, resolvedIdentityKey, isHostToken })
  → { outcome: 'ALLOWED' | 'BLOCKED', requiredPolicyVersionIds: string[] }
```

- **ALLOWED** (no required policy, or the subject has accepted every required latest
  effective version) ⇒ the credential is minted as today.
- **BLOCKED** ⇒ `mintToken` raises **`403 CONSENT_REQUIRED`** (recorded
  `consent.join_denied`); **no media credential is issued** — the person stays held; the
  web shows the consent prompt. (SC-001: 100% of un-accepted joins to a required-consent
  meeting are not connected.)

The media model + the `mintToken` response shape are **unchanged**; the only change to 004
is the new injected port + one call + the safe-default adapter (the exact pattern 008 used
to add `REQUIRED_STEP_GATE_PORT` to recording). The **no-required-consent path** resolves
to `ALLOWED` (the no-op default and the real adapter agree), so a meeting without a consent
policy is **not** gated.

---

## Error envelope

All errors use the shared typed envelope `{ code, message, correlationId }` (Article XI).
Web maps **403 = no DPDP consent** and **409 = invalid state transition** to typed UI. See
[errors.md](./errors.md).

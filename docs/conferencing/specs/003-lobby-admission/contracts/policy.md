# Contract: Auto-admit policy & pre-screening grants (member)

Conventions & codes: [README.md](./README.md). Design: research R3/R4/R5; spec FR-016..FR-018a,
FR-019b, FR-025, FR-025a, FR-031; US3, US4; Clarifications C1.

Member control plane: Bearer **access token** + `@OrgScoped()`. Auto-admit rules may be org-wide
(`/orgs/:orgId/lobby/auto-admit-rules`) or meeting-scoped
(`/orgs/:orgId/meetings/:meetingId/lobby/auto-admit-rules`). Pre-screening grants are always
meeting-scoped.

---

## Auto-admit rules

Permission for all rule mutations: `lobby:policy:manage` (OWNER/ADMIN org-wide; HOST for own
meetings). Reads: `lobby:read`.

### POST /orgs/:orgId[/meetings/:meetingId]/lobby/auto-admit-rules

Create a rule. At least one of `matchRole` / `matchInviteStatus` MUST be set (both null → 400).

**Request**

```jsonc
{ "matchRole": "ASSISTANT",          // optional; an OrgRole
  "matchInviteStatus": "INVITED",    // optional; "INVITED" | "UNKNOWN"
  "outcome": "ADMIT" }               // "ADMIT" | "HOLD"  (HOLD wins over ADMIT — FR-018/C1)
```

| Status | Body / code | When |
|---|---|---|
| 201 | `{ "rule": AutoAdmitRuleDto }` | rule created (FR-016). |
| 400 | `VALIDATION_FAILED` | both match conditions null, or bad enum. |
| 403 | `PERMISSION_DENIED` | lacks `lobby:policy:manage`. |
| 404 | `NOT_FOUND` | unknown/foreign org/meeting. |

**Audit**: `lobby.policy_updated` (newValue = the rule).

### GET /orgs/:orgId[/meetings/:meetingId]/lobby/auto-admit-rules

Permission: `lobby:read`. **200** `{ "items": AutoAdmitRuleDto[] }` — org-wide plus (when meeting
path) meeting-specific rules, with the resolution note that meeting rules override org defaults and
the fixed precedence is **lock > HOLD > ADMIT > default-hold** (C1, documented, not stored).

### PATCH /orgs/:orgId[/meetings/:meetingId]/lobby/auto-admit-rules/:ruleId

Permission: `lobby:policy:manage`. Body: any of `matchRole`, `matchInviteStatus`, `outcome`,
`enabled`. **200** `{ "rule": AutoAdmitRuleDto }`; 404 unknown/foreign. **Audit**:
`lobby.policy_updated` (old/new).

### DELETE /orgs/:orgId[/meetings/:meetingId]/lobby/auto-admit-rules/:ruleId

Permission: `lobby:policy:manage`. **204**; 404 unknown/foreign. **Audit**: `lobby.policy_updated`
(oldValue = the removed rule).

`AutoAdmitRuleDto = { id, scope: "ORG"|"MEETING", meetingId: string|null, matchRole: OrgRole|null, matchInviteStatus: "INVITED"|"UNKNOWN"|null, outcome: "ADMIT"|"HOLD", enabled, createdAt }`.

### Rule semantics (SC-005, C1)

- **Default-deny**: an arrival matched by **no** ADMIT rule is held; absence of a rule never admits
  (FR-017/US3-AS3).
- **Precedence**: room lock > any matching HOLD > any matching ADMIT > default-hold — deterministic
  (FR-018/US3-AS4). A locked room refuses even an ADMIT-matching arrival (FR-015/US3-AS5).
- **Invite status**: an `INVITED`-keyed ADMIT rule admits recognized invitees while `UNKNOWN`
  link-holders are held (US3-AS2/US6-AS3); indeterminate invite status is `UNKNOWN` (FR-018a/US6-AS4).

---

## Pre-screening grants

Lets a specific assistant act on a specific meeting's queue (FR-019b). Permission:
`lobby:policy:manage` (host of the meeting, or owner/admin).

### POST /orgs/:orgId/meetings/:meetingId/lobby/prescreening-grants

**Request** `{ "assistantAccountId": "<uuid>" }`

| Status | Body / code | When |
|---|---|---|
| 201 | `{ "grant": PreScreeningGrantDto }` | the assistant may now view/act on this queue (FR-019b/US4-AS1). |
| 409 | `INVALID_LOBBY_STATE` | a live grant already exists for (meeting, assistant) (idempotency conflict — Article XII). |
| 400 | `VALIDATION_FAILED` | `assistantAccountId` is not an ACTIVE member of the org. |
| 403 | `PERMISSION_DENIED` | lacks `lobby:policy:manage`. |
| 404 | `NOT_FOUND` | unknown/foreign meeting. |

**Audit**: `lobby.prescreen_granted` (grantedBy, assistant).

### GET /orgs/:orgId/meetings/:meetingId/lobby/prescreening-grants

Permission: `lobby:read`. **200** `{ "items": PreScreeningGrantDto[] }` (live grants).

### DELETE /orgs/:orgId/meetings/:meetingId/lobby/prescreening-grants/:grantId

Revoke a grant. Permission: `lobby:policy:manage`. **204**; 404 unknown/foreign.

| Effect | Detail |
|---|---|
| Immediate authority end (FR-025a/US4 edge) | The assistant's subsequent queue actions are refused `PRESCREEN_NOT_GRANTED`; any of that assistant's **un-acted/pending** decisions do not take effect (the host retains control). |

**Audit**: `lobby.prescreen_revoked`.

`PreScreeningGrantDto = { id, meetingId, assistantAccountId, grantedByAccountId, createdAt, revokedAt: string|null }`.

### Grant semantics (SC-007, SC-008)

- An assistant **without** a live grant is denied every queue write (`PRESCREEN_NOT_GRANTED`, 403)
  and the denial is recorded (`lobby.action_denied`) — default-deny (FR-019b/US4-AS2).
- A granted assistant's view withholds host-only intake fields (field-level access control — see
  [admission.md](./admission.md), FR-024/SC-007).
- The host always overrides a granted assistant (see [admission.md](./admission.md) `…/override`,
  FR-025/SC-008).

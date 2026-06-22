# Quickstart: Meeting Access Hardening (028)

How to exercise feature 028 locally via its REAL endpoints. No live SFU (the `HostRoleEffectPort` default is a non-connecting no-op; the authoritative role flips in the grant ledger). References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md); does not duplicate field lists or implementation bodies.

## Prerequisites

- Postgres dev cluster on `localhost:5434` (Postgres.app — see the local-db-setup memory; no Docker on this machine).
- From repo root: `pnpm install` (regenerates the Prisma client).
- `DATABASE_URL=postgresql://videomeet:videomeet@localhost:5434/videomeet` for DB-hitting commands.

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev
```
Adds the `MeetingHostGrantType` enum, the `MeetingPasscode` / `MeetingInvitee` / `MeetingHostGrant` / `ProcessedReproof` models, the five additive `JoinLink` columns (`passcodeHash`, `boundInviteeId`, `bindingConsumedByIdentityKey`, `bindingConsumedAt`, `reproofRequired`), the `Organization` back-relations, and the append-only triggers (`meeting_host_grant_*`, `processed_reproof_*`). Migration dir: `packages/database/prisma/migrations/20260620121104_028_meeting_access_hardening/`.

## 2. Configure env (safe dev defaults)

In `apps/api/.env` (documented in `.env.example`):
```
MEETING_PASSCODE_MIN_LEN=6        # minimum raw passcode length (422 PASSCODE_TOO_SHORT below it)
MEETING_REPROOF_ENABLED=true      # the reconnect re-proof kill-switch (US3)
```

## 3. Regenerate the API contract + client (after the controllers exist)

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first
```
The frontends consume `@repo/api-client` ONLY (Article XIX). Commit `packages/api-client/src/schema.ts`.

## 4. Set a per-meeting passcode and join through it (US1)

Auth: admin plane, `@RequirePermission('meeting:update')` (Owner/Admin org-wide; a HOST own-scoped to their meetings).

1. `POST /orgs/{orgId}/meetings/{meetingId}/access/passcode` body `{ "passcode": "hunter2!" }` → `200 PasscodeStateDto` (`{ id, meetingId, active: true, rotatedAt, revokedAt }`). The raw passcode is NEVER returned.
   - A passcode shorter than `MEETING_PASSCODE_MIN_LEN` → **422 PASSCODE_TOO_SHORT**.
2. Bind a passcode-gated link: `POST /orgs/{orgId}/meetings/{meetingId}/access/invitees` body `{ "label": "Client A", "role": "PARTICIPANT", "withPasscode": true }` → `200 CreateBindingResponseDto` (`{ inviteeId, joinLinkId, url, label }`). The `url` (raw bound link) is shown ONCE.
3. Join with the passcode: `POST /join/participant` body `{ "token": <token from url>, "displayName": "Client A", "passcode": "hunter2!" }` → **201** (guest token issued).
   - No passcode / wrong passcode → **403 PASSCODE_INVALID**.
4. Rotate: `POST …/access/passcode` `{ "passcode": "newpass2" }` → `200` (`rotatedAt` set). A NEW link bound after rotation requires `newpass2`; a link bound BEFORE rotation keeps working with the snapshot passcode it was issued with.
5. Revoke: `DELETE /orgs/{orgId}/meetings/{meetingId}/access/passcode` → `200` (`active: false`). A link bound after revoke is passcode-less.

## 5. Bind a join link to one invitee — anti-leak / anti-impostor (US2)

1. Create a bound link (as in §4 step 2, omit `withPasscode` for a passcode-less binding).
2. Identity A redeems: `POST /join/participant` `{ token, displayName: "Person A" }` → **201** (the binding is consumed by A; audited `meeting_access.binding_consumed`).
3. A SECOND distinct identity B on the SAME (forwarded) link → **403 LINK_BINDING_VIOLATION** (audited `meeting_access.binding_violation`). The forwarded link is therefore single-identity.
4. A legacy UNBOUND link (a normal 002 participant link) is unaffected — any identity may redeem (backward-compat, FR-009).
5. List: `GET /orgs/{orgId}/meetings/{meetingId}/access/invitees` (`meeting:read`) → `InviteeListDto` (`{ invitees: [{ id, label, boundJoinLinkId, revoked }] }`).
6. Revoke a binding: `DELETE /orgs/{orgId}/meetings/{meetingId}/access/invitees/{inviteeId}` (`meeting:update`) → **204**.

## 6. Guest reconnect re-proof — no lock/queue bypass (US3)

1. Bind a reproof-required, passcode-gated link: `POST …/access/invitees` `{ label, role: "PARTICIPANT", withPasscode: true, reproofRequired: true }`.
2. Join with the passcode, then begin waiting: `POST /lobby/arrivals` `{ sessionToken }` → admitted. Simulate a drop (the 004 connection-lost state).
3. Reconnect WITHOUT a proof: `POST /lobby/arrivals` `{ sessionToken }` → **403 REPROOF_REQUIRED** (audited `meeting_access.reproof_refused`).
4. Reconnect with a WRONG proof: `{ sessionToken, reproof: "wrong" }` → **403 REPROOF_REQUIRED**.
5. Reconnect with the VALID proof (the passcode): `{ sessionToken, reproof: "hunter2!" }` → **201** (re-admitted; audited `meeting_access.reproof_succeeded`, exactly-once `ProcessedReproof` row).
6. Idempotent: a 2nd reconnect by the SAME identity needs no fresh proof → **201** (the ledger row is honored).
7. No bypass (SC-002): lock the room, then reconnect with the VALID proof → **409 ROOM_LOCKED** — the lock check runs BEFORE re-proof.

## 7. Co-host / promote-to-host / host transfer (US4)

Surface: `@Public` in-call, the 002 session token verified in-handler. Bring a host + a connected participant onto the media plane first; capture the participant's `resolvedIdentityKey` (`guest:<id>` / `acct:<id>`).

1. Before promotion: `getRoom` for the participant → `selfRole = PARTICIPANT`.
2. Promote: `POST /session/{meetingId}/host/promote` body `{ "sessionToken": <host token>, "granteeResolvedIdentityKey": "<key>" }` → `200 HostGrantResultDto` (`{ grantId, grantType: "CO_HOST", granteeResolvedIdentityKey }`). An append-only `CO_HOST` grant is recorded (`supersededAt` null).
3. After promotion: the participant's `getRoom` / next media-token mint → `selfRole = HOST` (resolved via `HOST_ROLE_PORT`).
4. A NON-host attempt (the participant promotes themselves) → **403 HOST_ROLE_DENIED** (audited `meeting_access.host_grant_denied`).
5. Transfer: `POST /session/{meetingId}/host/transfer` `{ sessionToken: <host token>, granteeResolvedIdentityKey: "<key>" }` → `200` (`grantType: "PRIMARY_TRANSFER"`). The new host resolves `HOST`; the OLD link host is no longer primary (a further transfer by them → **403 HOST_ROLE_DENIED**).
6. The new host transfers onward to a third identity → **200** (their own prior `PRIMARY_TRANSFER` is superseded). Re-transferring an already-superseded grant → **409 HOST_GRANT_CONFLICT**.

## 8. Tamper-evidence + audit completeness

1. Append-only: a raw `UPDATE` of a `MeetingHostGrant` (other than the supersession stamp) and any `DELETE` are refused at the DB level; `ProcessedReproof` refuses all `UPDATE`/`DELETE` (SC-003).
2. Tenant isolation: addressing another org's meeting under a foreign `:orgId` → **404**; a HOST setting a passcode on a meeting they do not host → **404**.
3. PII-free audit: every `meeting_access.*` event payload carries ids/labels/state only — never the raw passcode/token/proof.

## 9. Run the gates (all green before report)

```bash
DATABASE_URL=postgresql://videomeet:videomeet@localhost:5434/videomeet pnpm gate
```
Targeted spec: `apps/api/test/access.spec.ts` (US1–US4 accept + negatives, reconnect-no-bypass, append-only, tenant isolation, audit completeness). Helpers: `apps/api/test/access-helpers.ts`.

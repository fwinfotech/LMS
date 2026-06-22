# Quickstart: Tele-Law Privilege & Evidence (030)

How to exercise feature 030 locally against its REAL endpoints. The byte-level egress
redaction is **mock/no-live** (`PRIVILEGE_REDACTION_PORT` bound to
`MockPrivilegeRedactionAdapter`) — the served manifest excludes the privileged span regardless,
so the US2 invariant holds today. References [data-model.md](./data-model.md),
[contracts/](./contracts/), and the [plan](./plan.md); does not duplicate field lists or
implementation bodies.

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (DB `videomeet`); `pnpm install` (regenerates
  the Prisma client via `postinstall`).
- Set the DB URL for DB-hitting commands:
  `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 030_privilege_evidence
```
Adds `RecordingPrivilegeInterval`, `PrivilegeIntervalEvent`, `SealedSession`,
`SealedSessionAccessEvent` + the 3 enums + the `Organization`/`MediaSession` back-relations,
plus the two append-only trigger pairs (`privilege_interval_event` +
`sealed_session_access_event` no_update/no_delete) appended in the migration tail and mirrored
in `prisma/migrations-extra/append_only.sql`. Verify the change is additive:
```bash
pnpm --filter @repo/database exec prisma migrate status
```

## 2. Configure env (mock/no-live defaults)

All have safe dev defaults:
```
PRIVILEGE_RESOLVE_SWEEP_ENABLED=false   # tests invoke resolvePending() directly (Article X)
```
The redaction port is bound to `MockPrivilegeRedactionAdapter` (no env, no live media effect).

## 3. Regenerate the API contract + client

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```
The frontends consume the regenerated `@repo/api-client` only (Article XIX). Commit
`packages/api-client/src/schema.ts`.

## 4. Mark a privilege interval (US1 — happy path)

Auth: **host session token** (the 002 `meeting_host` token), `@Public()` surface — the token
is verified in-handler. Prerequisite: a live `MediaSession` (a connected host) and, for US2, an
ACTIVE recording.

1. `POST /session/{meetingId}/privilege/mark/start`
   `{ sessionToken, label?: "privilege.attorney_client", reason?: "consult" }`
   → **200** `PrivilegeIntervalDto` with `endedAt: null` (OPEN). The room receives a
   `privilegeState` indicator broadcast (`privilegeOpen: true`); a `MARKED_OPEN` custody row +
   a `privilege.marked` audit event are written.
2. `POST /session/{meetingId}/privilege/mark/stop` `{ sessionToken }`
   → **200** with `endedAt` set; `MARKED_CLOSED` custody + `privilege.mark_closed` audit + the
   deferred redaction outcome (`REDACTION_APPLIED` via the mock); indicator re-broadcast.
3. `GET /session/{meetingId}/privilege` (token as `Bearer`)
   → **200** `PrivilegeStateDto` `{ privilegeOpen, activeIntervalId, sealed }` — drives the
   indicator on join.

Guard cases:
- A SECOND `mark/start` while one is OPEN → **409** `PRIVILEGE_ALREADY_OPEN` (one-open guard);
  exactly one OPEN interval remains.
- `mark/stop` with no OPEN interval → **409** `PRIVILEGE_NOT_OPEN`.
- A NON-host (guest) `mark/start` → **403** `PRIVILEGE_NOT_PERMITTED` + a `privilege.mark_denied`
  audit event; **no** interval is created (default-deny, server-side re-checked).

## 5. Read the served manifest — the US2 invariant

Auth: a host/guest session token OR an org member access token, as a `Bearer`. `@Public()`.

1. With the interval from §4 marked + closed, stop the recording (008 finalize), then
   `GET /recordings/{recordingId}/manifest`
   → **200** `RecordingManifestDto` `{ recordingId, capturedStartedAt, capturedEndedAt,
   segments[], hasPrivilegedExclusion }`.
2. **THE INVARIANT (SC-001):** the privileged span `[startedAt, endedAt)` is **provably absent**
   from every `segments[]` entry; `hasPrivilegedExclusion` is `true`.
3. **Fail-closed:** if an interval is still OPEN at read time, no discoverable segment extends
   past the OPEN interval's start — it excludes to the captured end.
4. **No privilege → full span:** with no interval marked, `hasPrivilegedExclusion` is `false`
   and `segments` is the single full captured span (the non-weakening registry default).

## 6. Seal / unseal a session (US3 — default-deny evidence gate)

Auth: **host session token** for seal/unseal; the manifest read is gated by the seal.

1. `POST /session/{meetingId}/seal` `{ sessionToken, reason?: "in_camera" }`
   → **200** `SealedSessionDto` `{ status: "SEALED", sealedAt, unsealedAt: null }`; a `SEALED`
   custody row + `privilege.sealed` audit; the room indicator shows `sealed: true`. Idempotent
   (a re-seal flips status back to SEALED).
2. A **guest** reads the sealed recording's manifest
   (`GET /recordings/{recordingId}/manifest`) → **403** `SEALED_SESSION_ACCESS_DENIED` + an
   `ACCESS_DENIED` custody row + `privilege.seal_access_denied` (recorded BEFORE the 403).
3. The **host** reads it → **200**, recorded `ACCESS_GRANTED`. An org **ADMIN/OWNER** (member
   access token) reads it → **200**.
4. `POST /session/{meetingId}/unseal` `{ sessionToken }` → **200** `{ status: "UNSEALED" }`;
   the guest manifest read is now **200** (access restored).

Guard cases:
- A non-host (guest) `seal` / `unseal` → **403** `SEAL_NOT_PERMITTED`.
- `unseal` when never sealed → **409** `SESSION_NOT_SEALED`.

## 7. Resolve-on-session-end (US1/FR-006)

The OPEN-interval-on-ended-session sweep is server-authoritative and idempotent.

1. With an OPEN interval on an ENDED `MediaSession`, drive the sweeper directly (test/dev):
   `app.get(PrivilegeResolveSweeper).resolvePending()` → the interval is closed
   `RESOLVED_ON_END` (a `RESOLVED_ON_END` custody row + `privilege.resolved_on_end` audit + the
   redaction outcome). No un-redacted privileged span persists past a host disconnect.
2. A second `resolvePending()` is an idempotent no-op (the interval is already closed; no
   second `RESOLVED_ON_END`).

## 8. Tenant isolation (FR-008)

1. Org B's host token presented against org A's meeting id (`mark/start` / `seal`) → **404**
   (the token's `org` claim never matches).
2. Org B's admin reading org A's recording manifest → **404** (a cross-org recording is
   `findFirst({ id, organizationId })` → null → NOT_FOUND).

## 9. Run the gates (all green)

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r typecheck && pnpm -r lint && pnpm -r build && pnpm -r test
```
Targeted spec files:
[`us1-privilege-marking.spec.ts`](../../apps/api/test/us1-privilege-marking.spec.ts),
[`us2-privilege-manifest-exclusion.spec.ts`](../../apps/api/test/us2-privilege-manifest-exclusion.spec.ts)
(THE invariant),
[`us3-sealed-session-access.spec.ts`](../../apps/api/test/us3-sealed-session-access.spec.ts),
[`privilege-append-only.spec.ts`](../../apps/api/test/privilege-append-only.spec.ts),
[`privilege-tenant-isolation.spec.ts`](../../apps/api/test/privilege-tenant-isolation.spec.ts),
[`privilege-resolve-sweep.spec.ts`](../../apps/api/test/privilege-resolve-sweep.spec.ts),
[`privilege-owned-seam.spec.ts`](../../apps/api/test/privilege-owned-seam.spec.ts).

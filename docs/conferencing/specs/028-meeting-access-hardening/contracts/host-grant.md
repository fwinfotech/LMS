# In-call host-grant plane — promote co-host / transfer primary host (US4)

`HostGrantController` — base path `/session/:meetingId/host`. Both routes `@Public`: the 002 `meeting_host` / `guest_session` session token is verified IN-HANDLER (`HostGrantService.resolvePrincipal`) and scoped by its `org` claim on the RAW `PrismaClient` (a guest/host token carries no `@OrgScoped` member request — the 004/005/027 media split). **Default-deny:** only the CURRENT primary host may act.

The "current primary host" = the 002 link host who has NOT been transferred away, OR the live holder of a `PRIMARY_TRANSFER` grant. A `CO_HOST` grantee is NOT a primary host. The grantee MUST be a live participant of the meeting's media session (`resolveGrantee` → `404 NOT_FOUND` otherwise).

---

## POST `/session/:meetingId/host/promote` — promote a participant to co-host

- **Auth:** `@Public` (session token in body). **Code:** `200`.
- **Request (`HostGrantDto`):**
  | field | type | rules |
  | --- | --- | --- |
  | `sessionToken` | string | required, length 1–4096; the acting host's `meeting_host` / `guest_session` JWT |
  | `granteeResolvedIdentityKey` | string | required, length 1–200; the grantee's `resolvedIdentityKey` (`acct:<id>` \| `guest:<id>`) |
- **Response (`HostGrantResultDto`):** `{ grantId: uuid, grantType: "CO_HOST", granteeResolvedIdentityKey: string }`. An append-only `CO_HOST` grant is recorded (`supersededAt` null). The grantee resolves `HOST` on their next credential mint / `getRoom` (via `HOST_ROLE_PORT`).
- **Errors:** `403 HOST_ROLE_DENIED` (a non-primary-host attempt, recorded `meeting_access.host_grant_denied`); `403 INVALID_TOKEN` (bad/foreign token); `404 NOT_FOUND` (token meeting ≠ `:meetingId`, or the grantee is not a live participant).
- **Audit:** `meeting_access.host_grant_promoted`.
- **Deferred effect:** the live SFU re-grant of an already-connected session is a no-op tonight (`HostRoleEffectPort` default); the authoritative flip is the grant ledger.

## POST `/session/:meetingId/host/transfer` — transfer primary host

- **Auth:** `@Public` (session token in body). **Code:** `200`.
- **Request (`HostGrantDto`):** same shape as promote.
- **Response (`HostGrantResultDto`):** `{ grantId: uuid, grantType: "PRIMARY_TRANSFER", granteeResolvedIdentityKey: string }`. A new `PRIMARY_TRANSFER` grant is appended; the acting host's prior live `PRIMARY_TRANSFER` (if any) is superseded in the same transaction (the exactly-once `supersededAt` stamp). The new host resolves `HOST`; the prior host loses primary authority.
- **Errors:** `403 HOST_ROLE_DENIED` (not the current primary host — e.g. the original link host after they were transferred away); `409 HOST_GRANT_CONFLICT` (the acting host's prior grant was already superseded — lost the conditional-update race); `403 INVALID_TOKEN`; `404 NOT_FOUND` (grantee not a live participant / meeting mismatch).
- **Audit:** `meeting_access.host_grant_transferred` (carries `supersededGrantId`).

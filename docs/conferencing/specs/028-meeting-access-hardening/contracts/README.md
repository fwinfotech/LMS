# Contracts — Meeting Access Hardening (028)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with `class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client` (`pnpm --filter @repo/api-client generate`). Frontends consume **`@repo/api-client` only** (Article XIX). This README is the human-readable per-feature excerpt of that one machine-readable contract.

028 has TWO surfaces and EXTENDS two existing (002) join endpoints; no new RBAC permission is introduced.

## Surfaces

| File | Surface | Auth | Permission / gate |
| --- | --- | --- | --- |
| [access-admin.md](./access-admin.md) | Set/rotate/revoke the per-meeting passcode (US1) + create/list/revoke invitee bindings (US2) | Bearer session token | `@OrgScoped` + `meeting:update` (writes) / `meeting:read` (reads); Owner/Admin org-wide, Host own-scope |
| [host-grant.md](./host-grant.md) | In-call promote-to-co-host / transfer-primary-host (US4) | 002 `meeting_host` / `guest_session` token (verified in-handler) | `@Public`; default-deny to the current primary host |
| [join-and-reproof.md](./join-and-reproof.md) | The EXTENDED 002 join endpoints (passcode + binding gates) and the EXTENDED 003 reconnect (re-proof, US3) | join token / session token | `@Public` |
| [errors.md](./errors.md) | The error codes 028 adds + reuses | — | — |

## Cross-cutting conventions

- **Tenant isolation (Article VII).** Admin routes are `@OrgScoped` (`/orgs/:orgId/meetings/:meetingId/access/...`) over `TenantPrismaService`; a foreign `:orgId`/`:meetingId` → **404**. A HOST is own-scoped at the service layer (`hostScopeAccountId`) — a meeting they do not host → **404** (writes) or an empty list (read). The `@Public` in-call/reconnect paths resolve the org from the verified token's `org` claim on the RAW `PrismaClient`; a mismatch → **404**/**403 INVALID_TOKEN**.
- **DB-authoritative gates (Article X).** The passcode + binding gates read the authoritative `JoinLink` columns; the token `bnd`/`pcr` claims are HINTS only. No client-trusted token claim authorizes.
- **Default-deny.** A non-permitted admin actor → **403 PERMISSION_DENIED** (the RBAC guard). The in-call host-grant surface refuses any non-primary-host → **403 HOST_ROLE_DENIED** (recorded).
- **Idempotency / invalid transitions (Article XII).** Link binding is a compare-and-set (the same identity is idempotent; a different identity is **403**). Re-proof is exactly-once via the append-only `ProcessedReproof` ledger. A re-transfer of a superseded host grant → **409 HOST_GRANT_CONFLICT**.
- **Append-only (Article XIV / SC-003).** `MeetingHostGrant` and `ProcessedReproof` are tamper-evident at the DB level (triggers refuse DELETE; `ProcessedReproof` refuses all UPDATE; `MeetingHostGrant` permits only the exactly-once supersession stamp).
- **Audit (Article XIV / FR-007).** Every transition emits a `meeting_access.*` event through the unchanged `AuditRecorder` (the 009 hash-chained store), PII-free — never the raw passcode/token/proof.
- **Redaction (Article XIII).** The raw passcode (`MeetingPasscode.passcodeHash` = sha256), the raw re-proof (`ProcessedReproof.proofHash` = sha256), and the raw bound link `url` (returned ONCE at creation) are never re-readable, logged, or audited.
- **Validation (Article XVII).** Global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). Every DTO carries explicit `@ApiProperty({ type })` (the tsx/esbuild no-decorator-metadata gotcha).

## Permissions used (no new permission added)

| Permission | Used by | Roles | Mutating? |
| --- | --- | --- | --- |
| `meeting:update` | set/rotate/revoke passcode; create/revoke invitee binding | Owner, Admin (org-wide), Host (own meetings) | Yes |
| `meeting:read` | list invitees | Owner, Admin, Auditor (org-wide), Host (own meetings) | No |

Machine/role authority for the in-call host-grant surface is NOT an RBAC permission — it is "the current primary host of this meeting" enforced at the service layer (the link host or the live `PRIMARY_TRANSFER` holder).

## Error codes (added to `apps/api/src/common/error-codes.ts`)

| Code | HTTP | Meaning |
| --- | --- | --- |
| `PASSCODE_INVALID` | 403 | A join presented a wrong/missing per-meeting passcode (FR-002, default-deny) |
| `PASSCODE_TOO_SHORT` | 422 | A set/rotate supplied a passcode shorter than `MEETING_PASSCODE_MIN_LEN` |
| `LINK_BINDING_VIOLATION` | 403 | A 2nd distinct identity attempted to redeem a bound link (FR-003, anti-impostor) |
| `REPROOF_REQUIRED` | 403 | A reconnecting guest must re-present a valid proof and did not (FR-004, no bypass) |
| `HOST_ROLE_DENIED` | 403 | A non-primary-host attempted to promote a co-host / transfer host (FR-005, default-deny) |
| `HOST_GRANT_CONFLICT` | 409 | Re-transferring an already-superseded host grant (FR-005, invalid transition) |
| `MEETING_INVITEE_NOT_FOUND` | 404 | Unknown invitee id OR another org's (indistinguishable — tenant isolation) |
| `MEETING_PASSCODE_NOT_FOUND` | 404 | No active passcode to rotate/revoke for this meeting |
| `INVITEE_LABEL_TAKEN` | 409 | An invitee with this label already exists for the meeting (`@@unique([meetingId, label])`) |

Reused: `NOT_FOUND` (404, tenant isolation), `PERMISSION_DENIED` (403, RBAC), `INVALID_TOKEN` (403, in-call token), `ROOM_LOCKED` (409, the unchanged 003 lock check that precedes re-proof), `VALIDATION_FAILED` (400).

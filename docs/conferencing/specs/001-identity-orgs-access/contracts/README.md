# API Contracts: Identity, Organizations & Access Control (001)

These documents are the design contract for the feature's HTTP surface. The **executable**
contract remains the OpenAPI 3.1 document emitted by `@nestjs/swagger`
(`pnpm --filter @repo/api openapi:emit`) per Article XI — these files define what that
document must contain; if they ever disagree, the emitted OpenAPI wins and these files get
fixed. Clients are generated (`pnpm --filter @repo/api-client generate`); no hand-written
request/response types anywhere (Article XIX).

## Files

| File | Surface |
|---|---|
| [auth.md](./auth.md) | Sign-up, email verification, sign-in, MFA challenge, refresh, sign-out, password forgot/reset |
| [account.md](./account.md) | `/me`: profile, password, email change, sessions, MFA enrollment & recovery codes, terms, export, erasure |
| [organizations.md](./organizations.md) | Org create/read/update, domain restrictions, member directory, role change, revocation, MFA reset / forced password reset |
| [invitations.md](./invitations.md) | Invitation create/list/revoke, public preview, acceptance |
| [guests.md](./guests.md) | Guest join authorizations, guest identify/resume |
| [audit-events.md](./audit-events.md) | Identity/access event history (US7) |

## Global conventions

- **Base**: all paths relative to the API origin (dev `http://localhost:3000`). JSON bodies,
  UTF-8. All request DTOs validated by the global `ValidationPipe`
  (`whitelist` + `forbidNonWhitelisted`): unknown properties → `400`.
- **Correlation**: every request/response carries `x-correlation-id` (generated when absent);
  the same id appears in audit events and logs (Article XIII).
- **Auth**: `Authorization: Bearer <accessToken>` (15-min JWT). Endpoints marked **Public**
  need no token. Endpoints marked **Org** additionally require an `ACTIVE` membership in the
  path's `:orgId` and the listed permission from the FR-017 matrix; everything else is
  default-deny (research R8).
- **MFA gate**: permissions flagged *privileged* below are blocked with
  `403 MFA_ENROLLMENT_REQUIRED` until the Owner/Admin actor has MFA enabled (FR-028).
- **Pagination**: cursor-based — request `?limit=` (default 25, max 100) `&cursor=`;
  response `{ "items": [...], "nextCursor": string | null }`.
- **Timestamps**: ISO 8601 UTC strings.

## Error envelope

All non-2xx responses use one shape (global exception filter):

```json
{
  "statusCode": 403,
  "code": "PERMISSION_DENIED",
  "message": "Human-readable, i18n-keyed on the client",
  "correlationId": "8a9f…",
  "details": { "permission": "invitation:create" }
}
```

`code` is a stable machine-readable string from the catalog below — clients branch on `code`,
never on `message`.

## Status-code semantics (binding)

| Status | Meaning here | Notes |
|---|---|---|
| 400 | Malformed/invalid input | incl. `PASSWORD_POLICY_VIOLATION` with specific reason (FR-002) |
| 401 | Not authenticated / bad credentials / bad or expired token presented for auth itself | never reveals whether the email exists |
| **403** | Authenticated but **not permitted** | permission-matrix denial (audited `access.denied`), `MFA_ENROLLMENT_REQUIRED`, `EMAIL_NOT_VERIFIED`, invalid/expired **guest** authorization (permission semantics), invitation email mismatch |
| 404 | Resource not found **or belongs to another organization** | cross-tenant ids are indistinguishable from nonexistent ones (FR-010, research R9) |
| **409** | **Invalid state transition / state conflict** (Article XII) | `INVITATION_EXPIRED`, `INVITATION_NOT_PENDING`, `ALREADY_IN_ORGANIZATION`, `LAST_OWNER`, `ORG_DOMAIN_RESTRICTED`, `EMAIL_ALREADY_REGISTERED`, `MFA_ALREADY_ENROLLED`, `MFA_REQUIRED_FOR_ROLE`, `TOKEN_ALREADY_USED` |
| 429 | Sign-in lockout (FR-003) | `ACCOUNT_LOCKED` + `Retry-After` seconds |

Every 403 produced by the permission guard, and every 409 listed as audited in the per-file
tables, also writes an audit event (FR-013/FR-040).

## Error-code catalog

`VALIDATION_FAILED`, `PASSWORD_POLICY_VIOLATION`, `INVALID_CREDENTIALS`, `ACCOUNT_LOCKED`,
`EMAIL_NOT_VERIFIED`, `INVALID_TOKEN`, `TOKEN_ALREADY_USED`, `TOKEN_EXPIRED`,
`PERMISSION_DENIED`, `MFA_ENROLLMENT_REQUIRED`, `MFA_REQUIRED_FOR_ROLE`,
`INVALID_MFA_CODE`, `MFA_ALREADY_ENROLLED`, `MFA_NOT_ENROLLED`,
`EMAIL_ALREADY_REGISTERED`, `ALREADY_IN_ORGANIZATION`, `NOT_IN_ORGANIZATION`, `LAST_OWNER`,
`INVITATION_EXPIRED`, `INVITATION_REVOKED`, `INVITATION_NOT_PENDING`, `INVITATION_EMAIL_MISMATCH`,
`ORG_DOMAIN_RESTRICTED`, `DOMAIN_ALREADY_LISTED`, `GUEST_AUTHORIZATION_EXPIRED`, `GUEST_AUTHORIZATION_REVOKED`,
`INVALID_REFRESH_TOKEN`, `SESSION_NOT_FOUND`, `NOT_FOUND`.

## Shared DTO shapes

```ts
// PublicAccount — never exposes credentials/secrets (FR-043)
{ id: string; email: string; displayName: string; emailVerified: boolean;
  mfaEnabled: boolean; createdAt: string }

// MembershipView
{ id: string; accountId: string; displayName: string; email: string;
  role: 'OWNER'|'ADMIN'|'HOST'|'ASSISTANT'|'PARTICIPANT'|'AUDITOR';
  status: 'ACTIVE'|'REVOKED'; mfaEnabled: boolean; createdAt: string; revokedAt: string|null }

// InvitationView
{ id: string; email: string; role: OrgRole;
  status: 'PENDING'|'ACCEPTED'|'EXPIRED'|'REVOKED'|'SUPERSEDED';
  invitedBy: { accountId: string; displayName: string };
  createdAt: string; expiresAt: string; statusChangedAt: string }

// TokenPair (sign-in / refresh success)
{ accessToken: string; accessTokenExpiresIn: number; refreshToken: string;
  account: PublicAccount; membership: { organizationId: string; role: OrgRole } | null }

// AuditEventView — see audit-events.md
```

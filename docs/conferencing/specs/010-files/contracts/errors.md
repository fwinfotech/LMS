# Files — Typed error codes (403 / 409 / 422 semantics)

All errors use the established `AppException` typed envelope
(`{ statusCode, code, message }`) surfaced through `@repo/api-client` as typed errors
(Article XIX). Codes are added to `apps/api/src/common/error-codes.ts`. Default-deny:
an ambiguous/non-permitted decision is a **403 + an audit `file.access_denied`** (the
constitution's deny-and-log). The malware gate and expiry/quarantine **override any
grant** (a grant never beats the security boundary).

| HTTP | `code` | When | Audit |
|---|---|---|---|
| **403** | `FILE_NOT_PERMITTED` | Caller may not upload / grant / revoke / finalize, or holds no grant ≥ the requested capability (default-deny), or a grant was **revoked** since URL issuance (in-flight URL stops working, FR-012) | `file.access_denied` |
| **403** | `FILE_SCAN_PENDING` | The version's malware scan is PENDING — not openable by **anyone** incl. grant-holders (FR-007) | `file.access_denied` |
| **403** | `FILE_QUARANTINED` | The file is quarantined (a version's scan FAILED) — never served, **overrides any grant** (FR-008) | `file.access_denied` |
| **403** | `FILE_ACCESS_TOKEN_INVALID` | The signed access token is bad/forged/cross-org/expired | `file.access_denied` |
| **403** | `UPLOAD_TOKEN_INVALID` | The signed upload token is bad/forged/cross-org | (none) |
| **409** | `FILE_EXPIRED` | The file passed expiry/retention and its blob was deleted (FR-020) | `file.access_denied` |
| **409** | `UPLOAD_AUTHORIZATION_EXPIRED` | The single-use upload authorization expired before the PUT/finalize (FR-002) — no stale write credential lingers | (none) |
| **409** | `UPLOAD_AUTHORIZATION_CONSUMED` | The upload authorization was already used (single-use) | (none) |
| **422** | `FILE_TYPE_NOT_ALLOWED` | The declared type is not in the org allow-list (FR-004) — nothing stored | `file.upload_rejected` |
| **422** | `FILE_TOO_LARGE` | The declared/actual size exceeds the org/plan ceiling (FR-004) — nothing stored | `file.upload_rejected` |
| **422** | `FILE_UNREADABLE` | The stored bytes failed the integrity check on serve (storage-layer corruption/tamper) — treated as unreadable, **not** served as corrupt bytes (FR-018) | `file.integrity_mismatch` |
| **422** | `INVALID_GRANT_SUBJECT` | A grant supplied neither/both of role and user, or an unknown role | (none) |
| **404** | `NOT_FOUND` | The file/version/grant/meeting is not in the caller's org (**tenant isolation** — a cross-org resource is indistinguishable from absent, never a 403 that leaks existence) | (none) |

**409 vs 403 vs 422 rationale.** **403** = a permission/security-boundary denial
(default-deny; the malware gate; a revoked grant) — the caller is *not allowed*.
**409** = an invalid state transition (an expired/consumed authorization; opening an
expired file) — the request conflicts with the resource's *current state* (Article XII
— rejected explicitly, never silently coerced). **422** = the request payload/content
is *invalid* (disallowed type/oversize; unreadable bytes; malformed grant subject).
**404** for a cross-tenant resource (never reveal another org's file exists).

**Cross-tenant on any surface** (upload-into / list / preview / download / grant /
revoke / audit / chat-link-resolve) resolves to **404** (or, for the chat-link adapter,
`accessible:false`) — a member of one org can never act on or observe another org's
files (FR-031/SC-010). Enforced at the data-access layer (the token's org claim on the
public surfaces; `TenantPrismaService` on the admin surfaces), not in handlers.

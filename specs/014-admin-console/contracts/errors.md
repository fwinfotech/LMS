# Contract: Error semantics — Admin Console (014)

Conventions: [README.md](./README.md). All errors use the platform's typed envelope
(feature 001): `{ statusCode, code, message, correlationId }`. Codes below are the
ones this feature introduces or relies on; the generated client surfaces them as
typed errors (403 = denied, 409 = invalid transition) for the admin SPA.

| HTTP | `code` | When | Notes |
|---|---|---|---|
| 400 | `VALIDATION_FAILED` | Malformed body/param (bad enum, non-positive day, unknown `dataClass`, extra field) | Global `ValidationPipe` (whitelist + forbidNonWhitelisted). |
| 400 | `RETENTION_OUT_OF_BOUNDS` | A retention `retentionDays` outside the platform's per-class `min…max` bounds | Nothing is saved; the prior valid value stands (FR-010). |
| 401 | `UNAUTHENTICATED` | Missing/invalid access token | Feature 001 auth. |
| 403 | `PERMISSION_DENIED` | Caller lacks the required permission (e.g. an **Auditor** attempting any config write, a non-Owner/Admin) | Default-deny; the denial is **recorded** (`access.denied`) — Article VI / FR-029. |
| 403 | `MFA_ENROLLMENT_REQUIRED` | An Owner/Admin without MFA attempts a **privileged** write (`org:settings:update`, `retention:manage`, `legalhold:manage`) | The privileged-permission MFA gate (feature 001). |
| 404 | `NOT_FOUND` | Foreign/unknown org id, or a legal-hold `scopeId`/`:id` not in the acting org | Indistinguishable from nonexistent (tenant isolation, Article VII / FR-030). |
| 409 | `LEGAL_HOLD_CONFLICT` | Lifting a hold that is already `LIFTED` (an invalid state transition) | Rejected explicitly, never silently coerced (Article XII). |

## Cross-cutting guarantees

- **Tenant isolation** (FR-030, SC-013): every route is `@OrgScoped()`; a foreign
  org or a scope id belonging to another org returns **404** (never another org's
  data). Enforced at the data-access layer (`TenantPrismaService`), verified across
  **every** console surface.
- **Auditor read-only** (FR-029, SC-012): the Auditor holds only the **read**
  permissions (`org:settings:read`, `retention:read`, `diagnostics:read`,
  `compliance:read`, `audit:read`); **every** config-write route requires a mutating
  permission the Auditor lacks → **403** (recorded). The new mutating permissions
  are in `MUTATING_PERMISSIONS` (and `PRIVILEGED_PERMISSIONS`), so the
  `packages/shared` matrix test proves the Auditor holds none of them.
- **No unaudited config path** (FR-028, SC-011): every owned config write emits its
  audit event **in the same transaction**; if the audit write fails, the change
  rolls back (a config change that cannot be audited is rejected).
- **Diagnostics read-only** (FR-016): there is **no** write route under
  `/diagnostics/**`; content redaction is enforced at serialization (a crafted
  request for a redacted field still does not return it — bypass-proof).
- **Secret scrub** (FR-018, Article XIII): no response (especially diagnostics)
  contains secrets/credentials/tokens/session identifiers; the audit recorder's
  write-time `scrub()` plus the SUPPORT content redaction apply.

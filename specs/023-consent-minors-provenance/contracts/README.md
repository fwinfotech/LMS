# Contracts: Verifiable Parental Consent + Age-Gating (feature 023)

OpenAPI-first (Article XI): these surfaces are declared with `@nestjs/swagger` decorators in `apps/api/src/consent`, emitted into `apps/api/openapi.json` via `pnpm --filter @repo/api openapi:emit`, and consumed by the frontends ONLY through the regenerated `@repo/api-client` (`pnpm --filter @repo/api-client generate`). No frontend hand-writes request/response types. This README is the human-readable per-feature excerpt; the machine-readable contract is the emitted `openapi.json` / `packages/api-client/src/schema.ts`.

Feature 023 is an additive EXTENSION of feature 012's consent surface. It adds **three** admin endpoints to the existing `ConsentAdminController` and **extends two** existing endpoints (the participant accept and the acceptances evidence view/export). It does NOT add a new controller. All request bodies are class-validator DTOs behind the global `ValidationPipe` (`whitelist` + `forbidNonWhitelisted`); explicit `@ApiProperty({ type: … })` everywhere (the no-decorator-metadata gotcha). No DTO ever projects a DOB, a name, the raw acknowledgment text alongside a subject, a token, or another org's data.

## Surfaces

| File | Surface | Auth | Permission / gate |
|---|---|---|---|
| [age-profiles.md](./age-profiles.md) | Declare a subject's age band (idempotent upsert) | session JWT | `@OrgScoped` + `consent:manage` |
| [guardian-verifications.md](./guardian-verifications.md) | Start + complete the guardian-consent ceremony | session JWT | `@OrgScoped` + `consent:manage` |
| [provenance.md](./provenance.md) | Extended participant accept + acceptances evidence (locale/method) | `@Public()` (accept) / session JWT + `consent:read` (evidence) | token-in-handler / `@OrgScoped` |
| [errors.md](./errors.md) | Shared error envelope + 403/404/409/422 semantics | — | — |

## New / extended DTOs

| DTO | Used by | Notes |
|---|---|---|
| `DeclareSubjectAgeDto` | declare age | `subjectType` (ACCOUNT\|GUEST) + `subjectAccountId?`/`subjectGuestId?`, `ageBand`, optional `dateOfBirth` (minimized evidence), optional `correlationId` |
| `SubjectAgeProfileDto` | declare age (response) | `id`, `subjectKey`, `ageBand`, `isMinor`, `updatedAt` — NO DOB surfaced (minimized) |
| `StartGuardianVerificationDto` | start ceremony | subject discriminator + `guardianActorType` (ACCOUNT\|GUEST\|SYSTEM) + guardian id, optional `guardianRelationship`/`method` (PII-free labels) |
| `CompleteGuardianVerificationDto` | complete ceremony | `status` (VERIFIED\|REJECTED), optional `method`, optional `correlationId` |
| `GuardianVerificationDto` | ceremony (response) | `id`, `subjectKey`, `policyId`, `policyVersionId`, `version`, `status`, `guardianRelationship`, `method`, `verifiedAt`, `createdAt` |
| `AcceptConsentDto` (extended) | participant accept | + optional `presentedLocale`, `acknowledgmentText`, `acknowledgmentMethod` |
| `ConsentAcceptanceItemDto` (extended) | acceptances evidence | + `presentedLocale`, `acknowledgmentMethod` (null-safe; raw `acknowledgmentText` NOT surfaced) |

## Cross-cutting conventions

- **Tenant isolation (Article VII).** The admin routes are `@OrgScoped` (`/orgs/:orgId/...`) over `TenantPrismaService`; a foreign `:orgId`/`:id` → **404** `CONSENT_POLICY_NOT_FOUND` (indistinguishable from nonexistent). The participant accept resolves the org from the verified 002 token's `org` claim.
- **Default-deny (Article I/VI).** The ceremony surface requires `consent:manage` (Owner/Admin, MFA-gated); a non-permitted actor → **403** `PERMISSION_DENIED` (the RBAC guard records `access.denied`). Auditor is read-only (no `consent:manage`). The minor gate itself is default-deny: a declared minor with no VERIFIED guardian is BLOCKED.
- **Idempotency / invalid transitions (Article XII).** Age declaration is an idempotent upsert; ceremony start converges on a duplicate → **409** `GUARDIAN_VERIFICATION_CONFLICT`; ceremony complete is idempotent (same-status no-op) and refuses a VERIFIED-revert → **409**. Version pinning is server-resolved (the policy's currently-effective version), never client-asserted.
- **Append-only + tamper-evidence (Article VIII).** A `VERIFIED` `GuardianConsentVerification` cannot revert or be deleted — the `guardian_verification_immutable()` DB trigger `RAISE`s on any such write.
- **Audit (Article XIV).** Declare → `consent.minor_flagged`; start → `consent.guardian_verification_started`; verify → `consent.guardian_verified`; the join block → `consent.minor_consent_blocked`. All PII-free (facts/refs/labels only — NEVER DOB, name, or acknowledgment text) through the 009 hash-chained recorder.
- **Correlation.** Every request carries `x-correlation-id` (or one is generated) flowing to logs + the audit event; DTOs accept an optional `correlationId` that falls back to the header.
- **Accessibility/i18n.** Not an API concern, but every participant-/viewer-facing string the UI renders from these payloads has en + hi keys; `ageBand`/`status` are explicit enums (never color-only).

## Implementation Plan: Enterprise SSO + SCIM

**Branch**: `032-sso-scim` | **Date**: 2026-06-20 | **Spec**: ./spec.md

## Summary

A NEW sibling module `apps/api/src/sso` that adds an enterprise authentication + lifecycle boundary on top of feature 001, mirroring feature 019's machine-auth discipline: an external identity resolves INTO the existing six-role matrix and can never broaden it. Three surfaces: (1) **SSO login (JIT)** — `@Public` `/auth/sso/*` that verifies an assertion via `IdentityProviderPort` (mock, deterministic), resolves the org by the email domain's `SsoConnection`, re-validates via the existing `DomainRestrictionService`, and provisions Account+Membership at the group-mapped role inside one transaction, returning the `/auth/signin` contract; (2) **admin config** — `@OrgScoped` `/orgs/:orgId/sso/*` reusing `integration:read`/`integration:manage` (zero RBAC churn) for connections + group mappings + SCIM-token issuance; (3) **SCIM 2.0** — `@Public` `/scim/v2/Users` authenticated by a per-connection bearer (argon2id, the credential-secret precedent), idempotent provisioning and a deprovision that revokes membership + sessions in one transaction via the existing `SessionService.revokeAllForAccount`. The IdP and the eventual outbound SCIM client are behind ports with deterministic mocks (the LiveKit/Razorpay/calendar precedent); live xml-dsig/JWKS is the explicit follow-up.

## Technical Context

**Language/Version**: TypeScript 5.9 strict (no `any`, `verbatimModuleSyntax`, `exactOptionalPropertyTypes`). Node 24 LTS. ESM (NodeNext, `.js` import specifiers).
**Primary Dependencies**: NestJS 11 (ESM) · Prisma 7.8 (`@prisma/adapter-pg`) · `@nestjs/swagger` 11.4 → OpenAPI 3.1 · class-validator DTOs (admin surface) + **Zod** for inbound SCIM/assertion payloads · `node:crypto` HMAC (mock assertion signing) + argon2id via the existing `credential-secret.ts` helpers (SCIM token at rest) · jose (existing) for the issued access token.
**Storage**: PostgreSQL 17. Additive Prisma models only (`SsoConnection`, `SsoGroupRoleMapping`, `ScimUser`); a partial unique index on `boundDomain` (ENABLED) in `migrations-extra` + the migration tail.
**Testing**: Vitest 4 (unplugin-swc + `.swcrc` for Nest DI); DB-integration via the dev Postgres + `apps/api/test/helpers.ts` (`createOrgWithOwner`, `addMember`, `seedMemberWithSession`, `findAuditEvents`). The IdP is the mock adapter; no live IdP/SCIM client.
**Target Platform**: Linux server (apps/api).
**Project Type**: Web app (NestJS API). No web/admin UI tonight (descoped follow-up).

## Key design decisions

1. **Reuse, don't re-author, the matrix.** Config uses `integration:read`/`integration:manage`; `rbac.test.ts` is untouched. The no-broadening invariant lives in a PURE `role-mapper.ts` (clamp to ceiling, never OWNER) — unit-tested like `assertScopeWithinBounds`.
2. **JIT = the invitation-acceptance transaction, server-authoritative.** Single `$transaction` re-validating domain + single-active-org, creating Account+Membership, then `SessionService.createSession` + `TokenService.signAccessToken` — no new token purpose.
3. **SCIM = the inbound-calendar @Public boundary.** RAW `@Inject(PRISMA)` scoped by the resolved connection's org (NEVER `TenantPrismaService` — request-scope trap), Zod-validated, per-connection bearer auth via `ScimAuthService`, idempotent on `(connection, externalId)` (catch P2002).
4. **Deprovision is structural.** `ScimUser.active=false` + `Membership` REVOKED + `revokeAllForAccount('membership_revoked')` in ONE tx — the memberships.revoke precedent — so the immediate-revoke invariant cannot be forgotten.
5. **No live IdP.** `IdentityProviderPort` + `MockSamlOidcAdapter` (HMAC over a canonical JSON blob, no network). Live SAML/OIDC verification + outbound SCIM reconciliation @Cron are flagged follow-ups behind the frozen port.

## Constitution check

Default-deny (mapper clamp + integration:manage), tenant isolation (org on every row + per-connection token), append-only audit (sso.*/scim.* via unchanged recorder), idempotent server-authoritative provisioning (Article X), adapter-bounded external integration — all satisfied. No new permission ⇒ no matrix risk. The only deferred slice is live cryptographic assertion verification (recorded, behind a port).

## Descoped (follow-ups, not dropped)

Live SAML xml-dsig / OIDC JWKS; outbound SCIM client + reconciliation @Cron sweeper; IdP-initiated SLO; SP metadata publishing; web/admin SSO-config UI; cross-org SSO identity.
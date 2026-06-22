# Contracts — Consent, Notices & Acknowledgments (012)

**Branch**: `012-consent` | **Date**: 2026-06-12 · [plan.md](../plan.md) ·
[data-model.md](../data-model.md)

OpenAPI-first (Article XI): every endpoint here is a NestJS controller annotated with
`@nestjs/swagger` → **OpenAPI 3.1**, emitted by
`pnpm --filter @repo/api openapi:emit` and consumed by frontends **only** through the
generated `@repo/api-client` (Articles XI/XIX). DTOs are `class-validator` /
`class-transformer` classes under the global `ValidationPipe`
(`whitelist` + `forbidNonWhitelisted`); `@ApiProperty({ type })` is explicit (tsx/esbuild
emit no decorator metadata — repo gotcha). All user-facing strings are i18n keys (en +
hi); clients branch on the stable `code`, never the message.

## Surfaces

Two control planes mirror the established 008/010/011 split:

1. **Admin policy plane** — `@OrgScoped` member surfaces guarded by
   `@RequirePermission('consent:read' | 'consent:manage')` over the request-scoped
   `TenantPrismaService` (auto tenant-scoped). Author/version/retire policies; view +
   export acceptances. Owner/Admin manage; Owner/Admin/**Auditor** read (read is
   non-mutating — the Auditor read-only invariant).
2. **Participant session plane** — `@Public()` surfaces; the feature-002
   `guest_session`/`meeting_host` session token is verified **in-handler** (raw client,
   scoped by the token's `org` claim — the 004/006/008/010/011 split), never `@OrgScoped`.
   Fetch the meeting's required notices; accept/decline; withdraw one's own consent.

A third, non-HTTP surface is the **port-adapter plane** — the three consent-gate seam
replacements (008/010/011) + the additive join-gate seam (004) — documented in
[port-adapters.md](./port-adapters.md).

## Files

| File | Surface |
|---|---|
| [policies-admin.md](./policies-admin.md) | Author/list/get/version/retire policies (`/orgs/:orgId/consent-policies*`) — `consent:read`/`consent:manage` |
| [consent-join.md](./consent-join.md) | Participant: fetch required notices + accept/decline; the server-authoritative **join gate** (`/session/:meetingId/consent*`) |
| [consent-withdrawal.md](./consent-withdrawal.md) | Withdraw consent (subject or Admin-on-behalf) + record an erasure request (routed to 014/010 seam) |
| [evidence.md](./evidence.md) | Auditor: acceptances by version (view/export) + the populated **009 evidence-pack consent seam** |
| [port-adapters.md](./port-adapters.md) | The three real gate adapters (recording 008 / files 010 / templates 011) + the additive join gate (media 004) — interfaces UNCHANGED |
| [errors.md](./errors.md) | Typed error codes incl. 403/404/409 semantics |

## Authentication & tenancy summary

| Plane | Auth | Tenancy |
|---|---|---|
| Admin policy | member session (cookie) + `@RequirePermission` | `@OrgScoped` + `TenantPrismaService` (auto) |
| Participant session | 002 `guest_session`/`meeting_host` token in-handler | raw client scoped by the token `org` claim |
| Gate adapters | n/a (server-internal DI) | raw client scoped by the meeting's org |

Cross-tenant access on **any** surface is impossible: a foreign org's policy/version/
record resolves as `404 CONSENT_POLICY_NOT_FOUND` (indistinguishable from nonexistent),
enforced at the data-access layer (Article VII / SC-007).

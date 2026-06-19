# Checklist: requirements — Users & Profiles

**Feature ID:** `010-users-profiles`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-019) has at least one acceptance scenario.
  - P1 → FR-001/002/003/004/005/016/017/019; P2 → FR-006/007/008/009/010/013/017/018;
    P3 → FR-011/012/013/014/015.
- [x] Every success criterion (SC-001…SC-008) is measurable and verified by a test.
  - SC-004 → consent-absent denial invariant (INV-3); SC-005 → tenant-isolation invariants (INV-1/2);
    SC-008 → duplicate-invite dedup + idempotent profile upsert integration.
- [x] No [NEEDS CLARIFICATION] markers remain — each resolved at build time and tracked:
  - Erasure (FR-015): handled here via `UserProfilePiiAdapter` registered with 009's subject-data registry.
  - Avatar formats/size: avatar stored as an http(s) URL until media (013); no upload path owned here.
  - Avatar dependency on 013: deferred — URL field, forward-compatible with a media key.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): `UserProfile`/`Invitation` carry `tenant_id`; all reads tenant-filtered;
  cross-org access returns not-found (INV-1/2).
- [x] Security & authz (Art. V): profile = self-only; people-management = admin-only via
  `canManageMembers`; role assignment rank-bounded via `canManageRole`; public accept + invite rate-limited.
- [x] Privacy/consent (Art. VI): contact phone gated behind `contact_details` purpose; phone dropped on
  persist if consent lost; erasure scrubs profile PII while audit/consent history survive.
- [x] Async/events (Art. VII/XIV): invitation lifecycle emits domain events; role/status events owned by
  008; notifier delivery is a single subscriber (021) with token fallback.
- [x] API semantics (Art. X): machine-readable typed errors (403/409/422), correlation IDs,
  pagination/filter/sort on `/v1/users`, all routes under `/v1`.
- [x] Contract-first (Art. XI): routes in OpenAPI 3.1; `@repo/api-client` regenerated.
- [x] Clean/Hexagonal (Art. XII): domain pure (no NestJS/Prisma); use cases call ports; Prisma behind
  repositories.
- [x] Frontend/a11y (Art. XVI/XIX): profile/people screens via TanStack Query + design system, i18n
  (en/hi), WCAG, light/dark, reduced-motion, timezone-correct (delegated to 030/031).
- [x] Audit (Art. II/IX): invitation issued/accepted/revoked and role/status changes write append-only,
  hash-chained audit records with no PII in the payload.

## Tests (Art. XX)
- [x] Unit (domain/use-cases) present and passing — 10 (invitation lifecycle, profile validators).
- [x] Integration (repos/SQL/adapters) present and passing — 10 (tenant-scoped list, consent-gated phone,
  invite/accept/revoke, dedup, erasure).
- [x] ≥1 safety-invariant test in `test:invariants:gate` — 3 (`users-isolation.invariant.test.ts`).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.

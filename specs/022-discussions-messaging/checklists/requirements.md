# Checklist: Requirements — Discussions & Messaging

**Feature ID:** `022-discussions-messaging`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article. Reflects the **built slice** (threads + posts + staff
> announcements); deferred scope is marked.

## Requirements coverage
- [x] Every **built** functional requirement (FR-001, FR-002, FR-003, FR-008, FR-010, FR-015,
  FR-016) has at least one acceptance scenario / test.
- [x] Every **in-scope** success criterion (SC-001, SC-002, SC-004, SC-005, SC-008) is measurable;
  SC-002 / SC-004 / SC-008 are verified by the invariant test.
- [ ] FR-004…FR-007, FR-009, FR-011…FR-014, FR-017 — **deferred (not implemented)**; tracked in
  spec.md and plan.md Complexity Tracking.
- [x] No unresolved `[NEEDS CLARIFICATION]` for the built slice: thread shape → flat forum;
  announcement targeting → single course. DM-scope and abuse-policy questions are deferred with their
  features.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every thread/post query filtered by `Principal.tenantId`; no
  cross-tenant path (INV-1).
- [x] Security & authz (Art. V): resource-scoped — read/post gated by course ownership / org-admin /
  enrollment; announcements staff-only (INV-2, INV-3).
- [ ] Privacy/consent (Art. VI): n/a in this slice (no DM/PII flows beyond authored course content).
- [ ] Async/events (Art. VII/XIV): **deferred** — no outbox events emitted yet (D-3/D-7).
- [~] API semantics (Art. X): typed errors (403/404) + `/v1` present; **`Idempotency-Key` and cursor
  pagination deferred** (bounded result sizes used instead).
- [~] Contract-first (Art. XI): routes documented in `contracts/routes.md` and tagged for OpenAPI;
  confirm `@nestjs/swagger` doc + `@repo/api-client` regen if a client consumes these (inferred).
- [~] Clean/Hexagonal (Art. XII): rules in `DiscussionsService`; thin controller; **direct Prisma in
  module (no dedicated repository port)** — noted deviation.
- [ ] Frontend/a11y (Art. XVI/XIX): no UI in this slice (deferred to web/mobile features).
- [ ] Audit (Art. II/IX): **deferred** — no append-only audit on announcement/moderation yet.

## Tests (Art. XX)
- [~] Unit: participation/announcement rules covered via the integration invariant test (no separate
  pure-domain unit module in this slice).
- [x] Integration: `discussion.invariant.test.ts` against local Postgres (owner/learner/outsider +
  announcement gating).
- [x] ≥1 safety-invariant test in `test:invariants:gate`: INV-1 (no cross-org), INV-2 (participant
  access), INV-3 (announcement staff-only).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green (discussions tests skip when no test
  DB is configured).

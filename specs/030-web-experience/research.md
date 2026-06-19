# Research: Web Experience (Learner + Instructor)

**Feature ID:** `030-web-experience`

Brief record of the key UI/frontend decisions for the as-built web slice. This feature is a
presentation-layer assembly over already-delivered backend capabilities; it adds no business rules.

## Decisions

- **Presentation-only assembly (no new backend).** All rules stay in the consumed modules (011-024);
  `apps/web` only composes surfaces and reads/writes over the `/v1` API. Rejected: any client-side business
  logic (would violate Art. III/XII and duplicate enforcement).

- **TanStack Query owns server state; no client data store.** Server data is cached and invalidated via
  query keys (`catalog`, `enrollments`, `progress`); only ephemeral UI state (auth/session, theme) lives in
  React Context. Recording lesson completion invalidates `['progress', courseId]`; enrolling invalidates
  `['enrollments']` — so the home reflects changes within seconds (SC-009). Rejected: mirroring server data
  into a Zustand/Redux store (Art. XIX; risks stale duplication).

- **Access token in memory, refresh credential in `localStorage`.** The bearer token never touches
  persistent storage; the refresh credential persists so a returning visitor stays signed in. The transport
  performs a single 401→refresh→retry, then signs out if refresh fails (`lib/api.ts` + `AuthProvider`).
  Rejected: persisting the access token (larger exposure window).

- **Role-aware navigation by JWT claim, display only.** `decodeClaims` reads the `role` claim to pick
  destinations (learners → Dashboard/Catalog; staff → also Teach). The claim is explicitly never trusted for
  authorization — the backend enforces every read (Art. V). Rejected: an extra "who am I" round-trip purely
  for nav (unnecessary; the claim suffices for advisory UI).

- **Typed-error → distinct UI states.** A single `ApiError(status, code, message)` carries the API's
  machine-readable code so surfaces can map 403→not-available, 409→conflict, 422→inline-validation, and
  401→transparent refresh (Art. X). Rejected: a generic catch-all error toast (loses the recovery guidance
  the constitution requires).

- **Design-system-only styling.** Every surface composes `@repo/ui-web` primitives over `@repo/design-tokens`
  (light/dark, motion honoring `prefers-reduced-motion`); errors use `role="alert"`, controls are labeled,
  focus is visible (WCAG 2.1 AA / GIGW). Rejected: forked/bespoke styles (Art. XVI).

- **Four canonical surface states.** Loading / empty / error / ready is the reusable rendering contract on
  every primary surface, so the experience always shows something purposeful (FR-010, SC-005).

- **Scope-managed first slice.** Shipped: shell + login + guard + home + catalog + course. Deferred:
  assessment-taking, grades, certificates, calendar, notifications, messages, global search/command palette,
  streak. Each deferred surface consumes an already-delivered backend module and is a documented follow-up.

## Known gaps / follow-ups

- Generated `@repo/api-client` binding (currently a thin envelope-aware transport — Art. XI follow-up).
- Component/hook tests and the Playwright + axe e2e suite across both journeys.
- Live Sentry/OpenTelemetry wiring with correlation propagation.
- The deferred surfaces above.

## References

- `references/frontend-stack.md`, `references/design-system.md`, `.specify/memory/constitution.md`
  (Art. IV/V/X/XI/XV/XVI/XVII/XIX/XX).
- Companion pixel-perfect re-skins: features 034-035 (web shell + dashboard, catalog + course player).

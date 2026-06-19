# Research: Admin Experience (frontend decisions)

**Feature ID:** `031-admin-experience`

Brief record of the key UI/frontend decisions for the admin console. This slice is a presentation-layer
assembly over existing backends (008/025/026/027/028); it introduces no new domain logic.

## Decisions

- **App = `apps/admin` React 19 + Vite SPA.** Reuses the feature-005 shell rather than a new app. React
  Router v7 data router with an `AppShell` and a protected `RequireAuth` layout (Art. XIX).

- **Server state owned by TanStack Query v5 (no client store duplication).** One read hook per area in
  `lib/api-hooks.ts`, each with a per-area cache key. Decision: do not mirror server data into Zustand/
  Context; the query cache is the single source for server state (Art. XIX).

- **Auth transport ported from `apps/web` (030).** Memory access token + localStorage refresh, 401→
  refresh→retry, JWT role decode for *display only* (`decodeClaims`, explicitly never trusted for
  authorization). The route guard mirrors server roles but the server enforces the real check — zero
  client-side trust (Art. V). The dead api-bridge from the scaffold was removed.

- **Audit view is strictly read-only.** No edit/delete affordance exists anywhere; the view additionally
  renders the chain-verify result (`/v1/audit/verify`) as an integrity badge. This honors the 025
  append-only, hash-chained invariant without re-implementing it client-side (Art. II/IX).

- **Redaction is server-enforced.** The UI binds to whatever the redacted API returns (e.g. `AuditEntry`
  exposes actor/resource ids and action, not raw PII payloads); the client never reconstructs PII
  (Art. VI).

- **Integration secrets shown as prefix only.** `ApiKeyRow` carries a non-secret `prefix`; full secret
  values are never returned by 028 after creation, so the UI cannot display them (Art. V).

- **Design system + a11y + i18n.** `@repo/ui-web` + `@repo/design-tokens` only (no forked styles),
  light/dark theme toggle, `prefers-reduced-motion`, keyboard-operable nav; `@repo/i18n` (en/hi),
  timezone-correct dates, INR-aware numbers (Art. XV/XVI).

- **Areas shipped:** Overview (platform/operational health + role-distribution donut), Reports
  (completion-by-course), Audit (redacted trail + chain-verify), Integrations (webhook endpoints + masked
  API keys), Retention (policy), Organizations.

## Deferred / open

- Admin read types are local view interfaces in `lib/api-hooks.ts` pending reconciliation with the
  generated `@repo/api-client` (Art. XI) — documented deviation.
- Playwright + axe e2e (non-admin-denied, cross-org-isolation, redaction renders) — follow-up, consistent
  with 030/032.
- Users / Access-&-Roles write flows (role change, invite, session revoke) and report-export UX from the
  source prompt — follow-up.
- Cross-organization super-admin surface — out of scope (console is per-organization).

# NovaFlow — Spec-Kit Feature Index

Every NovaFlow feature folder holds spec-kit artifacts: `spec.md` (what/why), `plan.md` (how), `tasks.md`
(dependency-ordered work). Project rules live in [`.specify/memory/constitution.md`](../.specify/memory/constitution.md).
The catalog has two sets:

- **Historical features `000–036` (as-built)** — the 31 features that were already built and merged to
  `main` during the earlier autonomous build runs (every `packages/*` and `apps/*`). Their spec-kit
  artifacts were **reverse-engineered from the real merged code on 2026-06-21** (each spec is marked
  *"Built — as-built spec (backfilled 2026-06-20)"* and every `tasks.md` checkbox is `[x]`). They describe
  what each feature actually shipped, scoped to that feature's own git diff.
- **Forward epics `040–061` (planned)** — generated 2026-06-20 from
  [docs/PRODUCT-GAP-ANALYSIS.md](../docs/PRODUCT-GAP-ANALYSIS.md). Every item in the gap analysis (Buckets
  1, 1b, 2, 3, 4 / Lenses A–E) is covered by exactly one of the 22 epics. These are specified but **not
  yet built**.

> **Numbering gaps are intentional.** The build numbers `008`, `016`, `017`, `018`, `020`, `032`, `033`,
> `037`, `038`, `039` were skipped/renumbered during the autonomous runs — **no code was ever built for
> them**, so they have no spec folder (fabricating one would be fiction). Numbers `037–039` sit between the
> last historical feature (`036`) and the first forward epic (`040`). Original numbers are preserved so each
> spec traces to its git branch and commit message.

## Historical features (as-built, 000–036)

As-built spec-kit artifacts reverse-engineered from the merged code. Area = the package/app the feature
created or extended.

| # | Feature | What shipped | Area |
|---|---------|--------------|------|
| 000 | [monorepo-tooling](000-monorepo-tooling/) | Turborepo + pnpm workspaces, strict TS, Vitest unit/integration/invariants gate | _root_ |
| 001 | [database-foundation](001-database-foundation/) | raw-`pg` graph store (nodes/edges/crdt_ops/snapshots), SQL migration runner, append-only triggers, GIN/partial/adjacency indexes | `packages/database` |
| 002 | [shared-kernel](002-shared-kernel/) | ids, typed errors, Result, clock, Lamport/LWW register, `{ data, meta }` envelope | `packages/shared-kernel` |
| 002b | [testdb-skip](002b-testdb-skip/) | DB suites create test pools in `beforeAll` so they skip cleanly when `TEST_DATABASE_URL` is unset | `packages/database` |
| 003 | [api-platform](003-api-platform/) | Fastify sync-server: `{ data, meta }` error envelope, request context / principal resolution, idempotency | `apps/sync-server` |
| 004 | [graph-core](004-graph-core/) | node/edge model, type registry, traversal, impact analysis (Tarjan cycles), ports + Pg repositories | `packages/graph-core` |
| 005 | [novaql](005-novaql/) | query language: lexer, parser (line/col errors), planner, executor | `packages/novaql` |
| 006 | [crdt-core](006-crdt-core/) | Yjs adapter, op-log, snapshots, scalar LWW register | `packages/crdt` |
| 007 | [sync-rest](007-sync-rest/) | graph + NovaQL + CRDT HTTP routes over `/v1` | `apps/sync-server` |
| 009 | [permissions](009-permissions/) | node/edge RBAC engine (roles + ability matrix, `PolicyService`) + API enforcement | `packages/permissions` |
| 010 | [offline-conflict](010-offline-conflict/) | Conflict Cards for unresolvable scalar merges | `packages/conflicts` |
| 011 | [temporal](011-temporal/) | time-travel: as-of, diff, non-destructive restore | `packages/temporal` |
| 012 | [workflow-engine](012-workflow-engine/) | sandboxed code steps with hard quotas (CPU/wall/memory/egress) | `packages/workflow-engine` |
| 013 | [scheduling](013-scheduling/) | living critical path (CPM) + slip risk | `packages/scheduling` |
| 014 | [forecasting](014-forecasting/) | Monte Carlo completion forecasting | `packages/forecasting` |
| 015 | [notifications](015-notifications/) | rule-based notification engine | `packages/notifications` |
| 019 | [audit](019-audit/) | append-only hash-chained audit log | `packages/audit` |
| 021 | [api-client](021-api-client/) | typed transport (FetchTransport), auth/refresh bridge (one refresh+retry), offline queue, NovaFlowClient | `packages/api-client` |
| 022 | [view-blocks](022-view-blocks/) | pure Kanban/Table/Timeline/Calendar view-models + inter-block selection | `packages/view-blocks` |
| 023 | [web-foundation](023-web-foundation/) | React 19 + Vite SPA foundation: runtime context, client wiring, app shell, four views | `apps/web` |
| 024 | [web-surfaces](024-web-surfaces/) | node CRUD, NovaQL console, time-travel, conflict cards (never-500 UI) | `apps/web` |
| 025 | [crdt-browser](025-crdt-browser/) | browser-safe `@novaflow/crdt/browser` subpath | `packages/crdt` |
| 026 | [web-doc-editor](026-web-doc-editor/) | collaborative Yjs doc editor over REST op endpoints | `apps/web` |
| 027 | [web-offline-queue](027-web-offline-queue/) | route web writes through the api-client offline queue (exactly-once replay) | `apps/web` |
| 028 | [web-board-editing](028-web-board-editing/) | Kanban inline status moves + per-column quick-add | `apps/web` |
| 029 | [mobile-foundation](029-mobile-foundation/) | bare React Native app core — offline sync engine | `apps/mobile` |
| 030 | [web-productivity](030-web-productivity/) | My Day, Focus/Pomodoro timer, wrap-up journal | `apps/web` |
| 031 | [web-insights](031-web-insights/) | forecasting + cycle-time insights dashboard | `apps/web` |
| 034 | [mobile-expansion](034-mobile-expansion/) | optimistic offline rendering + multi-screen shell | `apps/mobile` |
| 035 | [cors-web-api](035-cors-web-api/) | CORS on the sync-server so the browser SPA can reach the API | `apps/sync-server` |
| 036 | [fetch-binding](036-fetch-binding/) | bind `FetchTransport`'s fetch to `globalThis` (browser Illegal-invocation fix) | `packages/api-client` |

## Forward epics (planned, 040–061)

| # | Epic | Covers (gap-analysis source) | Depends on |
|---|------|------------------------------|------------|
| 040 | [graph-edge-api](040-graph-edge-api/) | B1: edge reading (`GET /v1/edges`), edge-create UI, navigable impact | — |
| 041 | [identity-access-apikeys](041-identity-access-apikeys/) | B3 auth, B1 role/member mgmt, Lens-E API keys | — |
| 042 | [audit-ledger-activity](042-audit-ledger-activity/) | B1 audit wiring, Lens-C activity feed, Lens-D trust page | 041 |
| 043 | [observability-ops](043-observability-ops/) | B3 observability, rate limiting, deploy/ops | — |
| 044 | [search-discovery](044-search-discovery/) | B3 search, B1 substring search, B2 search port, discovery dead-end | — |
| 045 | [views-filters-saved](045-views-filters-saved/) | B1 filtering + inter-block selection, Lens-B saved views, un-hardcoded collection | 040, 044 |
| 046 | [multihop-novaql-rollups](046-multihop-novaql-rollups/) | Lens-B multi-hop NovaQL, OKR roll-up, workload board, sprints | 040 |
| 047 | [critical-path-dashboard](047-critical-path-dashboard/) | B1 CPM dashboard, B2 slip-risk flag | 040 |
| 048 | [backend-analytics-forecasting](048-backend-analytics-forecasting/) | B1b client-only analytics → backend route + DTO, B2 CFD + aging-WIP | — |
| 049 | [dashboards-reporting](049-dashboards-reporting/) | B2 dashboard canvas, Lens-B dashboards, B1b reporting/export | 045, 048 |
| 050 | [collaboration-comments](050-collaboration-comments/) | Lens-B comments/@mentions, Lens-C reactions, followers | 040 (+existing crdt); produces events for 051 |
| 051 | [notifications-delivery](051-notifications-delivery/) | B1 notification routing, B3 notification delivery + inbox | 040, 041, 050 |
| 052 | [presence-conflict-inbox](052-presence-conflict-inbox/) | Lens-C presence heartbeat, B1 durable conflict inbox | 040 |
| 053 | [richtext-editor-timetravel](053-richtext-editor-timetravel/) | B2 rich-text editor + historical-content preview | — |
| 054 | [productivity-timetracking](054-productivity-timetracking/) | B2 WIP limits + celebrations, Lens-B time-tracking | 048, 056, 040 |
| 055 | [sharing-guest-intake](055-sharing-guest-intake/) | B1 public share, B2 intake + guest portal, Lens-C links, Lens-E embeds | 041, 042, 043, 050, 056, 060 |
| 056 | [finegrained-rbac](056-finegrained-rbac/) | Lens-D grant-edge RBAC, B2 effective-permission preview, `created_by` enforcement | 041 |
| 057 | [enterprise-compliance](057-enterprise-compliance/) | Lens-D SSO/SCIM, GDPR/DSAR, retention/legal-hold, admin console | 041, 042, 056 |
| 058 | [files-attachments](058-files-attachments/) | B3 files / object storage | 041 |
| 059 | [ai-layer](059-ai-layer/) | Lens-A all (NL→NovaQL, copilot, suggester, conflict resolver, digests, workflow author, slip narratives) | 044, 046, 042, 047 |
| 060 | [monetization-ecosystem](060-monetization-ecosystem/) | B3 billing, Lens-E webhooks, connector SDK, marketplace, entitlements | 041, 043, 042 |
| 061 | [ux-foundation](061-ux-foundation/) | B1b drag-and-drop, design system / a11y / i18n / theming, onboarding | — |

## Suggested build waves (matches §6 of the gap analysis)

1. **Make it visible**: 040 → 045, 047 (graph readable; dependency/CPM/views).
2. **Make it safe & operable**: 041 (auth keystone) → 042 (audit) → 043 (observability/ops); 056 (fine-grained authz) close behind.
3. **Make it queryable & competitive**: 044 (search), 046 (multi-hop NovaQL), 048 (analytics), 049 (dashboards).
4. **Make it collaborative & differentiated**: 050 → 051 → 052, 053, 054; then 059 (AI) once 044/046 land.
5. **Make it external & sellable**: 055 (sharing/guest/intake), 057 (enterprise), 058 (files), 060 (monetization); 061 (UX) threads throughout.

## Per-epic workflow (spec-kit)

**Forward epics (040–061) — not yet built.** Specs/plans/tasks are generated; to continue an epic toward
implementation:

```bash
export SPECIFY_FEATURE=040-graph-edge-api      # pick an epic
# review specs/$SPECIFY_FEATURE/{spec,plan,tasks}.md, then:
/speckit.analyze     # cross-artifact consistency check
/speckit.implement   # execute tasks.md
```

**Historical features (000–036) — already built and merged.** Their artifacts are *as-built*
documentation reverse-engineered from the merged code (2026-06-21), each marked
`Status: Built — as-built spec (backfilled 2026-06-20)` with every `tasks.md` checkbox `[x]`. They record
what *is* implemented; do **not** re-run `/speckit.implement` on them. Use `/speckit.analyze` only to
re-check an as-built doc against the live code if the feature is later changed. Each was scoped to its own
feature commit (`git show <id>`); because later features mutate the same files, a doc may describe less
than what current `main` now shows in that file — that is expected for per-feature as-built specs.

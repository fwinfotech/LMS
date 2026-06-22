# NovaFlow — Product Gap Analysis

> Generated 2026-06-20 from an exhaustive, code-grounded audit: 13 product areas deep-read and
> adversarially verified against the actual source (routes, packages, schema, web/mobile),
> cross-checked against the roadmaps and the four status reports. Every claim below is backed by a
> file reference. Where the roadmap/reports disagree with the code, **the code wins** (noted inline).

## 1. Where NovaFlow stands

NovaFlow is a graph-native PM platform whose **engine is years ahead of its surface**. The hard,
correctness-critical machinery is built and tested — a CRDT op-log with temporal diff, a Tarjan-based
impact/cycle engine, a NovaQL parser→planner→executor, a hash-chained append-only audit ledger, a
leak-proof `ShareScope`, CPM critical-path + Monte-Carlo forecasting, a deterministic notification rule
engine, and a quota-bound workflow sandbox. The problem is almost entirely **exposure and product
floor**: the live API is ~15 routes (13 handlers in `routes.ts`) over nodes/edges/query/docs, the web
app renders only the "tasks" collection across five views, and there is no real auth, no files, no
search, no billing, and no observability. The single sharpest insight: **the majority of the roadmap is
already implemented in `packages/` and simply not reachable over HTTP or from the UI** — much of the
highest-value work is wiring, not building. The biggest genuine net-new builds are the product floor
(auth/SSO, storage, search, observability) and an AI layer that the closed NovaQL grammar makes
unusually safe.

---

## 2. Bucket 1 — Built but not exposed (highest ROI)

These are tested engines with no route and/or no UI. Wiring them is the cheapest path to a credible product.

| Capability | Exists in | Missing piece | Severity / Effort |
|---|---|---|---|
| **Dependency/edge reading** | `EdgeRepository.byType` (`ports.ts:28`) + `PgEdgeRepository.byType` (`pg-edge-repository.ts:52`), used internally by `GraphService.impact` | `GET /v1/edges?type=` route + thin `GraphService.edgesByType` passthrough (only `POST /v1/edges` exists, `routes.ts:99`) | High / **S** |
| **Edge creation in the UI** | `client.createEdge` + offline queue (`sync-engine.ts:76`, `offline-queue.ts:148`) | Any add-edge/link affordance in `apps/web` — zero call sites today | **Blocker / L** |
| **Navigable impact** | Impact returns full `upstream`/`downstream` ID **arrays** (`impact.ts:21-26`, served `routes.ts:92`) | `node-inspector.tsx:114` renders only `.length` — make the already-fetched ids clickable | High / **S** |
| **CPM / critical-path dashboard** | `criticalPath`/`slipImpact`/`fromDependsOn` (`cpm.ts:36,184,203`), fully tested | Scheduling route + dashboard screen; depends on `GET /v1/edges` | Med / **M** |
| **Audit ledger** | `AuditService.append/list/verify` + append-only `audit_log` (`migrations.ts:94`, trigger `:126`) | `append()` calls in every mutating handler + `GET /v1/audit` + viewer (never imported by sync-server) | High / **M** |
| **Notification routing** | `decide()` deliver/batch/defer + quiet-hours + "why fired" (`rules.ts:84`) | Event producer, persistence, route, inbox UI, one transport — engine is a dead package | High / **L** |
| **Inter-block selection** | Immutable `SelectionModel` + tests (`view-blocks/src/selection.ts`) | Wire `onClick`→select into board/table; no view imports it | Med / **M** |
| **Conflict resolve card** | Fully built resolve UI (`conflict-card.tsx:28-66`) | A durable conflict-inbox endpoint; `/conflicts` is an honest empty stub | Med / **M** |
| **Public share / `ShareScope`** | `ShareScope.forShare` leak-proof builder + tests | `shares` table, `POST/GET /v1/shares`, token resolver, Share button — never imported by server or web | High / **L** |
| **Role/member management** | `workspace_members` table + role matrix (`roles.ts`) | Load role from membership (not `x-role` header), `GET/PATCH` member routes, Members UI; table is never queried | High / **L** |
| **Filtering in views** | NovaQL filter predicates → planner → `POST /v1/query` | A filter bar on table/board/timeline/calendar; views render fixed sets | Med / **M** |
| **Substring search** | NovaQL `contains` → `ILIKE` (`planner.ts:60-63`) | A single free-text box emitting `type(filter:{title:{contains:""}})` | High / **S** |

**Why this bucket first:** every row here is a tested invariant away from shipping. `GET /v1/edges` (S)
alone unblocks the entire graph/dependency/CPM story — the product's headline differentiator is
currently *invisible* because **the edge half of a graph platform is unreachable, which is a blocker,
not a nicety**: the entire "engine years ahead of surface" thesis hinges on the graph being
un-creatable and un-navigable in the UI today.

### 2a. Bucket 1b — UX & client polish (pure surface gaps)

| Gap | State | Severity / Effort |
|---|---|---|
| **Drag-and-drop** | Board moves are arrow buttons; no DnD library anywhere | Medium / L |
| **i18n + a11y + responsive + theming** | No design system; inline-styles only; fixed-pixel desktop-only layout; no a11y audit; no light/dark toggle; no i18n | Medium / L |
| **Reporting / export (CSV/PDF)** | No export of forecasts/cycle-time/CPM/board (distinct from GDPR data export and usage dashboards) | Low / M |
| **Client-side-only analytics** | All analytics compute in the browser (`insights-view.tsx` + `lib/insights`); no backend forecasting route → mobile & large datasets get nothing | Low / S |
| **Onboarding / first-run / empty states** | No first-run flow, no global empty state | Low / S |

---

## 3. Bucket 2 — Specced but never built

| Area | Gap | Evidence | Effort |
|---|---|---|---|
| **018 Intake** | Public intake forms → mapped nodes (+ optional workflow trigger) | Zero `intake` src matches; all routes require a principal (`guards.ts:8-10` 401s anonymous); no trigger/event model | **XL** |
| **018 Guest portal** | Scoped read + comment surface | Read routes do **no** read-scope check; guest branch `policy.ts:44` is unreachable over HTTP; no comment model | **XL** |
| **019 Enterprise** | Effective-permission **preview/explain** API | Only enforcement exists; zero `effective`/`preview`/`explain` matches | M |
| **014 Forecasting** | CFD + aging-WIP analytics | `forecast.ts` has Monte-Carlo/cycle-time/throughput only | M |
| **013 Scheduling** | Slip-risk flag surfaced | `slipImpact` (`cpm.ts:203`) has no caller outside its test | M |
| **016 Productivity** | WIP-limit warnings + completion celebrations | My Day renders date buckets only | M |
| **022 Views** | Dashboard canvas (composable widgets) | Insights is one fixed grid | L |
| **Search** | The "search port + in-memory adapter" the roadmap claims | No `SearchPort`/adapter exists | S (port) |
| **Doc / time-travel** | Rich-text editor; historical-content preview | Plain `<textarea>` (`doc-editor.tsx:77`); time-travel restores **blind** (log + restore, no content) | L |

**Honest note — the roadmap/reports overstate reality in three places:** they claim (1) a MinIO/S3
**storage port**, (2) a search **port + in-memory adapter**, and (3) that rate-limiting is
"per-instance/in-memory" when in fact **there is no HTTP limiter at all** (`RateLimitedError(429)` is
defined and used nowhere; the only limiter is the workflow sandbox). None of the three exist as claimed.
Trust the code, not the roadmap rows.

---

## 4. Bucket 3 — Product floor gaps

Non-negotiable for a sellable product and largely *unbuilt*, not merely unexposed.

| Floor | State | Severity / Effort | Note |
|---|---|---|---|
| **Auth (login/SSO/SCIM/passkeys)** | No `auth` package; `x-account-id/-workspace-id/-role` headers are a dev stand-in; `sign-in.tsx:42` lets the user pick **any** role | **Blocker / XL** | Foundational beneath all authz; guest/intake need token issuance. RBAC is bypassable today. |
| **Files / attachments / object storage** | No `storage`/`files` package, no table, no presign route, no aws-sdk/minio dep. Roadmap's "port built" claim is false | **High / XL** | Table-stakes. Needs storage port + S3/MinIO adapter, schema, signed-URL routes, upload UI. |
| **Search (full-text / semantic)** | No engine; only text op anywhere is one `ILIKE` (`planner.ts:63`); DB index is JSONB GIN, not FTS | **High / L** | First cut: Postgres `tsvector`+GIN behind a `SearchPort`; Meilisearch/pgvector later. |
| **Discovery dead-end** | No find-node-by-title endpoint → `/inspect` is **unreachable without the UUID** | **Medium / M** | Minimal user-blocking slice of discovery; prerequisite to a command palette. |
| **Observability** | `Fastify({ logger: false })` (`app.ts:21`), bare `console.log`, no `/metrics`, no OTel/pino/prom | **High / L** | Operationally blind in prod. Mostly integration work. |
| **HTTP rate limiting** | Promised in roadmap 003 but **never wired**; `RateLimitedError(429)` used nowhere | **High / S** | Add `@fastify/rate-limit` baseline now; Redis/distributed is a separate low/M follow-up. |
| **Notification delivery** | `decide()` done; no transport (SMTP/FCM/APNS), no table, no route, no inbox | **High / L** | Channels are type literals only; even `in_app` has no inbox. |
| **Billing / plans / metering / seats** | No package, no Stripe dep; `workspaces` has only generic `properties` jsonb | **Medium / XL** | Blocks commercialization, not core correctness. |
| **Deploy / ops** | No Dockerfile, compose, K8s/Helm, CI, or `.env.example` | **High / M** | Add Dockerfile + compose (server+postgres) + `.env.example` + basic CI. |

---

## 5. Bucket 4 — New features worth adding

**[G] = exploits the graph model directly** (traversal/edges/append-only spine, often expressible as NovaQL).

### Lens A — AI / 2026 differentiation
- **[G] NL → NovaQL compiler** (`@novaflow/ai`, `POST /v1/query/nl`). The AST is a small **closed** grammar → emit it as constrained tool-use JSON; the existing parser is a free correctness oracle (bad query → precise `PARSE_ERROR`, never a 500). **The single highest-leverage AI entry point** — every other AI feature reuses NL→AST→execute→cite. *(M)*
- **[G] Grounded standup/digest generator** over the temporal op-log + audit + forecasting; the model only *narrates verified diffs* (every claim cites a node/version/audit row), scheduled via workflow→notifications. *(M)*
- **[G] AI workflow author** — NL → structured automation config; the **model plans, the existing quota-bound sandbox executes**. Agentic PM without the safety risk because the trust boundary is already tested. *(L)*
- **[G] Smart dependency suggester** — semantic similarity + existing `computeImpact` Tarjan cycle pre-check so proposed `depends_on` edges can never corrupt the DAG; rank by blast radius. *(M)*
- **[G] Graph-RAG copilot** — retrieval is edge-walk (follow `blocks`/`depends_on`/`part_of`), not flat chunk similarity; citations are node ids the UI deep-links. *(L)*
- **[G] AI conflict-card resolver** — propose a merge for scalar conflicts from Lamport-ordered op history + graph context; human confirms, deterministic merge stays source of truth. Fills an already-built-but-empty screen. *(M)*
- **[G] Risk/slip-radar narratives** — narrate CPM + Monte-Carlo and validate each claim by *re-running the engine*, never inventing schedule math. *(M)*

### Lens B — Core PM competitiveness
- **[RESOLVED 046] Multi-hop NovaQL (recursive traverse + traverse-then-aggregate).** Shipped: the executor now compiles recursive (`*`), reverse (`<-edge<-`), depth-bounded (`depth(n)`) traversal + post-traversal aggregate into ONE recursive-CTE statement (cycle-safe, workspace-pinned every hop, soft-delete excluded). Default max depth **32**, hard ceiling 64, visited-node cap 10 000 (`packages/novaql/src/cost-guard.ts`). Syntax: `goals(filter:{id:"…"}) <-part_of*<- tasks aggregate: sum estimate`.
- **[RESOLVED 046] Goal/OKR roll-up** — `Goal.progress` is now a *derived* read-time roll-up over transitive `part_of`/`child_of` leaves (`GET /v1/goals/:id/progress`, `@novaflow/rollups`); the stored field is legacy and never overwritten.
- **[G] Comments + @mentions as Comment nodes** — `mentions` is already a SYSTEM_EDGE_TYPE; body via existing CRDT doc plumbing; "everything I'm mentioned in" = reverse traversal. **Biggest collaboration gap.** *(M)*
- **[G] Saved Views** — persist NovaQL + the unused `render` clause as View nodes; `ShareScope` already makes shared views leak-proof. *(S, inSpecs)*
- **[RESOLVED 046] Sprints/Iterations as nodes** with auto burndown + Monte-Carlo "P85 you finish 14 of 18." Shipped: `Sprint` node type + `GET /v1/sprints/:id?view=summary|burndown|forecast` narrating the deterministic `monteCarloCompletion` engine.
- **[RESOLVED 046] Workload/capacity board** — `<-assigned_to<- → aggregate sum estimate group by person/team` (`GET /v1/workload?team=`); the motivating use case for multi-hop NovaQL.
- **[G] Dashboards** (widget canvas of saved aggregates) — builds on Saved Views + `selection.ts`. *(M, inSpecs)*
- **[G] Templates** — clone a *subgraph* (epic + tasks + dependencies), idempotency-key-safe. *(L)*
- **[G] Native time-tracking** (TimeEntry nodes) — persist the evaporating Pomodoro sessions; feeds real throughput into forecasting. *(M)*

### Lens C — Collaboration & communication
- **[G] Shareable read-only links** backed by `ShareScope` (leak-proof invariant already proven). *(M, inSpecs)*
- **[G] Mentions inbox** + notify-on-mention — connects two built-but-unplugged pieces (`mentions` edge ↔ `decide()`). *(M, inSpecs)*
- **[G] Workspace activity feed** — projection of the append-only audit + CRDT logs; deep-links into time-travel. Downstream of audit wiring. *(M)*
- **[G] Followers/subscriptions** (`subscribed_to` edges) — second high-value event source for notifications. *(M)*
- **[G] Reactions** as `reacted_to` edges with an emoji property — zero schema change; OR-set CRDT converges concurrent add/remove. *(S)*
- **[G] Lightweight presence via REST heartbeat** — ephemeral `viewing` edge; 80% of awareness value while the deferred `ws` server stays deferred. *(M, inSpecs)*

### Lens D — Enterprise & trust
- **[DELIVERED 056] Per-node/per-edge RBAC via grant edges** — permissions *are* edges (`granted_access`); effective permission = inbound, cycle-safe traversal in `@novaflow/authz`; subtree grants fall out for free; group + edge-scoped grants extend the same walk. No-escalation + workspace isolation + audit + idempotency enforced at the routes. *(L)*
- **[G] SCIM 2.0 + SAML/OIDC SSO** — groups → group-nodes, membership → edges, deprovision → edge tombstone. `resolvePrincipal` is the deliberate swap point. *(XL, inSpecs)*
- **[G] GDPR/DSAR export + crypto-shred erasure** — subject data is a bounded subgraph; constitution Art. VIII requires this and the append-only trigger means you *cannot* erase naively. *(L, inSpecs)*
- **[G] Retention + legal hold** as NovaQL-query-scoped rules; hold = veto-edge the sweeper refuses to delete. *(L)*
- **[G] Admin Console** — members/roles/sessions/audit-verify + effective-permission preview. *Effective-permission preview (roadmap-019) DELIVERED by 056* (`GET /v1/nodes/:id/effective-permission` returns `{ level, explanation[] }`; preview == enforcement, proven by the AUTHZ-TRUST-SPINE invariant); the remaining console UI shell is still open. *(M, inSpecs)*
- **[G] Trust/status page** — audit chain head-hash attestation customers can independently verify. Downstream of audit wiring. *(M)*

### Lens E — Monetization & ecosystem
- **[G] API keys + scoped public /v1 API** — ApiKey node → existing `Principal`; scopes map 1:1 onto the `Action` union. **Keystone** for connectors/webhooks/embeds; also closes the "no real principal" security gap. *(M)*
- **[G] Outbound webhooks** — reuse the sandbox egress allow-list + quotas + quarantine as the delivery transport; `idempotency_keys` for exactly-once. *(M)*
- **[G] Connector SDK** (GitHub/Slack/Calendar) — external objects → typed nodes+edges; cross-tool relationships are native edges. Sandbox was built to host these (roadmap 017). *(L, inSpecs)*
- **[G] Plans/entitlements/metering as nodes** — entitlement checks become NovaQL aggregates; enforcement plugs into `PolicyService.assertCan`. *(L)*
- **[G] Public NovaQL-backed embeds** — viral growth, plan-gated, leak-proof via the share-scope invariant. *(M, inSpecs)*
- **[G] Marketplace** with signing + static-scan + declared-egress (roadmap 020). *(L, inSpecs)*

---

## 6. Recommended sequence (dependency-aware)

1. **`GET /v1/edges?type=` (S).** Smallest change, largest unlock: makes the graph readable; hard dependency of the CPM dashboard, dependency UI, and navigable impact. `byType` already exists on port + adapter.
2. **Web edge/dependency UI + navigable impact (L/S).** Add link affordances; make impact ids clickable. **Turns "graph-native" from a claim into a visible product.** Depends on (1).
3. **Real auth foundation — API keys + load role from `workspace_members` (M).** Stop trusting `x-role`; resolve the real `Principal`. Swap point everything enterprise/ecosystem depends on; closes the bypassable-RBAC hole.
4. **Wire the audit ledger into every mutating route + `GET /v1/audit` + viewer (M).** Turns RBAC enforcement (3) into an accountable trail. Hard prerequisite for activity-feed, trust-page, and usage-reconciliation clusters.
5. **Baseline observability + HTTP rate limit + deploy artifacts (L + S + M).** pino logging/request-ids, `/metrics`, `@fastify/rate-limit`, Dockerfile/compose/CI. Required before any real deployment; do in parallel.
6. **Search floor: `SearchPort` + Postgres FTS + find-by-title + wired search box (L).** Closes the discovery dead-end (`/inspect` needs a UUID today). Prerequisite for command palette and graph-RAG.
7. **Filters + Saved Views + un-hardcode the collection (M + S + M).** NovaQL filter path already works end-to-end; expose it, persist views as nodes, let views query Epic/Doc/Goal/Person/Team (every view passes `'tasks'` today).
8. **Multi-hop NovaQL (traverse-then-aggregate) (L).** Cross-cutting backend primitive. Unlocks OKR roll-up, workload board, sprint counts, time roll-up — build once, ship four differentiators.
9. **Comments + @mentions + notification delivery (M + L).** Comment nodes via existing CRDT plumbing; wire `mentions` edges → `decide()` → one transport + inbox. Biggest collaboration gap; first event source for the dead notification engine.
10. **Public shares + guest portal + intake (L + XL + XL).** Now safe because (3) provides token issuance and (4)+enforcement provide the trail; `ShareScope` is already leak-proof. Enforce read-scope on node/edge/query routes here (today they do none).
11. **NL → NovaQL compiler (M), then AI features layered on it (M–L each).** Closed grammar + parser-as-oracle make this the safest, highest-leverage AI bet. Depends on search (6) for retrieval-grounded variants.
12. **Files/attachments (XL), billing (XL), SSO/SCIM (XL), connectors/webhooks/marketplace (M–L).** Heavy commercialization/ecosystem builds, after the API-key keystone (3) and metering primitives exist.

Spine: **(1)→(2)** make it *look* graph-native; **(3)→(5)** make it *safe and operable*; **(6)→(8)**
make it *queryable and competitive*; **(9)→(11)** make it *collaborative and differentiated*; **(12)**
makes it *sellable*.

---

## 7. Risk / quality caveats

- **The adversarial/abuse pass was never run.** Intake (018) requires an anonymous public POST path, but *every* route requires a principal (`guards.ts:8-10` throws 401). No anonymous-submit, no abuse protection, no workflow trigger model. Don't ship public intake without rate-limiting, spam controls, and a token mechanism first.
- **[DELIVERED 056] `created_by` ownership is now enforced.** `nodes` gained a `created_by` column (migration `0009`), set from the resolved Principal at create time and exposed on reads; `PATCH`/`DELETE /v1/nodes/:id` now route through `AuthzService.assertCanModify`/`assertCanDelete` (effective-permission), not the coarse `assertCan`. A non-creator, non-admin member can no longer edit another member's node; a creatorless (pre-existing) node is workspace-administered (org_admin+ only). Proven by the ownership-hole-closure invariant suites.
- **The workflow sandbox sync-loop limit is in-process.** Quotas/egress/kill-quarantine run in the API process (`runner.ts`); a runaway competes for the host event loop. Webhooks/connectors that reuse this sandbox inherit the blast radius — isolate (worker/subprocess) before exposing it to third-party code.
- **Rate-limit and conflict stores are in-memory / absent.** No HTTP rate limiter exists at all; the Conflict-Cards inbox has no durable backend store. Treat both as single-instance-only until a shared/persistent store is built.
- **Analytics are client-side only.** No backend forecasting route, no shared analytics DTO; mobile and large datasets get nothing, and a second client must re-implement the math.
- **Roadmap overstates three floors.** Storage port, search port+adapter, and "per-instance" rate limiting — **none exists in source.** Plan storage/search as net-new XL/L builds and rate limiting as a net-new S build, not wiring.

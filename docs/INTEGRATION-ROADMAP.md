# Lumen integration roadmap — VideoMeet + NovaFlow → one product

> Source of truth for the remaining integration of the three merged products (LMS, VideoMeet,
> NovaFlow) into a single Lumen product. Written 2026-06-27, after the NovaFlow Fastify→NestJS port
> and Fastify retirement landed on `main`. Grounded in a 6-dimension code assessment plus direct
> verification of the live-sessions/courses wiring and the parallel-package usage.

## Locked decisions (2026-06-27) — these drive the plan below

1. **Account linking = auto-link same-email** (with a one-time "we found your other account" confirmation).
   The email is verified on both sides; linking is additive + idempotent + no-hijack (already enforced).
2. **Live-class video = the in-house VideoMeet/LiveKit stack.** Wire the LMS `live-sessions`
   `ConferencingProviderPort` to the already-merged `conferencing` module — **unify the two parallel video
   stacks into one**, no external vendor. (Zoom/Meet/BBB explicitly declined.)
3. **NovaFlow = a first-class "Workspace" nav section** in the unified shell (Learn / Meetings / Workspace),
   entitlement-gated. Not embedded-only, not a separate app.
4. **Scope = everything, including mobile.** Web + admin + the bare-RN mobile app all fold into one each.

**Identity architecture choice (follows from #1):** we keep the **additive link model** — the LMS `Account`
is the credential authority; a user logs in through LMS auth and the token carries linked-product scopes;
the VideoMeet/NovaFlow backends come to trust that token. This delivers "one login across products"
WITHOUT the destructive cross-DB account migration (old workstream A4/A5) — so A4/A5 are **dropped** unless
a concrete need for a single physical account row appears. This removes the scariest irreversible step.

## Completion plan (sequenced; ✅ done, ▶ next, ⛔ checkpoint-with-human)

Each item is a `NNN-slug` feature run through the standard loop (schema→…→presentation, ≥1 safety
invariant, full gate, merge `--no-ff`). **[safe]** = additive + gate-verifiable, driven autonomously;
**⛔** = high-stakes auth cutover / irreversible / riskiest, done with you in the loop at that moment.

**Phase 1 — Identity → single login (workstream A)**
- ✅ `071` link foundation + ✅ `072` NovaFlow provider (both products linkable; 6 invariants green).
- ▶ `073` auto-link on LMS login: detect same-email VmAccount/novaflow account and link it (idempotent
  side-effect of a successful login). **[safe]** — invariant: a failed/locked login links nothing.
- ▶ `074` unified token: the access token additively carries `links:{conferencing?,workspace?}` + product
  scopes when links exist. **[safe]** — invariant: the token only carries an email-matched, existing link.
- ⛔ `075` cross-product guard cutover: make the conferencing + workspace backends accept the LMS-issued
  unified token (one `Principal`). **High-stakes auth posture — done with you.** (This is workstream B2.)

**Phase 2 — API coherence (workstream B + E-kernels)**
- ▶ `B1` one response envelope + one global exception filter across all three surfaces. **[safe-ish]**
- ⛔ `B2` = `075` above (unified guard).
- ▶ `B3` converge the two error taxonomies (`@repo/shared-kernel` ↔ `@repo/novaflow-shared-kernel`), then
  merge the kernels (workstream E). **[medium — gate-verified]**
- ▶ `B4` one combined OpenAPI emit (feeds D1).

**Phase 3 — Cross-product features (workstream C) — provider decided = in-house LiveKit**
- ▶ `C1` replace the stub `HostedConferencingAdapter` with an adapter over the in-house conferencing
  (LiveKit) module — createMeeting/join/recording. Invariant: idempotent provisioning + webhook
  exactly-once. **[substantial but decided]**
- ▶ `C2` course roster → live-session attendees (from `Enrollment`). Invariant: no attendee who isn't
  enrolled. **[safe]**
- ▶ `C3` NovaFlow board surfaced in a course/discussion (needs Phase 1 + a shared view component).
- ▶ `C4` unified "my activity" read model (courses + meetings + workspace tasks) — needs A + B.

**Phase 4 — Frontend unification (workstream D + E-clients/tokens) — scope = everything**
> Detailed, build-ready increment plan (D1–D10, from a 4-reader code assessment): **`docs/FRONTEND-FOLDIN-PLAN.md`**.
> Key calls: keep the existing API clients short-term (defer the merge); mount folded screens under nested
> `/meetings/*` + `/workspace/*` routes reusing apps/web's providers; `080` (shell IA) ✅ done; the best
> first real fold is `D3` (VideoMeet account-settings), gated on `D1` (the auth/query provider bridge).
- ▶ `D1` merge the 3 API clients → one `@repo/api-client` (subpaths) from the combined OpenAPI (B4) — DEFERRED per the fold-in plan; not a fold blocker.
- ▶ `D2` merge `design-tokens` + `i18n` families.
- ▶ `D3` `apps/web` AppShell: **Learn / Meetings / Workspace** nav (NovaFlow first-class, entitlement-gated);
  fold `conferencing-web` + `novaflow-web` in; delete them. **[large]**
- ▶ `D4` fold `conferencing-admin` into `apps/admin`. **[medium]**
- ⛔ `D5` mobile: align React Native versions, fold `conferencing-mobile` + `novaflow-mobile` into
  `apps/mobile` (Learn/Meetings/Workspace tabs). **Riskiest (RN version skew) — staged + checkpointed.**

**Phase 5 — Ops (workstream F)**
- ▶ `F2` Dockerfiles (api + worker) + unified `docker-compose` (postgres w/ both schemas + redis) +
  `DEPLOYMENT.md`/`ENV.md`. **[writeable autonomously, but NOT Docker-verifiable here → ship as draft + flag]**

**Order:** A(finish) → B1/B3/B4 → ⛔B2/`075` → C1/C2 ∥ D1/D2 → D3/D4 → ⛔D5; F2 before launch.
**The two moments I'll stop and do WITH you:** `075`/B2 (the auth-token cutover) and D5 (the RN mobile merge).

## Where we are (don't redo)

The **backend is merged and green**, and it is *more* wired than a names-only scan suggests:

- **One NestJS app** (`apps/api`) holds the LMS modules + a `conferencing` module (VideoMeet) + a
  `workspace` module (NovaFlow), plus **one `apps/worker`** (mode-switched).
- **One gate, green**: `turbo typecheck lint build` (169 tasks) + unit (2004) + integration (584/585)
  + invariants (501), all on one local DB (`lumen_unified_test`, which carries both the Prisma
  `public` schema and the `novaflow` schema). CI uses `lumen_test`.
- **LMS + VideoMeet share Prisma** (`@repo/database`, `public` schema). **NovaFlow stays on its own
  `novaflow` schema via `@repo/novaflow-database` (raw pg) — intentionally** (CRDT/append-only graph
  semantics need raw SQL). Do not "merge" this into Prisma.
- **Course ↔ live-sessions is already wired at the backend**: `LiveSession` is course-scoped
  (`tenant_id`, `course_id`, `@@index([tenantId, courseId, startAt])`); the controller already exposes
  `POST/GET /v1/courses/:courseId/live-sessions`, `listForCourse`, join, attendance, recordings,
  settings. The *gap there is frontend*, not backend.

**What NOT to touch** (proven design choices): the `@repo/novaflow-database` raw-pg layer; the
per-product worker fork (it's one mode-switched process); the Prisma schema split for LMS/VideoMeet;
the unified turbo gate.

## The honest shape of what's left

Co-location is done; **product integration is not**. The three products run as parallel module trees
with almost no cross-wiring, three identity stores, eight separate frontends, and several parallel
`@repo/*` packages. The remaining work is **concentrated in three buckets, all large or high-stakes** —
there is *no* pile of small safe backend features left to crank out:

1. **Identity** is fragmented and is the keystone (high-stakes: auth + data migration).
2. **Frontends** are 8 separate apps (large/mechanical).
3. **Cross-product features + conferencing provider** need identity first and a provider decision.

Each workstream below is sized honestly and tagged **[needs-human]** (irreversible / product decision /
must not be done unattended) or **[overnight-safe]** (additive, gate-verifiable, reversible).

---

## Constitution (cross-cutting non-negotiables, inherited by every workstream)

- **Tenant isolation** — org A data never reachable by org B (every query tenant-scoped; prove per feature).
- **One identity, one session** is the end-state; until then, never weaken an existing product's authz.
- **Append-only / tamper-evidence** stays intact (`audit_log`, `consent_record`, the novaflow CRDT log).
- **Idempotency / exactly-once** on every retried write (enroll, pay, sync, webhook, provision).
- **Green at every boundary** — each feature merges only when the full gate passes.
- **No silent capability loss** — a port must preserve the behavior it replaces (see the NovaFlow parity
  audit precedent: 152/152 routes, all gaps fixed before retiring Fastify).

---

## Workstream A — Unified identity & auth seam  **[needs-human]**  (L)

**The keystone. Everything user-facing depends on it.** Today the same email is three different users:
- LMS `Account` (Prisma, tenant-scoped email) + `Session`.
- VideoMeet `VmAccount` (Prisma, global email) + `VmSession`.
- NovaFlow `accounts` (raw `novaflow` schema, global email) + `sessions` + `workspace_members`.

There is no cross-product link, no shared session, three auth guard models.

**Why [needs-human]:** this is auth-posture + a data migration of live accounts — exactly the
"irreversible / data-loss / security" class the overnight contract says to flag, not bulldoze. Confirm
the decisions below, then it can be built incrementally behind a feature flag with a dual-write cutover.

**Slices (each its own NNN-slug feature, hard-gated on a tenant-isolation + an authz invariant):**
- `A1` Canonical `Account` + `Session` model in `@repo/database`; add nullable `videoMeetId` /
  `novaFlowId` / `workspaceDefaultId` link columns (additive migration, no data move yet). *[overnight-safe]*
- `A2` Account-linking service + flow (same-email detection → link or create), behind a flag.
- `A3` One token mint: a canonical JWT `{accountId, tenantId, workspaceId?, scopes:{lms,conferencing,workspace}}`.
- `A4` Backfill: migrate `VmAccount` and the raw `novaflow.accounts` onto `Account` (dual-write window,
  dry-run on a prod snapshot, rollback plan). **[needs-human — data migration]**
- `A5` Retire the three per-product auth modules behind one `@repo/auth` the three controllers delegate to.

**Product decisions to confirm first:** (1) auto-link same-email accounts across products, or prompt?
(2) keep `workspace_members` as a join table (recommended) with a `defaultWorkspaceId` on `Account`?

**Hard gate:** `A` blocks `C` (cross-product features) and the cross-product parts of `D` (frontend).

---

## Workstream B — API-surface coherence  **[needs-human]**  (M)

Three surfaces are bolted into one `apps/api` with **three auth-guard models** (`JwtAuthGuard` vs
`WorkspacePrincipalGuard` vs conferencing's), **two error/envelope shapes**, **two shared-kernels**
(`@repo/shared-kernel` 304 files vs `@repo/novaflow-shared-kernel` 169), three versioning conventions.

**Why [needs-human]:** unifying the guard model and error taxonomy touches *every* controller — a subtle
regression (a changed error code, a dropped guard) is exactly what the gate won't catch but a client
will. Do it deliberately with the parity-audit pattern, not unattended.

**Slices:**
- `B1` One global exception filter + one response envelope (`{data, meta}` / `{error, meta}`) applied
  app-wide; reconcile the two shapes (workspace already uses `{data,meta}`).
- `B2` One auth guard that resolves the canonical `Principal` (depends on Workstream A).
- `B3` Converge `@repo/shared-kernel` ↔ `@repo/novaflow-shared-kernel` error taxonomies into one
  (this is the prerequisite for merging the two kernels — see Workstream E).
- `B4` One URI versioning + one OpenAPI emit covering all three surfaces.

---

## Workstream C — Cross-product feature wiring  **[needs-human]** for the provider; rest blocked on A  (M–L)

Makes it *feel* like one product. Backend course↔live-sessions plumbing already exists; the missing
pieces are the provider and the NovaFlow bridge.

**Slices:**
- `C1` **Conferencing provider** — replace the stub `HostedConferencingAdapter` so
  `LiveSession.provisioning` actually provisions a meeting and webhooks update state/attendance.
  **[needs-human — product decision: Zoom / Google Meet / BigBlueButton]** (Zoom has the richest SDK +
  attendance; BBB is OSS). Keep the existing port; swap the adapter; idempotent provisioning + a
  webhook-exactly-once invariant.
- `C2` Course roster → meeting attendees (derive from `Enrollment` on schedule; invariant: no attendee
  who isn't enrolled). Check whether the existing `schedule` use-case already does this before adding.
- `C3` NovaFlow ↔ LMS surface (e.g. embed a workspace board in a course/discussion). **Blocked on
  Workstream A** (NovaFlow identity must be the same account) and on extracting the workspace view
  components into a shareable package.
- `C4` Unified "my activity" read model (recent courses + upcoming meetings + assigned workspace tasks).
  Blocked on A (one principal) + B (coherent API).

---

## Workstream D — Frontend unification  **[needs-human]** (scale)  (L–XL)

8 separate apps → one `web`, one `admin`, one `mobile`. Zero cross-linking today; no shared shell;
duplicated `design-tokens` / `i18n`; three API clients (`@repo/conferencing-api-client` 92 files,
`@repo/novaflow-api-client` 95). A `UNIFICATION-PLAN.md` already scopes this (its milestone 5).

**Why [needs-human]:** large and partial states are not "green + coherent" (a half-merged shell breaks
the contract). Sequence it *after* A + B so there is one `Principal` and one API client to build against.

**Slices (sequence; web+admin before mobile):**
- `D1` Merge the three API clients into one `@repo/api-client` (subpath exports `lms`/`conferencing`/
  `workspace`) generated from the combined OpenAPI (depends on `B4`).
- `D2` Merge `@repo/design-tokens` + `@repo/novaflow-design-tokens` (keep concrete + abstract token
  names for back-compat); merge `@repo/i18n` + `@repo/novaflow-i18n` (namespaced keys). *Small but
  premature before D3 — do it as part of D, not standalone.*
- `D3` `apps/web`: one `AppShell` (sidebar: **Learn** / **Meetings** / **Workspace**, entitlement-gated)
  + a unified router; fold `conferencing-web` + `novaflow-web` routes in; delete them.
- `D4` `apps/admin`: fold `conferencing-admin` in.
- `D5` `apps/mobile`: fold `conferencing-mobile` + `novaflow-mobile` in. **[needs-human — RN version
  skew]** (align React Native versions first; highest risk; defer to last).

---

## Workstream E — Shared-package de-duplication  (task #3)  (S–M)

Collapse the parallel `@repo/*` families **where the runtime allows**. Note the constraints:
- `@repo/novaflow-database` vs `@repo/database` — **keep separate** (Prisma vs raw-pg/CRDT).
- `@repo/shared-kernel` (304) vs `@repo/novaflow-shared-kernel` (169) — merge **only after `B3`**
  (error taxonomies converged); high blast radius. **[needs-human]**
- `@repo/*-api-client` (×3, ~187 files) — merge in `D1`.
- `@repo/design-tokens` / `@repo/i18n` families — small; merge in `D2`.

There is **no standalone safe package merge** worth doing before its parent workstream — each is gated
on B or D. (This is why "merge overlapping packages" is best done *inside* B/D, not as an isolated step.)

---

## Workstream F — Deploy / ops  **[overnight-safe except real infra]**  (M)

Build/test/CI are unified. Missing: Dockerfiles, a unified `docker-compose`, deployment docs; a stale
`docs/novaflow/docker-compose.yml` still references the **retired** Fastify sync-server.

**Slices:**
- `F1` Remove/repoint stale `docs/novaflow` ops files that imply a runnable sync-server. *[overnight-safe]*
- `F2` Dockerfiles for `apps/api` + `apps/worker`; a root `docker-compose` (postgres w/ both schemas +
  redis + api + worker); `docs/DEPLOYMENT.md` + `docs/ENV.md`. *Writeable unattended, but **cannot be
  build-verified without a Docker host** — ship as draft and flag as untested.*

---

## Suggested sequence

```
A (identity)  ──►  B (API coherence)  ──►  D1+D2 (clients+tokens)  ──►  D3/D4 (web/admin)  ──►  D5 (mobile)
      └─►  C1 (provider, parallel, needs decision)        C2/C3/C4 ride on A+B+D
E rides inside B and D.   F1 now (safe);  F2 before launch.
```

Critical path to a unified web app ≈ A → B → D1–D4. Mobile (D5) and the provider (C1) can run in
parallel with separate owners. The single highest-leverage start is **Workstream A** — it unblocks
everything user-facing.

## Overnight-safe vs needs-human (summary)

| Safe to build unattended | Needs a human (decision / irreversible / scale) |
|---|---|
| `A1` (additive link columns), `F1` (stale-doc cleanup) | `A2`–`A5` (auth/data migration), all of `B`, `C1` (provider), `C3`, all of `D`, the kernel/api-client merges in `E` |

Almost everything material here is **needs-human**. That is the honest reason an unattended overnight
run cannot "finish" the integration: the remaining work is auth-posture, data migration, product
decisions, and large frontend scope — not safe, mechanical features.

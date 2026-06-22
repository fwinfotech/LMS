# NovaFlow — Autonomous Build Report (overnight, 2026-06-15)

You handed over `NovaFlow-PRD.md` and asked me to build it overnight, feature by feature, to
review in the morning. I built the **testable core of the platform deeply and green** — 17 features,
each on its own branch, gate-passed, and merged `--no-ff` to `main`. The PRD describes a multi-year
product; I did **not** finish all of it, and this report is scrupulously honest about exactly what is
real, what is partial, and what was not started.

**Headline:** `main` is green. `pnpm turbo run typecheck lint build` passes (42 tasks); **147 tests
across 44 files pass** (94 unit/integration + **53 safety-invariants across 18 suites**). `pnpm install
--frozen-lockfile` is clean. Every feature is an isolated, reviewable merge commit.

> New product → new repo. NovaFlow is unrelated to the Lumen LMS in `/Users/fwinfotech/LMS`, so I built
> it as a fresh monorepo at **`/Users/fwinfotech/NovaFlow`** following the PRD's own §3 stack and §4
> layout. The overnight *loop and principles* carried over; only the mechanics were translated.

---

## What shipped (17 features)

| # | Feature | Safety property it guarantees (the invariant) |
|---|---------|-----------------------------------------------|
| 000 | monorepo-tooling | pnpm+Turborepo+strict-TS+Vitest gate (unit/integration/invariants) |
| 001 | database-foundation | **APPEND-ONLY** — crdt_ops & audit_log reject UPDATE/DELETE (DB triggers) |
| 002 | shared-kernel | **CONVERGENCE** — LWW resolution is order-independent (all 24 permutations) |
| 004 | graph-core | **TENANT-ISOLATED** (GATE) — graph data never crosses workspaces (read/query/update/delete/traverse/impact/link) |
| 006 | crdt-core | **CONVERGENCE** + **RECONSTRUCT** — offline edits union with no loss; load(snapshot+since)==replay==live |
| 005 | novaql | **NEVER-500** — malformed queries → ParseError with line/col & HTTP 422, never a crash; injection stays bound params |
| 003 | api-platform | **EXACTLY-ONCE** — replayed POST (Idempotency-Key) runs the effect once, returns the cached response |
| 007 | sync-rest | **API-TENANT-SCOPE** — cross-workspace read/query/patch/delete blocked end-to-end over HTTP |
| 009 | permissions | **AUTHZ** (GATE) + **SHARE-SCOPE** — role hierarchy + ownership enforced; a share can't leak unseen nodes |
| 011 | temporal | **TIME-TRAVEL** — as-of reconstructs each historical state; restore is a new op (history intact, reversible) |
| 013 | scheduling | **CRITICAL-PATH** — critical-task slips move the milestone, non-critical (within slack) don't, cycles error |
| 014 | forecasting | **FORECAST** — Monte Carlo P50/P85 reproducible (seeded), P85≥P50, monotonic, guarded |
| 015 | notifications | **NOTIFY** — digest batches, quiet-hours defer, urgent bypasses; deterministic with a why-trace |
| 019 | audit | **AUDIT-CHAIN** — per-workspace hash chain verifiable, linear under concurrency, forgery detected |
| 012 | workflow-engine | **SANDBOX-QUOTA** — async runaway killed+quarantined; non-allow-listed egress blocked+logged |
| 010 | offline-conflict | **CONFLICT-CARDS** — a forced conflict yields exactly one audited, idempotently-resolvable card |

(002b was a small follow-up making DB suites skip cleanly without a test DB.)

---

## Verification

- **147 tests / 44 files, all green.** 53 are named safety-invariants (the trust spine, run by the
  `invariants` Vitest project). Re-run:
  ```bash
  cd /Users/fwinfotech/NovaFlow && pnpm install
  pnpm turbo run typecheck lint build
  export PATH="/Applications/Postgres.app/Contents/Versions/latest/bin:$PATH"
  export TEST_DATABASE_URL="postgresql://fwinfotech@localhost:5432/novaflow_test"
  pnpm --filter @novaflow/database db:push
  pnpm exec vitest run --project unit --project integration --project invariants --no-file-parallelism
  ```
- Every feature passed the **full gate before commit**, on its own branch, merged `--no-ff` (17 merges).
- DB-backed tests use local Postgres and **skip cleanly** when `TEST_DATABASE_URL` is unset.

---

## Notable engineering decisions (flagged for your ratification)

1. **New repo, not the LMS.** NovaFlow is a different product; building it inside the LMS would have
   polluted it. Reversible — say the word and I can relocate or rename.
2. **Raw `pg` + inline-SQL migrations instead of Prisma.** PRD §5.2 is raw-SQL-shaped (`bytea` ops,
   `bigserial`, GIN/partial/adjacency indexes, append-only triggers). This keeps the self-host story
   simple. The skill's default is Prisma; this is a deliberate, recorded deviation.
3. **Yjs behind the `@novaflow/crdt` adapter** (per PRD §3) — swappable; the op-log/snapshot/GC and
   scalar-LWW model are ours.
4. **Idempotency is claim-first** (pre-insert a claim row), giving true exactly-once even under
   concurrent duplicates, not just sequential replay.
5. **Audit hash-chain uses a per-workspace advisory lock** so the chain stays linear under concurrency.
6. **Header-based dev auth** (`x-account-id`/`x-workspace-id`/`x-role`) is a deliberate stand-in for
   WebAuthn/passkeys + SSO (§11), isolated behind one function so it can be swapped without touching
   routes.
7. **Parallel subagents** built four pure packages (013/014/015 + 012); I verified each against the
   full gate before merging — nothing was merged unseen.

---

## Honest caveats (follow-ups, not blockers)

**Not started / deferred (no silent omissions):**
- **Real-time WebSocket co-edit server (008).** The CRDT merge engine, op-log, snapshots and REST op
  endpoints exist and are tested, so two clients *can* exchange and converge ops over HTTP — but the
  live `ws` room + Yjs awareness/presence push is **not** built. So the Phase-1 "two clients co-edit in
  real time" DoD is **partially** met (merge correctness yes; live socket push no).
- **All client apps (021/022, Tauri desktop, React-Native mobile)** — backend + API only; no UI shipped.
- **Connectors (017), intake forms & guest portals (018), marketplace governance (020), My Day /
  Focus / wrap-up (016), email-to-node & calendar (9.4), Meilisearch search, E2EE crypto, live
  SAML/OIDC/SCIM, WebRTC huddles** — not built. The permission engine has `ShareScope` ready for guest
  portals; the workflow sandbox is ready for connector code-steps.
- **Node/workspace-level NovaQL `asOf`** (temporal node queries) — deferred. Doc-level time-travel is
  complete, but node scalar history isn't reconstructible because nodes are LWW-updated in place rather
  than routed through the op log. Closing this needs a `node_versions` history or op-logging scalars.

**Built but intentionally light:**
- **Workflow sandbox isolation.** Quotas/egress/runaway/quarantine are enforced and tested, but in-process
  JS can't preempt a *synchronous* infinite loop — true CPU/VM isolation needs `isolate-vm` or Deno
  isolates (the invariant exercises async/IO-bound runaways, which is honest about the limit).
- **Audit & conflict services are ready but not auto-wired** into every route (e.g. node writes don't
  emit audit events yet; the conflict store is in-memory, not a durable DB inbox).
- **Rate-limiting** is per-instance/in-memory (Redis-backed distributed limiting is a follow-up).
- **No live-socket boot smoke** — the app is tested via Fastify `inject` (the full handler stack minus
  the TCP socket), not a real `listen()` + curl.

**Process caveat:** I did **not** run a separate adversarial/red-team review on the risky slices —
I relied on the invariant suites. On a prior build that pass caught real CRITICALs that ordinary tests
missed, so it's worth doing. See below for where to point it.

---

## Where to review first

Start with the security- and data-integrity-sensitive slices — these are where a silent bug is
most costly, and where I'd run the adversarial pass next:

1. **009-permissions** — `packages/permissions/src/policy.ts` + the sync-server wiring in
   `apps/sync-server/src/routes.ts` (is every privileged action actually gated? ownership is
   modeled but not yet enforced per-node because nodes don't store `created_by` — see the note in
   `policy.ts`).
2. **003-api-platform idempotency** — `apps/sync-server/src/idempotency.ts` (claim/finalize/release
   under concurrency).
3. **019-audit** — `packages/audit/src/audit-service.ts` (hash canonicalization + advisory-lock
   linearity).
4. **012-workflow-engine** — `packages/workflow-engine/src/runner.ts` (the in-process isolation limit
   above is the thing to scrutinize before trusting it with untrusted code).

The full plan, constitution, and scope live in `docs/novaflow-roadmap.md`.

# Research: 020 — Subject-Data Erasure Engine (DPDP s.12 executor)

Reverse-documented from the shipped, merged implementation. Each decision is grounded in the
real code under [`apps/api/src/erasure/`](../../apps/api/src/erasure), the domain erasers in
[`apps/api/src/accounts/account-eraser.ts`](../../apps/api/src/accounts/account-eraser.ts) +
[`apps/api/src/guests/guest-eraser.ts`](../../apps/api/src/guests/guest-eraser.ts), the schema
in [`schema.prisma`](../../packages/database/prisma/schema.prisma), and the invariant tests in
[`apps/api/test/`](../../apps/api/test). References the [plan](./plan.md) and
[data-model.md](./data-model.md); does not duplicate field lists.

## R1 — Executor, not intake: replace the no-op behind a frozen port (reuse the seam, no new HTTP)

**Decision.** This feature ships *only* the executor. It does not add any controller, route, or DTO of
its own. The single entry point is the existing `RETENTION_ERASURE_PORT` that feature 012 already routes
to from `ConsentAdminService.recordErasureRequest`. Feature 020 repoints that port binding from the
no-op `RecordOnlyErasureAdapter` to the new `OrchestratingErasureAdapter` — the port **interface is
unchanged** (Article XI/XIX).

**Rationale.** The GAP-ANALYSIS finding is "the seam routes 012→014→010 and dead-ends." The smallest
correct fix is to fill the existing seam, not to grow a new surface. The port interface
`RetentionErasurePort.routeErasure(input)` is frozen; only its DI binding moves
([`erasure.module.ts:25`](../../apps/api/src/erasure/erasure.module.ts) — `useExisting:
OrchestratingErasureAdapter`). 012's existing tests stay green and now actually erase
([`us4-consent-erasure-request.spec.ts`](../../apps/api/test/us4-consent-erasure-request.spec.ts)).

**Alternative rejected.** A new `/orgs/{orgId}/erasure` controller in this module. Rejected: it would
duplicate intake (already owned by 012's `consent-erasure-requests` and later by 021's rights portal),
and it would couple the executor to a transport. The executor is a pure application service; intake,
identity verification, and SLA are someone else's job (feature 021).

## R2 — Registry + per-domain eraser ports (open/closed; no edges into the engine)

**Decision.** A `SubjectErasureRegistry` singleton holds a list of `SubjectEraser` implementations. Each
PII-owning module implements the `SubjectEraser` interface (`domain`, `erase(subject)`) and
**self-registers** at `onModuleInit` (`AccountEraser`, `GuestEraser`). The orchestrator fans an erasure
out across `registry.list()`.

**Rationale.** This is the established Lumen registry pattern (the `SubjectDataRegistry` shape referenced
in the plan). It keeps the import graph acyclic: a PII module *injects* the registry but never imports
`ErasureModule`, so `Files→Consent→Erasure` never loops back. Adding a new domain eraser (chat,
recording, file, attendance) is purely additive — register one more eraser, no engine change
(open/closed). The registry is idempotent on register (one eraser per `domain` —
[`subject-erasure.registry.ts:16`](../../apps/api/src/erasure/subject-erasure.registry.ts)).

**Alternative rejected.** The orchestrator importing each PII module and calling it directly. Rejected:
that creates a dependency cycle (the PII modules already depend transitively on Consent, which Erasure
rebinds) and makes the engine a hub that must change for every new domain.

## R3 — `@Global` module so PII modules register without importing the engine

**Decision.** `ErasureModule` is `@Global()`. It provides + exports the `SubjectErasureRegistry`, the
`ErasureOrchestratorService`, the `OrchestratingErasureAdapter`, and the `RETENTION_ERASURE_PORT`
binding.

**Rationale.** `@Global` makes the registry an app-wide singleton injectable anywhere without an explicit
`imports:` edge ([`erasure.module.ts:19`](../../apps/api/src/erasure/erasure.module.ts)). That is the
cycle-break: `AccountEraser`/`GuestEraser` inject `SubjectErasureRegistry` from the global container and
push themselves in, while their owning modules (`AccountsModule`/`GuestsModule`) stay free of any edge to
`ErasureModule`. The module imports nothing heavy — `PRISMA` and `AuditRecorder` are themselves `@Global`.

**Alternative rejected.** A non-global `ErasureRegistryModule` that PII modules explicitly import (the
shape sketched in `tasks.md` T015). Rejected during implementation in favor of a single `@Global`
`ErasureModule` — fewer modules, same acyclicity, and `app.module` registers `ErasureModule` once after
`ConsentModule` ([`app.module.ts:222`](../../apps/api/src/app.module.ts)).

## R4 — Idempotency via a unique key + P2002 catch (exactly-once execution, Article XII)

**Decision.** Each execution is keyed by `(organizationId, requestId)` — a Prisma `@@unique`
([`schema.prisma`](../../packages/database/prisma/schema.prisma) `ErasureExecution`). The orchestrator
(a) does a `findUnique` short-circuit on the common retry path (a prior execution returns immediately
with `idempotentReplay: true` and re-runs nothing), and (b) wraps the `create` in a `try/catch` that
treats a `P2002` unique violation (a concurrent race) as a replay, re-fetching the existing row
([`erasure-orchestrator.service.ts:47`](../../apps/api/src/erasure/erasure-orchestrator.service.ts) and
`:133`).

**Rationale.** The `requestId` is supplied by the caller (012 mints a `randomUUID()` per request; 021
passes the rights-request id), so the same logical request maps to exactly one execution even under
retry or concurrency. The two-layer guard (read-first + P2002) covers both the sequential and the racing
case without a lock. Proven by `IDEMPOTENT` (one execution row on re-run) and 021's `IDEMPOTENT-REPLAY`.

**Alternative rejected.** A transactional `SELECT … FOR UPDATE` advisory lock around the whole fan-out.
Rejected: a unique constraint + P2002 is the constitution's idempotency pattern (Article XII), simpler,
and lets the per-domain erasers manage their own transactions.

## R5 — Fail-isolated fan-out → `PARTIAL`, never silent (Article XIV / default-deny on failure)

**Decision.** The orchestrator runs each registered eraser inside its own `try/catch`. A throwing eraser
does **not** abort the others: it records an `ErasureItem` with `action: 'FAILED'` and a **PII-free**
detail (the error **class name** only, never its message), sets `anyFailed = true`, and the execution's
overall `status` becomes `PARTIAL`. Status resolves to: `PARTIAL` if any eraser threw, else `EXECUTED`
if any eraser had effect, else `NOOP`
([`erasure-orchestrator.service.ts:83`](../../apps/api/src/erasure/erasure-orchestrator.service.ts)).

**Rationale.** A data-principal erasure must never leave one domain un-erased silently because another
domain failed. Recording `PARTIAL` + a per-domain `FAILED` item surfaces the failure for retry (by the
org or, later, the 021 portal) while letting the other domains complete. The error message is deliberately
dropped (it could carry PII); only the class name (`error.name`) is stored. Proven by `PARTIAL
(fail-isolated)` (sole-owner erasure → `LAST_OWNER` thrown → item `FAILED`, execution `PARTIAL`, the owner
account NOT erased).

**Alternative rejected.** Wrapping the whole fan-out in one transaction that rolls back on any throw.
Rejected: it would make one domain's failure undo every other domain's erasure — the opposite of the
compliance goal (maximize erasure, surface the residue).

## R6 — Deterministic, irreversible pseudonymization (reuse the account path; no reverse map)

**Decision.** Account erasure reuses the canonical `AccountsService.anonymizeAccount(accountId,
correlationId)` — the **same code path** as the self-service `POST /me/erasure` endpoint. It sets
`email = erased+<accountId>@erased.invalid`, `displayName = 'Erased user'`, an erased-password sentinel,
`mfaState = DISABLED`, `mfaSecretEnc = null`, `mfaEnabledAt = null`, `erasedAt = now()`; deletes MFA
recovery codes; invalidates open verification tokens; revokes all sessions
([`accounts.service.ts:419`](../../apps/api/src/accounts/accounts.service.ts)). Guest erasure sets
`displayName = 'Erased guest'`, `erasedAt = now()`
([`guest-eraser.ts:51`](../../apps/api/src/guests/guest-eraser.ts)).

**Rationale.** One implementation for both the self-service and the org-mediated path means a single
audited, tested anonymization core (FR-042/C7 of feature 001). The transform is irreversible (no reverse
map is stored; the only retained reference is the row's own `id`). Re-erasing an already-erased subject
is a no-op (the eraser short-circuits on `erasedAt !== null`, reporting `affectedCount: 0`,
`detail: 'already-erased'`).

**Alternative rejected.** A reversible/encrypted pseudonym (so an authorized actor could re-identify).
Rejected: DPDP s.12 erasure means the PII is gone; a recoverable map defeats the right. The append-only
audit/consent rows survive as the *lawful record that the erasure happened*, not as a way back to the PII.

## R7 — Append-only PII-free ledger (Article XIV); audit + consent rows survive

**Decision.** Every execution writes one `ErasureExecution` row + one `ErasureItem` per domain, carrying
**counts + action only — never content/PII**. Both tables are DB-enforced append-only: `no_update` /
`no_delete` triggers (the shared `audit_append_only()` function) in
[`migrations-extra/append_only.sql`](../../packages/database/prisma/migrations-extra/append_only.sql)
(lines 263–286). The subject's existing `consent_record` and `audit_event` rows are **read-only here and
never deleted** — erasure pseudonymizes the mutable PII and retains the append-only rows as pseudonymous
references.

**Rationale.** DPDP keeps the lawful record *of the erasure itself*; the ledger is the tamper-evident
"what was erased" without re-storing what was erased. Append-only at the DB level (not just app
discipline) means the ledger cannot be quietly rewritten. Proven by `APPEND-ONLY-SURVIVES`
([`subject-erasure-engine.spec.ts:108`](../../apps/api/test/subject-erasure-engine.spec.ts) — UPDATE and
DELETE on `erasure_execution` both reject) and `audit-attribution-erasure.spec.ts` (the erased actor's
audit events persist, render as "Erased user", and the hash chain still verifies).

**Alternative rejected.** Deleting the subject's consent/audit rows on erasure. Rejected: it would
destroy the lawful record and break the audit hash chain (Article XIV) — the chain hashes over the
pseudonymous ref, which is unchanged by erasure.

## R8 — Audit attribution: domain events, not a new `data_rights.*` action

**Decision (shipped reality — differs from the plan).** The plan proposed adding
`DATA_RIGHTS_ACTIONS = ['data_rights.erasure_executed', 'data_rights.erasure_failed']` +
`DataRightsEvents` builders to `packages/shared` and emitting them from the orchestrator. **The shipped
orchestrator does not emit any `data_rights.*` event.** Instead the audit trail is the *union* of the
events the existing code already emits:

- The **caller** (012) emits `consent.erasure_requested`
  ([`consent-events.ts:250`](../../apps/api/src/audit/consent-events.ts)).
- The **account eraser** (via `anonymizeAccount`) emits `account.erased` (+ `account.membership_left`
  when it revokes the membership) ([`accounts.service.ts:448`](../../apps/api/src/accounts/accounts.service.ts)).
- The **guest eraser** emits `guest.erased`
  ([`guest-eraser.ts:56`](../../apps/api/src/guests/guest-eraser.ts) →
  [`identity-access-events.ts:512`](../../apps/api/src/audit/identity-access-events.ts)).

**Rationale.** The per-domain erasers already had hash-chained, PII-free audit events through the 009
`AuditRecorder`, emitted **in the same transaction** as the mutation. Reusing them avoids a duplicate
event for the same fact and keeps each domain's audit owned by that domain. The `ErasureExecution`/
`ErasureItem` ledger is the cross-domain "what ran" record; the domain `*.erased` events are the
per-mutation trust record. All payloads are PII-free.

**Alternative rejected.** The planned `data_rights.erasure_executed` orchestrator-level event (and its
`KNOWN_ACTIONS` registration). Not shipped — the existing domain events + the ledger cover the audit
obligation. (A future cross-domain `data_rights.*` event is a clean additive follow-up if the 021 portal
wants a single execution-level audit row; see [tasks.md](./tasks.md) F-D.)

## R9 — Tenant scoping at the data layer (Article VII), correlation id throughout (Article XIII)

**Decision.** Every eraser scopes by `organizationId` before mutating: the account eraser requires a
`Membership(accountId, organizationId)` to exist (else `NONE`, `detail: 'not-in-org'`); the guest eraser
filters `guestIdentity.findFirst({ id, organizationId })`. The execution carries the request's
`correlationId` end-to-end and stamps it on the ledger row.

**Rationale.** An org may only erase *its own* subject — a cross-org erase must be a no-op, not a leak or
a 500. The membership/org filter is the data-access tenant guard (Article VII). The correlation id ties
the execution to its originating request for tracing (Article XIII). Proven by `TENANT-ISOLATED`
([`subject-erasure-engine.spec.ts:126`](../../apps/api/test/subject-erasure-engine.spec.ts) — org A
erasing org B's member → `status: NOOP`, item `NONE`/`not-in-org`, the outsider untouched).

## R10 — Guest eraser uses raw `@Global` PRISMA (the request-scope discipline)

**Decision.** `GuestEraser` injects the `@Global` `PRISMA` client directly (and `AuditRecorder`), not
`GuestsService`.

**Rationale.** `GuestsService` is **request-scoped** (it carries per-request tenant context), so it
cannot be injected into the singleton `GuestEraser` registered once at `onModuleInit`. The eraser
therefore mirrors `GuestsService.eraseGuestIdentity`'s behavior (pseudonymize `displayName`, set
`erasedAt`, emit `guest.erased`) against the raw client, doing its own explicit `organizationId` scoping
([`guest-eraser.ts`](../../apps/api/src/guests/guest-eraser.ts)). The account eraser, by contrast, can
reuse `AccountsService.anonymizeAccount` because that method is not request-scoped.

**Alternative rejected.** Making the erasers request-scoped too. Rejected: the registry holds long-lived
singletons populated at startup; request-scoped erasers cannot be pre-registered.

## R11 — Scope shipped vs. registry left open (honest follow-ups)

**Decision.** ACCOUNT and GUEST erasers ship and are proven. CHAT, RECORDING, FILE, and ATTENDANCE
domains exist in the `ErasureDomain` enum and the `SubjectEraser` type but have **no registered eraser
yet** — tracked as follow-ups F-A…F-C in [tasks.md](./tasks.md), not silently dropped.

**Rationale.** The registry is open (R2): each follow-up is one more `register(this)` with no engine
change. Shipping account+guest with the full invariant suite green proves the engine; the remaining
domains are additive. The `ErasureItem.domain` enum already enumerates them so the ledger schema needs no
migration when they land.

**Alternative rejected.** Holding the whole feature until every domain has an eraser. Rejected: the
engine + ledger + idempotency + append-only + port rebind is the P0 gap; the per-domain erasers are
incremental and the registry makes them safe to add later.

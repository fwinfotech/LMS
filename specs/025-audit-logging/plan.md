# Implementation Plan: Audit Logging

**Feature ID:** `025-audit-logging`
**Inputs:** `speckit-prompts/025-audit-logging/plan.md` · spec: `specs/025-audit-logging/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

This plan delivers feature 025-audit-logging (AUD) — the `audit` module that realizes the audit-write
contract bootstrapped in 001, persists a hash-chained append-only `audit_log`, and exposes an admin
query + integrity-verification surface with personal-data redaction. It is built early so later features
(008 roles, 015 enrollments, 019 grading, 020 certificates, 009 consent, admin access / PII reads)
record into an established trail. It is a co-owning feature for the Article-II invariant "audit & consent
records are append-only."

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); React 19 for the admin audit review UI
  (the screen itself ships in 031-admin-experience, consuming this slice's read API).
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`; Node `crypto`
  (SHA-256) for hash-chaining; `@repo/shared-kernel` (the `AuditRecordPort`/`AuditRecord` contract from
  001), `@repo/database`. No BullMQ in this slice (recording is synchronous-in-transaction; the optional
  async export job was deferred — *inferred from the shipped code*).
- **Storage:** PostgreSQL — model `audit_log` (append-only, UPDATE/DELETE blocked by the trigger in
  `prisma/migrations-extra` / append-only SQL). Per-tenant write serialization uses a Postgres advisory
  transaction lock (`pg_advisory_xact_lock(hashtext(tenantId))`) — no Redis lock in the shipped slice.
  Indexes `(tenant_id, created_at)` and `(resource, resource_id)` back the filtered review query. The
  separate `audit_chain_anchor` and `audit_export` tables planned in the input were not built (*inferred*).
- **Testing:** Vitest — invariant (append-only repo + 002 trigger rejects UPDATE/DELETE; hash-chain
  links and re-derivation verify) in `test:invariants:gate`; the controller read path is exercised via
  the policy guard. The chain-verification re-derivation doubles as the tamper-detection test.
- **Target Platform:** api (the audit-record adapter wired globally + the admin read/verify API). No
  separate worker mode and no in-feature SPA dir; the admin SPA review screen is delivered by 031.
- **Project Type:** SpecKit "Web application" structure (`apps/api` backend); admin UI surface lives in
  the 4-app monorepo (`apps/admin`) but lands in 031, not here.
- **Performance Goals:** recording overhead p95 < 50 ms added to the audited action and never on its
  failure path; filtered review query p95 < 3 s over 1M entries (covering-index scan on
  `(tenant_id, created_at)`); chain-verification walks the per-tenant sequence in order.
- **Constraints:** tenant isolation (IV) on every entry; append-only audit (II/IX) — no UPDATE/DELETE,
  hash-chained per tenant; single-source recording (XIV) via the 001 audit-record port (never
  re-emitted through the outbox — audit is a terminal sink); no personal-data values returned (VI — the
  detail payload is omitted from review responses); resource-scoped read authz (V); typed errors
  (403 unauthorized-read); `/v1`.
- **Scale/Scope:** write-heavy, read-light; the trail grows monotonically (never shrinks) and is
  partition-friendly by time; reads are low-volume admin investigations; the per-tenant chain head
  (serialized by the advisory lock) is the only serialization point.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. II/IX append-only + hash-chained `audit_log` (002 trigger +
  append-only SQL; no UPDATE/DELETE path). XIII Observability (audit IS an operability signal). IV
  tenant isolation on every entry. V resource-scoped authz (only org-admin / member-management capable
  read the trail). X typed errors (403 unauthorized-read) + `/v1`. XII clean/hexagonal (`AuditRecordPort`
  from 001; no infra in domain). XIV single-source recording — the audit-record port is the sole writer,
  NOT double-recorded via the outbox. VI no personal-data values returned. XI OpenAPI-first. XVII strict
  TS. XVIII Zod only if an external attestation/anchor callback is added (not in this slice).
- [x] Gate 2 (post-design): re-checked. Deviations from the *input plan* (no Redis lock — used a Postgres
  advisory lock instead; no `audit_chain_anchor`/`audit_export` tables; no BullMQ export job; no in-slice
  SPA) are simplifications that preserve every constitutional invariant; recorded in Complexity Tracking.

## Design notes

- **data-model.md:** entity `AuditLog` (id, tenantId nullable, action, actorId nullable, resource
  nullable, resourceId nullable, correlationId nullable, payload JSON, prevHash, hash, createdAt).
  Invariants — append-only (no UPDATE/DELETE; enforced by the 002 trigger);
  `hash = sha256(prevHash ‖ canonical(record))` where `canonical` covers the stored business fields
  (action, actorId, tenantId, resource, resourceId, metadata) and the previous hash, so any change or
  reorder breaks the chain; per-tenant linear chain (advisory-lock-serialized append reads the current
  head). The hash deliberately excludes `occurredAt`/`createdAt` so the chain re-derives exactly from
  the persisted columns. Events: NONE emitted — audit is a terminal sink (Art. XIV: it does not
  re-publish to the outbox). Indexes `(tenant_id, created_at)` and `(resource, resource_id)`.
- **contracts/:** REST routes under `/v1` — `GET /v1/audit` (filter by `action` and/or `resource`,
  time-ordered most-recent-first, capped result, **payload omitted**), `GET /v1/audit/verify` (re-derive
  the per-tenant chain and return `{ valid, count }`). Typed error: 403 (unauthorized read). No write
  endpoints — recording is internal-only via the audit-record port. *(The planned
  `GET /v1/audit/entries/{id}`, `POST /v1/audit/exports`, `GET /v1/audit/exports/{id}`, and
  `POST /v1/audit/verify` over a range were trimmed to the two read routes above — inferred from shipped
  code.)*
- **application:** `AuditService` with `list(actor, filter)` and `verify(actor)` query use cases, each
  asserting reviewer authority first; the command side is the `record()` method on the audit adapter,
  invoked through the 001 `AuditRecordPort` by every recording feature (computes prevHash/hash under the
  per-tenant advisory lock and writes append-only in one short transaction).
- **infrastructure:** `PrismaAuditAdapter` implements the `AuditRecordPort` defined in 001 (append-only,
  never updates; reads the prev chain head, computes the SHA-256 link, writes the new entry atomically);
  a per-tenant Postgres advisory transaction lock serializes appends without serializing across tenants
  (correctness still falls back to the DB-ordered sequence); `verifyAuditChain(tenantId)` re-derives the
  chain to detect tampering. No Redis, no BullMQ in this slice.
- **presentation:** thin `AuditController` (read-only) behind the JWT auth guard; `AuditService` enforces
  the member-management capability (403 otherwise) and tenant scope; query params for `action`/`resource`.
- **frontend:** delivered in 031-admin-experience — an Audit screen showing the redacted trail and a
  chain-verify status badge over `@repo/api-client` + design system, read-only, no PII rendered,
  localized and timezone-correct.
- **observability:** audit append failures are an operability alarm, not a silent drop; log fields
  carry actorRef (non-PII), action, resource/resourceId, correlationId — never personal data.
- **quickstart.md:** run api, perform a few sensitive actions (a role change via 008, an enrollment via
  015), open `GET /v1/audit` as an admin (confirm no payload), run `GET /v1/audit/verify` (observe
  `valid: true`), attempt to tamper a row directly in the DB (refused by the trigger) and re-verify.

Backend per `references/backend-stack.md`. OpenAPI-first (XI), clean/hexagonal (XII), strict TS (XVII),
Zod for external payloads (XVIII — none here). Per Article XX the tests this feature ships are enumerated
in tasks.md, including the safety-invariant tests (Art. II). The constitution check is run at both gates.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Postgres advisory transaction lock for per-tenant serialization instead of a Redis chain-head lock | The append already runs in a DB transaction; an in-transaction advisory lock keyed on the tenant gives a linear chain with no extra infrastructure and the DB sequence is the source of truth (Art. VIII) | A Redis lock adds a coordinator and a failure mode without improving correctness over the DB-ordered append |
| No `audit_chain_anchor` / `audit_export` tables; export returned inline as a list | The shipped review surface returns a machine-readable list directly; periodic anchoring/sealing and async export jobs were not needed for the MVP slice | Building the seal table and a BullMQ export job up front is scope the trail does not yet require; tracked as a follow-up |
| No BullMQ `audit.export` queue / worker mode | Recording is synchronous-in-transaction; there is no async work in this slice | A queue with no producer is dead infrastructure |
| Admin review SPA deferred to 031 | Keeps this slice backend-only (the read API is the deliverable); the screen consumes it in 031 | Bundling UI here couples the trail's ownership to a screen and duplicates 031's shell |

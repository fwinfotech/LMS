# Checklist: Requirements — Certificates

**Feature ID:** `020-certificates`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-012) has at least one acceptance scenario (P1–P4) and is
  exercised by the GATE invariant test.
- [x] Every success criterion (SC-001…SC-007) is measurable; SC-001/002/003/004/005 are verified by the
  invariant test; SC-006 (cross-org isolation) is guaranteed by tenant-filtered queries; SC-007 (audit) by
  the `certificate.issued` / `certificate.revoked` audit writes.
- [x] Open [NEEDS CLARIFICATION] markers are tracked: branded PDF + QR + signing + async generation +
  consent gate + `Idempotency-Key` header are explicitly deferred (spec + plan Complexity Tracking).

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every read/write filtered by `tenant_id`; no cross-tenant issue/read/revoke.
- [x] Security & authz (Art. V): issue-on-behalf and revoke require member-manage policy; public verify is
  rate-limited (30/min/source) and non-enumerable (24-hex random serial); no serials/PII in logs or audit
  metadata.
- [ ] Privacy/consent (Art. VI): N/A in this slice — the public verify payload exposes no PII, so there is
  no personal-data flow to gate. (Consent gate on a named/branded certificate is a deferred follow-up.)
- [x] Async/events (Art. VII/XIV): `CertificateIssued` / `CertificateRevoked` emitted via the outbox in the
  state-change transaction; single producer; consumed by 021/024 (never called directly).
- [~] API semantics (Art. X): typed errors (403/404/409 semantics via shared-kernel), correlation IDs, and
  `/v1` present; pagination not applied (list-mine is small/unbounded); `Idempotency-Key` header **not**
  used — idempotency is structural (unique constraint + revoke no-op). Tracked deviation.
- [x] Contract-first (Art. XI): routes annotated for OpenAPI 3.1 (`@ApiTags`); `@repo/api-client`
  regenerated.
- [x] Clean/Hexagonal (Art. XII): domain aggregate pure; repository behind `CertificateRepository` port;
  service free of HTTP/SQL.
- [ ] Frontend/a11y (Art. XVI/XIX): no UI in this slice; learner certificate surfaces shipped with
  030/032/036 over `GET /v1/me/certificates`.
- [x] Audit (Art. II/IX): issuance and revocation write append-only, hash-chained `AuditRecord`s (via 025).

## Tests (Art. XX)
- [x] Unit (domain/use-cases): covered through the Postgres-backed GATE invariant test (transitions, gate,
  idempotency, verify min-disclosure).
- [x] Integration (repo/SQL/outbox): the invariant test runs the real Prisma repositories and outbox path.
- [x] ≥1 safety-invariant test in `test:invariants:gate`: `certificate.invariant.test.ts` (INV-1/2/3).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green (merged at b6d2de7 lineage; 020 ✅).

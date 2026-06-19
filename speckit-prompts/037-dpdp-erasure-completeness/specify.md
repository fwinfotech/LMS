# 037 — DPDP Erasure & Export Completeness

## Intent

Close the gap between "we have data-subject rights" (009) and "every part of the
platform actually honours them". Today export and erasure fan out only across the
features that remembered to register a data provider (consent + users), run inline
on the request path with no durable retry or dead-letter handling, and leave the
append-only audit trail (025) full of references to subjects who have since been
erased. There is no mechanism that *proves* coverage, so a new feature that stores
personal data can silently fall outside export and erasure. This slice makes
completeness a verifiable, enforced property.

## Capabilities to build

- A **personal-data registry**: every feature that holds personal data must declare
  a data provider (for export) and an eraser (for erasure) against a single registry,
  and declare which personal-data stores it owns.
- A **completeness gate**: an automated check/test that enumerates the platform's
  personal-data-bearing stores and fails if any is not covered by a registered
  provider AND eraser — so unregistered features cannot ship.
- **Durable async fulfilment**: export and erasure run as idempotent, retry-safe
  worker jobs with a dead-letter path, off the request path (replacing 009's inline
  fulfilment). Re-running a job never produces a second cleartext copy or partially
  re-erases.
- **Erasure ↔ audit reconciliation**: erasure renders personal data unrecoverable
  via crypto-shredding / pseudonymization and NEVER deletes append-only audit or
  consent rows. References to an erased subject inside the audit/consent history
  resolve to a stable pseudonym rather than dangling or re-exposing identity.
- **Legal / litigation hold**: a subject under hold cannot be erased; an erasure
  request for a held subject is suspended (not failed-and-forgotten) and proceeds
  automatically once the hold lifts.

## Dependencies

- Extends 009 (data-subject rights, SubjectDataProvider/Eraser, crypto-shred) —
  takes over fulfilment and adds the coverage guarantee 009 lacks.
- Extends 025 (append-only hash-chained audit) — supplies the subject-reference
  resolution so erased subjects stop being exposed yet rows survive.
- Extends 026 (retention) — adds the legal-hold concept 026 noted as absent and the
  erasure/disposal coordination.
- Relies on 003 (jobs/events) for the worker queue + DLQ; 006 tenancy; 008 authz.

## Open questions

- Export delivery window / SLA target once moved fully async.
- Whether providers self-declare their stores or a central manifest enumerates them
  for the completeness gate.
- Who may place and lift a legal hold, and whether a held erasure request expires.
- How a still-pending export is treated if erasure for the same subject is requested.

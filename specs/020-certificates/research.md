# Research: Certificates

**Feature ID:** `020-certificates`

> Key decisions and the alternatives weighed. This is a GATE feature (Art. II) built after the
> completion/grading invariants (016/019) were green. Several richer options from the source prompt were
> intentionally deferred to keep the slice focused on the safety core.

## D1 — Completion gate: live progress read vs. stored per-course criteria
**Decision:** evaluate at issuance via `ProgressService.computeFor` and require `total > 0 &&
percentage === 100`. No `completion_criteria` table.
**Alternatives:** (a) per-course stored rule combining required-progress and a finalized-grade threshold
(from 019) — rejected for this slice as no course yet defines grade-gated completion and it adds a model +
a `GradePort`; (b) snapshot completion onto the certificate — rejected, the live read is authoritative and
cheap. Grade-threshold criteria remain a documented follow-up.

## D2 — Single active certificate: DB unique constraint vs. application lock
**Decision:** `@@unique(tenant_id, course_id, learner_id)` + read-existing-before-create + catch the
constraint violation and re-read the winner (return it). Race-safe and idempotent without a request key.
**Alternatives:** in-memory/Redis idempotency key — rejected (the unique constraint is the source of truth
and survives concurrency); advisory lock per (course, learner) — rejected as heavier than the unique
constraint already provides.

## D3 — Public verification code: random serial vs. exposing the id
**Decision:** a 24-hex serial from `randomBytes(12)`, stored unique, used as the public lookup key.
**Alternatives:** verify by the UUID primary key — rejected (UUIDv7 leaks ordering/time and ties the public
surface to the internal id); a signed/HMAC code — deferred with the document/signing work. The random
serial makes identifiers non-enumerable (Art. V) and decouples public ↔ internal identity.

## D4 — Verification disclosure: minimal non-PII payload
**Decision:** return only `{ valid, status, courseId, issuedAt }` for a known serial and `{ valid:false }`
for an unknown one.
**Alternatives:** include learner name + organization (as the prompt's "valid" disclosure) — deferred
because it introduces a personal-data flow that would require the Art. VI consent gate; the slice keeps the
public surface PII-free so no consent gate is needed. SC-004 (0 PII fields) is met by construction.

## D5 — Rate limiting & anti-enumeration
**Decision:** reuse the 001 `@RateLimit(30, 60)` decorator on the public verify route (30/min/source);
combined with the random serial, enumeration is infeasible.
**Alternatives:** a dedicated token-bucket in Redis for verification — deferred; the existing decorator
meets the default 30/min/source requirement.

## D6 — Events via outbox (Art. VII/XIV)
**Decision:** emit `CertificateIssued` / `CertificateRevoked` through `appendToOutbox` in the same
transaction as the certificate write; this feature is the sole producer and never calls 021/024 directly.
**Alternatives:** direct method calls into notifications/gamification — rejected (couples modules, breaks
single-subscriber-per-event); synchronous in-process bus — rejected (outbox gives at-least-once durable
delivery).

## D7 — Document generation (PDF + QR + signing): deferred
**Decision:** not built in this slice. No worker mode, no object-storage adapter, no render/QR/hash/sign
toolchain.
**Alternatives:** build the async `certificates.generate` BullMQ queue now — rejected as it adds a worker,
a 013 storage dependency, and a render toolchain without exercising a new safety property; the GATE
invariant (no-cert-before-completion) is fully provable without a document. Tracked as a follow-up
alongside the consent gate on a named/branded certificate.

## D8 — Module shape: single-file module
**Decision:** controller + DTOs + module metadata live in `certificates.module.ts`, with thin
`domain`/`application`/`infrastructure` directories — the compact pattern used across small backend slices
017–024.
**Alternatives:** full per-layer file fan-out — unnecessary for a four-route module; the compact form keeps
clean-architecture boundaries while reducing file count.

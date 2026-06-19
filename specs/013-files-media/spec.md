# Feature Specification: Files & Media

**Feature ID:** `013-files-media`
**Status:** Implemented
**Inputs:** `speckit-prompts/013-files-media/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Large learning assets — course videos, lesson PDFs, images, and uploads — can be uploaded, scanned for
safety, stored, and delivered securely and quickly, so that course authors and learners exchange files
without the platform ever proxying the bytes or serving harmful content.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an instructor, I want to upload a course asset (video, PDF, or image) directly to
  storage and reference it in my content, so that learners can later view or download it.
  - Acceptance (Given/When/Then):
    - Given a file within the allowed size and type, When I request an upload, Then I receive a direct,
      time-limited way to send the file to storage without the bytes passing through the platform's main
      request path, and the asset starts in a not-yet-available state.
    - Given my upload finished and the asset passed the safety scan, When I view the asset, Then it is
      marked available and I can obtain a time-limited link to view or download it.
    - Given a file whose declared type does not match its actual content, or whose size exceeds the
      limit, When I request the upload, Then the request is rejected with a clear, machine-readable
      reason (or quarantined after the fact) and no deliverable asset results.

- **P2:** As a learner, I want to download or stream a file I am permitted to access through a fast
  delivery network, so that playback and downloads are quick regardless of my location.
  - Acceptance: Given an available asset I am authorized to access, When I request it, Then I receive a
    time-limited delivery link served from a content-delivery network rather than the platform's main
    request path; Given the link has expired, When I retry, Then access requires requesting a fresh link.

- **P3:** As a platform operator, I want every uploaded file scanned for malware before it can be
  served, with infected files quarantined, so that no harmful content reaches users.
  - Acceptance: Given a newly uploaded file, When the safety scan runs, Then the asset stays unavailable
    until the scan reports clean; Given the scan reports infected, Then the asset is quarantined, never
    served, and the event is recorded.

## Functional requirements

- **FR-001:** The system MUST let an authorized person obtain a time-limited authorization to upload a
  single file directly to storage, recording the intended asset, owner, organization, declared type, and
  size before the bytes are sent.
- **FR-002:** The system MUST NOT route the bytes of large asset uploads or downloads through its main
  application request path.
- **FR-003:** The system MUST verify, after upload, that the file's actual content matches its declared
  type, and MUST quarantine files whose content does not match the declared type.
- **FR-004:** The system MUST enforce per-type maximum file sizes and an allow-list of permitted file
  types, rejecting any upload that violates either before an asset is registered.
- **FR-005:** The system MUST keep every newly uploaded asset in a not-yet-available state until a
  malware/safety scan completes with a clean result.
- **FR-006:** The system MUST scan every uploaded file for malware off the main request path and MUST
  quarantine any file that fails the scan so it can never be delivered.
- **FR-007:** The system MUST mark an asset available only after both the content-type verification and
  the safety scan have succeeded, and MUST keep a transient scan error retryable (the asset stays in the
  scanning state) so a transient failure does not permanently block a clean file.
- **FR-008:** The system MUST issue time-limited delivery links for available assets to authorized
  people, and MUST refuse delivery for any asset that is not available.
- **FR-009:** The system MUST ensure each asset belongs to exactly one organization and MUST never allow
  a person in one organization to read or write another organization's assets.
- **FR-010:** The system MUST treat repeated requests to register the same upload (same upload intent)
  as safe, producing at most one stored asset for a given intent.
- **FR-011:** The system MUST allow an authorized owner to delete an asset, after which it is no longer
  delivered.
- **FR-012:** The system MUST record an asset's lifecycle state (pending upload, scanning, available,
  quarantined, deleted) and the outcome of each scan, and MUST emit state-change events for downstream
  consumers.
- **FR-013:** The system SHOULD be able to generate derived assets (e.g. a thumbnail/preview) from an
  original as background work that does not delay the upload response. *(inferred — derived-asset
  generation is specified but not implemented in this slice; thumbnail/transcode jobs are deferred.)*
  [NEEDS CLARIFICATION: which derived assets are required at launch — thumbnails only, or also video
  transcoding? — deferred.]
- **FR-014:** The system MUST consent-gate any asset flow that captures or exposes a person's personal
  data (for example, learner assignment uploads). *(inferred — consent-gating of PII uploads is deferred
  to feature 018; this slice does not yet gate uploads.)*

## Key entities (plain-language business concepts)

- **Media Asset:** a stored file owned by one person within one organization; has a declared type, an
  actual verified type, a size, a storage location, a lifecycle state (pending, scanning, available,
  quarantined, deleted), a recorded scan outcome, and an optional upload-intent key for idempotency.
- **Upload Authorization:** a short-lived, signed permission tied to a single intended asset and storage
  location, allowing the file to be sent directly to storage once. *(modeled as a transient value
  returned at registration, not a separate stored record.)*
- **Safety Scan Result:** the outcome (clean, infected, error, type_mismatch) of scanning/verifying an
  uploaded file; gates whether the asset may become available. *(folded into the Media Asset's scan-
  result field rather than a separate table.)*
- **Delivery Link:** a short-lived, access-controlled signed reference that lets an authorized person
  view or download an available asset from the delivery network.
- **Derived Asset:** a generated version of an original (thumbnail/preview or transcoded rendition)
  linked to its source. *(inferred — specified but deferred; no derived-asset entity is built yet.)*

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A large file (up to the per-type limit, including multi-GB video) can be uploaded without
  the platform's main request path ever carrying the file's bytes (0 bytes proxied), in no more than 2
  user actions (request authorization, then send the file).
- **SC-002:** 100% of files are unavailable for delivery until their safety scan completes clean; no file
  that fails the scan is ever delivered (0 infected files served).
- **SC-003:** 100% of uploads whose declared type does not match their actual content are quarantined
  before becoming available.
- **SC-004:** Clean type-matching uploads become available immediately after the upload-complete step is
  processed.
- **SC-005:** A delivery link grants access for no longer than its stated validity window (default 15
  minutes); a non-available asset yields no delivery link.
- **SC-006:** 0 cross-organization asset accesses succeed across the full test suite.
- **SC-007:** Re-sending the same upload-registration request (same upload-intent key) produces exactly
  1 stored asset.
- **SC-008:** A download/stream start request for an available asset returns a usable delivery link in a
  single request.

## Assumptions

- Assumes feature 001 (API platform) is delivered (typed error model, idempotency handling, rate
  limiting, pagination/versioning, audit-write contract).
- Assumes feature 003 (jobs & events foundation) is delivered (transactional outbox for state-change
  events; reliable background processing).
- Assumes feature 008 (auth) provides the principal and resource-ownership policy used for owner checks.
- Assumes feature 012 (lessons) consumes the media-availability signal so unavailable assets block
  lesson publish.
- Assumes a managed object-storage + content-delivery capability and a malware/safety-scan capability
  are available; exact providers are an implementation detail (local stand-ins ship in this slice).
- Default delivery-link validity is 15 minutes. Consent-gating of personal-data uploads is deferred to
  018; derived-asset generation and adaptive-bitrate/captions are deferred. [NEEDS CLARIFICATION:
  per-type size limits and the full type allow-list were resolved with sane defaults in this slice.]

**Implements** MED, SEC; **satisfies** Articles VII, IX (and IV, V, X cross-cutting).

---

## Definition of Done (inherited by every feature — Lumen constitution)

Every feature, in addition to its own acceptance scenarios, is **not done** until:

- **Tests (Art. XX):** every code task ships with a test; unit + integration + contract pass; any safety
  invariant it touches is covered by `test:invariants:gate`.
- **Contract-first (Art. XI):** new/changed routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- **Strict TS (Art. XVII):** compiles clean under strict mode, no `any`.
- **Clean/Hexagonal (Art. XII) & use-case purity (Art. III):** rules in the domain; thin controllers;
  infra behind ports; use cases free of HTTP/SQL/Redis.
- **Multi-tenancy (Art. IV):** tenant-scoped data carries `tenant_id`, filtered by tenant, no cross-tenant path.
- **Security & authz (Art. V):** resource-scoped authorization in the application layer; rate-limited where
  public; no secrets/PII in logs.
- **Privacy/consent (Art. VI):** personal-data flows consent-gated; data-subject rights honored; erasure
  via crypto-shred (never deletes audit).
- **Async/events (Art. VII, XIV):** jobs idempotent + retry-safe with DLQ; state changes via outbox; one
  subscriber owns each event.
- **API semantics (Art. X):** machine-readable error codes + correlation IDs; `Idempotency-Key` on
  non-idempotent POSTs; pagination/filter/sort; `/v1`.
- **Frontend (Art. XIX) & a11y/design-system (Art. XVI):** UI consumes `@repo/api-client` +
  `@repo/design-tokens`/`ui-*`; TanStack Query owns server state; WCAG 2.1 AA; light/dark;
  `prefers-reduced-motion`; localized (Art. XV), timezone-correct, INR-aware.
- **Observability (Art. XIII):** traces/logs/metrics with correlation IDs.
- **Audit (Art. II/IX):** sensitive actions write append-only, hash-chained `AuditRecord`s.
- **Gates green:** `pnpm turbo run typecheck lint build && pnpm turbo run test:integration &&
  pnpm test:invariants:gate` and `ci.yml` pass.

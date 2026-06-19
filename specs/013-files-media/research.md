# Research: Files & Media

**Feature ID:** `013-files-media`

Key decisions taken while building the slice, with alternatives weighed. Items grounded in code; a few
infer rationale from the plan and are marked.

## D1 — Direct-to-storage, API never proxies bytes (FR-002, §16)
**Decision:** the API issues a signed upload URL at register and a signed delivery URL at download; the
client PUTs/GETs bytes directly to storage/CDN. The API only handles metadata + lifecycle.
**Alternative rejected:** proxying bytes through the API — would make the API a bandwidth bottleneck and
violate §16. Ports (`ObjectStoragePort`) keep the real provider swappable.

## D2 — Single `media_asset` model; scan outcome as a column
**Decision:** fold lifecycle state and scan outcome into the `media_asset` row (`state`, `scan_result`)
rather than separate `scan_result` / `derived_asset` tables.
**Alternative rejected:** normalized scan-result/derived-asset tables — add joins with no current
consumer; one scan outcome per asset suffices for this slice. Derived assets are deferred, so no table.

## D3 — Inline verify + scan in `complete` (not a worker job yet)
**Decision:** `complete` runs content-type verification then the malware scan synchronously, then
resolves the state, all behind ports. A transient scan `error` keeps the asset `scanning` (retryable).
**Alternative rejected:** a DLQ-backed BullMQ scan job now — adds Redis/BullMQ surface for stand-in
adapters with no real AV provider. The ports preserve the seam; the async worker is a documented
follow-up. *(rationale partly inferred from the plan's worker intent vs. the shipped inline path.)*

## D4 — Local stand-in adapters for storage / verifier / scanner
**Decision:** ship `LocalObjectStorage` (inert signed URLs), `TrustingContentVerifier` (returns declared
type), and `CleanMalwareScan` (reports clean) so the full lifecycle is exercisable end-to-end without
external infra.
**Alternative rejected:** wiring real S3/CDN/AV now — blocks the lifecycle behind credentials and
external services; providers are an implementation detail behind the existing ports.

## D5 — Idempotent registration via `intentKey` + unique `(tenant, intent_key)`
**Decision:** registration is idempotent on a body `intentKey`; a repeat looks up the existing asset and
returns a fresh signed upload URL for the same storage key. Enforced by `@@unique([tenantId, intentKey])`.
**Alternative rejected:** the request-scoped `Idempotency-Key` header (Art. X mechanism) — doesn't tie
naturally to the persisted asset across the multi-step upload. Recorded as a deviation in the plan.

## D6 — Availability adapter realizes 012's port (cross-module wiring)
**Decision:** `MediaAvailabilityAdapter` implements 012's `MediaAvailabilityPort` (an asset key is
available only when its asset state is `available`); `LessonsModule` is rewired from the default
all-available stub to it, making no-publish-with-unavailable-asset real.
**Alternative rejected:** leaving lessons on the optimistic stub — would let lessons publish referencing
pending/quarantined assets.

## D7 — Type allow-list + per-type size caps with sane defaults
**Decision:** resolve the open [NEEDS CLARIFICATION] with a fixed allow-list (`image/png|jpeg|webp` 20 MB,
`application/pdf` 100 MB, `video/mp4|webm` 2000 MB, `audio/mpeg` 200 MB, `text/plain` 5 MB) validated at
register before any asset is created.
**Alternative rejected:** accept-anything with post-hoc rejection — leaks storage and complicates the
quarantine path; the allow-list fails fast at 422.

## D8 — Audit on register + download-link issuance; no URLs/PII logged
**Decision:** write append-only audit records for `media.upload_registered` and
`media.download_link_issued`; never log signed URLs.
**Alternative rejected:** auditing every read — noise without a safety benefit; the sensitive actions are
creation and access-link issuance.

## Deferred / open
- Async scan/transcode/thumbnail worker + provider scan-callback route (D3).
- Real object-storage/CDN + malware-scan providers (D4).
- Consent-gate for PII uploads → feature 018 (FR-014).
- Derived assets (thumbnails / transcode) + shared upload UI component (FR-013).
- Adaptive-bitrate streaming / captions — left as [NEEDS CLARIFICATION].

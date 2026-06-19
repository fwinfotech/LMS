# Quickstart: Files & Media

**Feature ID:** `013-files-media`

Demonstrates the full asset lifecycle: register → direct upload → complete (verify + scan) → available →
signed delivery link. Bytes never traverse the API.

## Prerequisites
- Local Postgres reachable (see memory: Local Postgres DB tests / Run full stack locally).
- `apps/api` built and running: `pnpm --filter @repo/api build && pnpm --filter @repo/api start`
  (boots NestJS; serves under `/v1`).
- A bearer token from feature 008 (register → verify → login) and the tenant header used by your setup.
- This slice uses local stand-in adapters: the signed upload/download URLs are inert placeholders, the
  content verifier trusts the declared type, and the scanner reports clean — so the lifecycle runs
  end-to-end without S3/CDN/AV.

## 1. Register an upload (→ pending + signed upload URL)
```bash
curl -sX POST http://localhost:3000/v1/media/uploads \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"filename":"intro.mp4","contentType":"video/mp4","sizeBytes":10485760,"intentKey":"demo-1"}'
# → 201 { assetId, storageKey, uploadUrl, fields, state:"pending" }
```
Re-running the same call with the same `intentKey` returns the **same** `assetId` (idempotent, FR-010).
A disallowed `contentType` or out-of-range `sizeBytes` returns `422` (FR-004).

## 2. Send the bytes directly to storage (off the API path)
With a real adapter you would `PUT` the file to `uploadUrl`. With the local stand-in the URL is inert —
just proceed to complete. The key point: the API never carries the bytes (FR-002).

## 3. Complete the upload (verify content type + scan → resolve)
```bash
curl -sX POST http://localhost:3000/v1/media/$ASSET_ID/complete \
  -H "authorization: Bearer $TOKEN"
# → 200 { id, declaredType, actualType, state:"available", scanResult:"clean" }
```
- Clean + type-match → `available`.
- Type mismatch → `quarantined` (`scanResult:"type_mismatch"`), never delivered (FR-003).
- Infected → `quarantined` (`scanResult:"infected"`) (FR-006).
- Transient scan error → stays `scanning`, retry `complete` later (FR-007).

## 4. Get a signed delivery link (available only)
```bash
curl -s http://localhost:3000/v1/media/$ASSET_ID/download -H "authorization: Bearer $TOKEN"
# → 200 { url, expiresAt }   (15-minute TTL)
```
Requesting download for a non-available asset returns `409` (`MediaNotDeliverableError`, FR-008).
Cross-tenant / non-owner access returns `403` (FR-009).

## 5. Inspect or delete
```bash
curl -s  http://localhost:3000/v1/media/$ASSET_ID          -H "authorization: Bearer $TOKEN"   # state + metadata
curl -sX DELETE http://localhost:3000/v1/media/$ASSET_ID    -H "authorization: Bearer $TOKEN"   # 204, no longer delivered
```

## Cross-module effect (012)
Once an asset is `available`, `MediaAvailabilityAdapter` reports it available to LessonsModule, so a
lesson referencing it can publish; a pending/quarantined asset blocks lesson publish.

## Run the tests
```bash
pnpm --filter @repo/api test -- media           # unit + integration
pnpm test:invariants:gate                        # no-delivery-before-available; tenant/owner isolation
```

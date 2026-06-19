# Contracts: Mobile Experience & Offline Learning

**Feature ID:** `032-mobile-experience-offline`

## No new API surface

This feature adds **no new routes** and makes **no OpenAPI/schema change**. It is overwhelmingly frontend:
the mobile client assembles existing learner surfaces and adds an on-device offline capture-and-sync core
that **replays into a route that already exists** from feature 016. The `@repo/api-client` does not need
regeneration for this slice.

## Consumed contract (feature 016 — progress tracking)

`POST /v1/courses/{courseId}/lessons/{lessonId}/complete`

- **Purpose:** record a lesson completion for the authenticated learner (idempotent, offline-safe).
- **Auth:** bearer token (the signed-in learner); enrolled-only, published-lesson-only, at-most-one
  completion per learner-and-lesson — all enforced server-side by feature 016 (the mobile client adds no
  completion authority).
- **Idempotency:** the mobile client sends `Idempotency-Key: ${courseId}:${lessonId}` (the completion key).
  Resending the same captured completion has no additional effect.
- **Client interpretation of the response (`apps/mobile/src/lib/api.ts`):**
  - `2xx` → completion recorded → treat as synced (drop from queue).
  - `409` (already completed) → idempotent success → treat as synced (drop from queue).
  - any other status / network error / thrown → treat as failed → **retain in the queue** for the next
    sync (no-loss).

## Future contract additions (descoped — would be OpenAPI-first if built)

If the descoped capabilities are picked up, each would be added OpenAPI-first and `@repo/api-client`
regenerated:
- a **device-token registration** route (for feature 021 push), and/or
- a **download manifest** read enumerating a lesson's downloadable media (over feature 013 signed URLs).

Neither was needed for the built scope.

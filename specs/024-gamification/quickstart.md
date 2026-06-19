# Quickstart: Gamification

**Feature ID:** `024-gamification`

Demonstrates the deterministic, idempotent award slice end-to-end: award milestones, prove no
double-award on replay, read the recognition summary, and read the org leaderboard.

## Prerequisites
- Local Postgres with `TEST_DATABASE_URL` set (see memory: Local Postgres DB tests).
- `@repo/database` migrated/pushed so `gamification_award` exists.

## Run the tests (fastest path to see the slice work)
```bash
# Idempotent awards + leaderboard + cross-org isolation
pnpm --filter @repo/api test -- gamification
# Or via the gate (includes the safety invariants)
pnpm test:invariants:gate
```
Expected: a learner awarded `lesson_completed` (10) twice + `certificate_issued` (100) once shows
`points = 110`, `awards = 2` (the duplicate lesson is ignored), and holds the `course_complete` badge;
the org leaderboard ranks that learner `#1` at 110 points; a read under a different tenant returns
`points = 0` (no cross-org leakage).

## Demo via HTTP (when the API is booted)
1. Boot the API against Postgres and obtain a learner JWT (see memory: Run full stack locally — login as
   the demo learner, org `demo-tenant-uuid`).
2. Drive awards through the exported use case (the worker outbox subscriber over 016/020 events is a
   follow-up). For a manual demo, call `GamificationService.award` (e.g. from a script or test) for:
   - `{ sourceType: 'lesson_completed', sourceId: <lessonId> }`
   - the same call again → confirm it is ignored (no duplicate points)
   - `{ sourceType: 'certificate_issued', sourceId: <certId>, badge: 'course_complete' }`
3. Read the summary:
   ```bash
   curl -H "Authorization: Bearer $JWT" http://localhost:3000/v1/gamification/me
   # { "points": 110, "badges": ["course_complete"], "awards": 2 }
   ```
4. Read the leaderboard (org-scoped, top 20 by points):
   ```bash
   curl -H "Authorization: Bearer $JWT" http://localhost:3000/v1/gamification/leaderboard
   # [ { "rank": 1, "learnerId": "…", "points": 110 }, … ]
   ```
5. Confirm isolation: a learner authenticated under a different organization sees none of the above
   participants and a `points` total of 0.

## What this proves
- Recognition is automatic and deterministic (fixed milestone→points map).
- Replaying the same milestone never double-awards (DB unique key; P2002 swallowed).
- All summary/leaderboard data is strictly tenant-scoped (Art. IV).

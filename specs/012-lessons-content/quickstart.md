# Quickstart: Lessons & Content

**Feature ID:** `012-lessons-content`
**Module:** `apps/api/src/modules/lessons`

Demonstrates the slice end-to-end: scaffold a course, build a lesson, hit the publish gates, then read the
learner curriculum and confirm ordering, release-gating, and prerequisite locking.

## Run

```bash
# from repo root — see memory: run-full-stack-locally
pnpm install
pnpm --filter @repo/database prisma migrate dev      # creates lesson + content_block tables
pnpm --filter @repo/api dev                          # NestJS API on :3000 (adjust per your env)
```

Tests for just this feature:

```bash
pnpm --filter @repo/api test lessons                 # unit + integration (Postgres-gated)
pnpm test:invariants:gate                            # includes lesson safety invariants
```

> Integration/invariant tests `skipIf` no test DB — see memory: local-postgres-db-tests.

## Demo (authenticated as the owning instructor; `:cid` = a draft course from 011 with a section `:sid`)

```bash
# 1) add a lesson in a section
curl -XPOST .../v1/courses/:cid/sections/:sid/lessons -d '{"title":"Intro","durationMinutes":10}'
#   -> 201 { id, position:0, published:false, ... }

# 2) set its content blocks (text + a video referencing a stored asset)
curl -XPUT .../v1/courses/:cid/lessons/:lid/blocks -d '{"blocks":[
  {"kind":"text","text":"Welcome"},
  {"kind":"video","assetKey":"asset-123"}
]}'

# 3) publish with the asset NOT yet available  -> 409 { reasons:["asset_unavailable:asset-123"] }
curl -XPOST .../v1/courses/:cid/lessons/:lid/publish

# 4) make the asset available (feature 013), then publish  -> 200 { published:true }
curl -XPOST .../v1/courses/:cid/lessons/:lid/publish

# 5) (optional) schedule a future release / gate behind a prerequisite
curl -XPUT .../v1/courses/:cid/lessons/:lid/release       -d '{"releaseAt":"2030-01-01T00:00:00Z"}'
curl -XPUT .../v1/courses/:cid/lessons/:l2/prerequisites  -d '{"prerequisiteIds":["'$lid'"]}'

# 6) instructor curriculum (everything) vs learner view (published+released+unlocked only)
curl .../v1/courses/:cid/curriculum
curl .../v1/courses/:cid/learn
#   -> learner sees only published lessons; not-released -> reason:"not_released", blocks:[];
#      prereq-not-completed -> reason:"locked", blocks:[]; available -> blocks populated
```

## What to confirm

- Empty lesson → publish refused (`no_content`).
- Lesson with an unavailable referenced asset → publish refused, asset named.
- Editing blocks of a **published** lesson → 409 (draft-only restructure).
- Reorder with a foreign section or duplicate ids → 422; cross-owner reorder → 403.
- Learner view: unpublished/not-released/locked lessons carry **no** block content; available lessons do.
- Deleting a section cascade-removes its lessons; a prereq pointing at a deleted lesson does not lock.

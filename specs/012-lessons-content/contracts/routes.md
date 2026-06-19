# API Contracts: Lessons & Content

**Feature ID:** `012-lessons-content`
**Base:** `/v1` · OpenAPI tag `lessons` · all routes behind `JwtAuthGuard` · authz = course owner / admin

> Typed errors: **403** not the course owner (`NotCourseOwnerError`) · **404** lesson/course not found
> (`LessonNotFoundError`) · **409** publish precondition unmet (`LessonNotPublishableError`) or
> draft-only restructure violated (`CannotEditPublishedLessonError`) · **422** validation (bad title /
> duration / block / reorder set) or prerequisite cycle (`PrerequisiteCycleError`).

## Authoring (instructor / admin)

| Method | Path | Body | Success | Errors |
|---|---|---|---|---|
| POST | `/v1/courses/:courseId/sections/:sectionId/lessons` | `{ title, durationMinutes? }` | 201 LessonView | 403, 404, 422 (unknown section / bad title/duration) |
| PUT | `/v1/courses/:courseId/sections/:sectionId/lessons/order` | `{ orderedIds: string[] }` | 204 | 403, 422 (foreign section / duplicate ids / not the exact set) |
| PATCH | `/v1/courses/:courseId/lessons/:lessonId` | `{ title?, durationMinutes? }` | 200 LessonView | 403, 404, 422 |
| DELETE | `/v1/courses/:courseId/lessons/:lessonId` | — | 204 (soft-delete) | 403, 404 |
| PUT | `/v1/courses/:courseId/lessons/:lessonId/blocks` | `{ blocks: BlockInput[] }` | 200 LessonView | 403, 404, 409 (lesson published — draft-only), 422 (bad block) |
| PUT | `/v1/courses/:courseId/lessons/:lessonId/release` | `{ releaseAt: ISOstring \| null }` | 200 LessonView | 403, 404, 422 |
| PUT | `/v1/courses/:courseId/lessons/:lessonId/prerequisites` | `{ prerequisiteIds: string[] }` | 200 LessonView | 403, 404, 422 (non-course id / self / cycle) |
| POST | `/v1/courses/:courseId/lessons/:lessonId/publish` | — | 200 LessonView | 403, 404, 409 (no content / unavailable asset — names it) |
| POST | `/v1/courses/:courseId/lessons/:lessonId/unpublish` | — | 200 LessonView | 403, 404 |
| GET | `/v1/courses/:courseId/curriculum` | — | 200 CurriculumView (all lessons + block counts) | 403, 404 |

## Learner

| Method | Path | Body | Success | Errors |
|---|---|---|---|---|
| GET | `/v1/courses/:courseId/learn` | — | 200 LearnerCurriculumView | 404 (course not found / not published) |

## Payload shapes

```
BlockInput   = { kind: 'text'|'video'|'file'|'embed', text?, assetKey?, url?, id? }
               // text → text required; video/file → assetKey required (reference only);
               // embed → url required (http/https)

LessonView   = { id, courseId, sectionId, position, title, durationMinutes,
                 published, releaseAt, prerequisiteIds, blocks: Block[] }
Block        = { id, kind, text, assetKey, url, position }

CurriculumView        = { courseId, sections: [{ sectionId, title, position,
                          lessons: [{ id, position, title, durationMinutes, published,
                                      releaseAt, blockCount }] }] }

LearnerCurriculumView = { courseId, sections: [{ sectionId, title, position,
                          lessons: LearnerLesson[] }] }   // only published lessons listed
LearnerLesson         = { id, position, title, durationMinutes, available,
                          reason: 'available'|'not_released'|'locked',
                          blocks: Block[] }                // blocks empty unless available
```

## Notes

- Publish refusal (409) reports machine-readable reasons: `no_content` and/or `asset_unavailable:<key>`.
- `releaseAt` is sent/returned as an ISO-8601 string and stored as a UTC instant (Art. XV).
- `/blocks`, `/release`, `/prerequisites`, and `/order` are whole-set PUT replaces (idempotent);
  publish/unpublish are idempotent POSTs — no `Idempotency-Key` header required.
- The learner read returns only published lessons, and only `available` lessons carry block content.

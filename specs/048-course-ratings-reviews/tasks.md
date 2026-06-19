# Tasks: Course Ratings & Reviews

**Feature ID:** `048-course-ratings-reviews` · plan: `specs/048-course-ratings-reviews/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/reviews` with `domain/`, `application/`,
  `infrastructure/`, `presentation/` folders and `reviews.tokens.ts` injection tokens
  (`REVIEW_REPOSITORY`, `RATING_READ`, `ELIGIBILITY_PORT`, `ORG_REVIEW_SETTINGS`). [RATINGS]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `CourseReview` (id, tenantId, courseId, learnerId, stars, comment?,
  state default `visible`, editedAt?, createdAt, updatedAt, deletedAt? with
  `@@unique([tenantId, courseId, learnerId])` and `@@index([tenantId, courseId, state, deletedAt])`),
  `ReviewReport` (id, tenantId, reviewId, reporterId, reason, createdAt with
  `@@index([tenantId, reviewId])`), and `ReviewResponse` (id, tenantId, reviewId, responderId, body,
  createdAt, updatedAt with `@@unique([reviewId])`) in `packages/database/prisma/schema.prisma`; one
  migration adds `course_review`/`review_report`/`review_response`; add the three tables to the
  test-harness TRUNCATE list. [RATINGS]
- [ ] T011 [test] Schema invariant test: `(tenantId, courseId, learnerId)` unique blocks a duplicate
  review row, `(reviewId)` unique blocks a second response, and a cross-tenant read returns 0 —
  `apps/api/src/modules/reviews/reviews.invariant.test.ts`. [RATINGS]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] `Stars` value object (`apps/api/src/modules/reviews/domain/stars.ts`) — integer
  bounded `1..5`, rejected otherwise (INV-2). [RATINGS]
- [ ] T021 [test] Unit test of `Stars` bounds (1 and 5 accepted; 0, 6, non-integer rejected) —
  `apps/api/src/modules/reviews/domain/stars.test.ts`. [RATINGS]
- [ ] T022 [domain] `ReviewState` (`visible | hidden`) + `CourseRatingAggregate` read model and pure
  `computeAggregate(rows, minForAverage)` helper (average = mean of counting stars rounded to 1 decimal,
  `null` when `count < minForAverage`; `count`; `distribution[1..5]`) in
  `apps/api/src/modules/reviews/domain/rating-aggregate.ts`. [RATINGS]
- [ ] T023 [test] Unit test of `computeAggregate`: average round/min-threshold suppression (`null` below
  min), distribution counts, neutral-not-zero below threshold —
  `apps/api/src/modules/reviews/domain/rating-aggregate.test.ts`. [RATINGS]
- [ ] T024 [domain] Ports + typed errors in `apps/api/src/modules/reviews/domain/`: `ReviewRepository`,
  `RatingReadPort`, `EligibilityPort`, `OrgReviewSettingsPort`, `RatingProjectionPort`,
  `RatingSignalPort`; errors `ReviewIneligibleError` (403, with reason), `ReviewModerationForbiddenError`
  (403), `ReviewStateConflictError` (409), `ResponseAlreadyExistsError` (409), `ReviewNotFoundError`
  (404), `CourseNotFoundError` (404). [RATINGS]
- [ ] T025 [test] Unit test asserting each error maps to its status/code and `ReviewIneligibleError`
  carries the specific reason — `apps/api/src/modules/reviews/domain/errors.test.ts`. [RATINGS]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `ReviewsService` (`apps/api/src/modules/reviews/application/reviews.service.ts`):
  `submitReview` (eligibility via `EligibilityPort`, optional completion gate, upsert, emit
  `CourseReviewed` on first create only), `deleteReview` (own, soft-delete), `listReviews` (paged,
  visible-only; moderator `includeHidden`), `getRating` (aggregate via `RatingReadPort` +
  `OrgReviewSettingsPort.minForAverage`, average suppressed below min), `reportReview`, `hideReview`/
  `restoreReview` (moderator via `PolicyService.canManageResource` + 409 on no-op state + audit),
  `respondToReview` (moderator, one per review → 409); `Clock` + `IdGenerator` injected, no HTTP/SQL. [RATINGS]
- [ ] T031 [test] Use-case unit tests with fake ports (clock injected, deterministic): eligibility refusal
  with reason, upsert keeps one review + no re-event on update, hide/restore conflict, response-already-
  exists, average suppression below min, moderation writes audit —
  `apps/api/src/modules/reviews/application/reviews.service.test.ts`. [RATINGS]
- [ ] T032 [app] `RatingSignalAdapter` + `RatingProjectionAdapter` use-case logic mapping the aggregate to
  the catalog projection and the search signal (neutral/absent — not zero — when unrated or below min) in
  `apps/api/src/modules/reviews/application/`. [RATINGS]
- [ ] T033 [test] Unit test: projection exposes `{average,count,distribution}`; signal is neutral/absent
  below the org minimum and for unrated courses (SC-006) —
  `apps/api/src/modules/reviews/application/rating-ports.test.ts`. [RATINGS]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `PrismaReviewRepository`
  (`apps/api/src/modules/reviews/infrastructure/prisma-review.repository.ts`): upsert in a tx +
  `appendToOutbox('CourseReviewed', {reviewId,courseId,learnerId,stars})` on first create only;
  hide/restore as `state` updates, author delete as `deletedAt`; response create (unique → 409 on
  conflict); report create; all queries tenant-scoped. [RATINGS]
- [ ] T041 [test] Integration against local Postgres
  (`apps/api/src/modules/reviews/reviews.integration.test.ts`): upsert keeps one row + emits
  `CourseReviewed` on first create only, hide flips state, soft-delete sets `deletedAt`, second response
  raises conflict, cross-tenant read returns nothing. [RATINGS]
- [ ] T042 [infra] `PostgresRatingReadAdapter`
  (`apps/api/src/modules/reviews/infrastructure/postgres-rating-read.adapter.ts`): tenant-scoped raw-SQL
  `GROUP BY stars` over counting reviews (`state='visible' AND deleted_at IS NULL`) →
  `{count, distribution}` for `computeAggregate`. [RATINGS]
- [ ] T043 [test] Integration: aggregate counts only visible/non-deleted reviews, hidden/deleted excluded,
  cross-tenant rows never counted — `apps/api/src/modules/reviews/reviews.integration.test.ts`. [RATINGS]
- [ ] T044 [infra] `EnrollmentEligibilityAdapter` (wraps `EnrollmentsService.isEnrolled` + optional
  `ProgressService.computeFor(...).percentage === 100`) and `OrgReviewSettingsAdapter` (reads
  `OrganizationPolicySetting` keys `reviews.require_completion`, `reviews.min_for_average` default 5) in
  `apps/api/src/modules/reviews/infrastructure/`. [RATINGS]
- [ ] T045 [test] Integration: enrollment-only eligibility passes/refuses; with `require_completion` on,
  an incomplete learner is refused; `min_for_average` is read from the setting (default 5) —
  `apps/api/src/modules/reviews/reviews.integration.test.ts`. [RATINGS]

## Phase 6 — Presentation
- [ ] T050 [api] `ReviewsController` (`apps/api/src/modules/reviews/presentation/reviews.controller.ts`)
  under `JwtAuthGuard`, `@CurrentUser` principal, OpenAPI tag `reviews`: `PUT /v1/courses/:courseId/review`
  (`Idempotency-Key`, 200 update / 201 create), `DELETE /v1/courses/:courseId/review` (204),
  `GET /v1/courses/:courseId/reviews` (paged, `includeHidden` for moderators),
  `GET /v1/courses/:courseId/rating`, `POST /v1/reviews/:reviewId/report` (`Idempotency-Key`),
  `POST /v1/reviews/:reviewId/hide` + `/restore`, `POST /v1/reviews/:reviewId/response`
  (`Idempotency-Key`); `SubmitReviewDto` (`@IsInt @Min(1) @Max(5)` stars, `@MaxLength` comment),
  `ReportReviewDto`, `RespondDto` under the global `ValidationPipe`. [RATINGS]
- [ ] T051 [test] Contract/e2e coverage via the shared OpenAPI emit + integration driving each route:
  upsert status 200/201, 403 ineligible, 422 validation, 409 conflicts, 404 not-found, 204 delete —
  `apps/api/src/modules/reviews/reviews.integration.test.ts`. [RATINGS]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] `ReviewsModule` (`apps/api/src/modules/reviews/reviews.module.ts`) imports `AuthModule`,
  `EnrollmentsModule`, `ProgressModule`; binds `REVIEW_REPOSITORY`→`PrismaReviewRepository`,
  `RATING_READ`→`PostgresRatingReadAdapter`, `ELIGIBILITY_PORT`→`EnrollmentEligibilityAdapter`,
  `ORG_REVIEW_SETTINGS`→`OrgReviewSettingsAdapter`; provides `ReviewsService` + `RatingProjectionAdapter`
  + `RatingSignalAdapter`; exports the projection/signal adapters so 014 (catalog) and 047 (search) bind
  `RatingProjectionPort` / `RatingSignalPort` to them; register in `apps/api/src/app.module.ts`. [RATINGS]

## Phase 8 — Frontend (apps/web)
- [ ] T070 [ui] `RatingSummary` component (stars + count; average shown only when present) on course
  card/detail over `@repo/api-client` `GET /v1/courses/:courseId/rating` via TanStack Query —
  `apps/web/src/features/reviews/RatingSummary.tsx`; keyboard-operable, screen-reader rating announcement,
  reduced-motion, light/dark, localized (Art. XV/XVI). [RATINGS]
- [ ] T071 [test] Component test: average hidden below min (count only), announced average when present —
  `apps/web/src/features/reviews/RatingSummary.test.tsx`. [RATINGS]
- [ ] T072 [ui] `ReviewList` (paged, most-recent-first, shows comment/author/time/edited flag/response) +
  `ReviewForm` (1–5 star input + optional comment, mutation invalidates rating + list query keys) +
  `ReportReviewButton` — `apps/web/src/features/reviews/`. [RATINGS]
- [ ] T073 [test] Component test: submit/edit invalidates rating+list keys, report button posts reason —
  `apps/web/src/features/reviews/ReviewList.test.tsx`. [RATINGS]
- [ ] T074 [ui] Instructor moderation panel (hide/restore/respond actions, `includeHidden` listing) over
  `@repo/api-client` — `apps/web/src/features/reviews/ModerationPanel.tsx`. [RATINGS]
- [ ] T075 [test] Component test: hide/restore/respond actions call the right mutations and update the
  list — `apps/web/src/features/reviews/ModerationPanel.test.tsx`. [RATINGS]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 ONE-REVIEW-PER-LEARNER: at most one review per `(tenant, course, learner)` — DB unique +
  upsert; a repeat submission updates rather than duplicates (FR-002, SC-001).
- [ ] INV-2 STARS-BOUNDED: `stars ∈ 1..5` enforced at the DTO boundary and re-asserted in the `Stars`
  value object.
- [ ] INV-3 ONE-RESPONSE-PER-REVIEW: DB unique on `reviewId`; a second response raises 409
  (`ResponseAlreadyExistsError`) (FR-011).
- [ ] INV-4 HIDDEN/DELETED-NEVER-COUNT: the counting predicate `state='visible' AND deletedAt IS NULL`
  governs every aggregate and learner listing; hidden/soft-deleted reviews are excluded (FR-007/FR-009,
  SC-005).
- [ ] INV-5 AVERAGE-SUPPRESSED-BELOW-MIN: `average=null` when `count < minForAverage` (default 5) and the
  search signal is neutral (absent), not zero, below it (FR-006/FR-017, SC-006).
- [ ] INV-6 REVIEWS-RETAINED-ON-ACCESS-END: unenrollment/refund never removes or un-counts a review; only
  authored DPDP erasure crypto-shreds the author attribution (FR-016).
- [ ] INV-7 TENANT-ISOLATION: every review/report/response/aggregate read/write filters by `tenantId`; a
  cross-organization read sees and counts nothing (FR-013, SC-003, Art. IV).
- [ ] INV-8 MODERATION-AUDITED: every hide/restore and review removal writes an append-only `AuditRecord`
  naming the actor and time (FR-014, SC-008, Art. II/IX).

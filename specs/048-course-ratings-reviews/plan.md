# Implementation Plan: Course Ratings & Reviews

**Feature ID:** `048-course-ratings-reviews`
**Inputs:** `speckit-prompts/048-course-ratings-reviews/plan.md` · spec: `specs/048-course-ratings-reviews/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

> **Scope reality:** new `modules/reviews` capability on `apps/api`, plus a learner/instructor surface in
> `apps/web`. This slice is the first to deliver the moderation pattern (report → hide/restore, retain
> originals, record who acted) that 022 explicitly deferred (its FR-011…FR-014). It produces the
> per-course aggregate that 014 (catalog) displays and 047 (search ranking) weighs — this feature owns the
> *signal*, never the ranking blend (047 owns that).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). Learner/instructor review UI is React 19
  (apps/web).
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`) via `@repo/database`,
  `@nestjs/swagger`, `class-validator` (DTO length caps + 1–5 bounds), `@repo/shared-kernel`
  (`Clock`, `IdGenerator`, `ForbiddenError`/`NotFoundError`, `AuditRecordPort`), `@repo/jobs`
  (`appendToOutbox` for the `CourseReviewed` event). Consumes **auth** (`Principal`, `PolicyService`,
  `JwtAuthGuard`, `@CurrentUser`, `atLeast`), **enrollments** (`EnrollmentsService.isEnrolled` for the
  default eligibility check + course `ownerId` for moderator authority), and **progress**
  (`ProgressService.computeFor` → `percentage == 100` when an org requires completion-to-review). Per-org
  toggles read from the existing `OrganizationPolicySetting` model. Frontend: `@repo/api-client` +
  TanStack Query v5 + `@repo/ui-web` over React Router v7.
- **Storage:** PostgreSQL — new Prisma models `CourseReview` (tenant + course + author scoped; star,
  comment, `state` = `visible | hidden`, `editedAt`), `ReviewReport` (tenant + review scoped; reporter,
  reason), `ReviewResponse` (tenant + review scoped; one per review; responder). The **rating aggregate
  is computed on read** via a tenant-scoped raw-SQL `GROUP BY` over counting (visible) reviews — there is
  no persisted `RatingAggregate` table; a denormalized read can be added later (Art. VIII). Soft-delete
  (`deletedAt`) on `CourseReview` (Art. IX). The 003 outbox table is reused for `CourseReviewed`.
- **Testing:** Vitest — unit (`stars` value-object bounds, `aggregate` average/round/min-threshold
  suppression), integration (`reviews.integration.test.ts`: one-review-per-learner upsert, eligibility
  refusal, hide/restore aggregate effect, instructor response, paged listing), invariant
  (`reviews.invariant.test.ts`: eligibility-enforced, one-per-`(tenant,course,learner)`, no
  cross-organization read/count, learner-cannot-respond-as-instructor, hidden-excluded-from-aggregate,
  moderation-action-audited). Contract coverage via the shared OpenAPI emit; client regenerated.
- **Target Platform:** `apps/api` (`modules/reviews`) + `apps/web` (course-detail reviews + instructor
  moderation). No worker mode in this slice (recompute-on-read; the event is consumed by 021/033 later).
- **Project Type:** SpecKit "Web application" — `apps/api` + `apps/web` + `packages/*` in the 4-app
  monorepo.
- **Performance Goals:** submit/edit review acknowledged p95 < 300ms; aggregate read p95 < 250ms (single
  indexed `GROUP BY`); a hidden review disappears and stops counting within 5s (SC-005, immediate since
  the aggregate is computed on read and hide is synchronous).
- **Constraints:** tenant isolation (IV) on every review/report/response/aggregate query; resource-scoped
  authz (V) — author edits/deletes only their own review, moderator = owning instructor or org-admin via
  `PolicyService.canManageResource` with the course as the `ResourceRef`; domain invariants (II) —
  at-most-one review per `(tenant, course, learner)` (DB unique + upsert), star ∈ 1..5, at-most-one
  response per review; content validated at the boundary (XVIII) via class-validator caps; typed errors
  403 (ineligible / not-a-moderator) / 409 (response-already-exists) / 422 (validation) / 404
  (review/course not found); `Idempotency-Key` on the submit POST; `/v1`; timestamps UTC; moderation
  actions audited append-only (II/IX); `CourseReviewed` via the single-owner outbox (XIV).
- **Scale/Scope:** tens of thousands of reviews per popular course; aggregate reads high-volume (every
  catalog card + detail view); review writes low-volume and bursty after cohort completion.

## Constitution Check

- [x] **Gate 1 (pre-research):** no violations. Rating/eligibility/aggregate rules live in the domain
  (`ReviewsService` + `stars`/`aggregate` value objects), not controllers; the use case is pure (no
  HTTP/SQL/Redis); every query carries `tenantId` from the `Principal` (Art. IV); authz is resource-scoped
  (own-review for edit/delete, course-ownership/org-admin for moderation, via `PolicyService`) (Art. V);
  `CourseReviewed` is emitted through the 003 outbox with a single owner (Art. XIV); Prisma for CRUD/tx +
  raw SQL for the aggregate `GROUP BY` (Art. IX); `Idempotency-Key` on the non-idempotent submit, typed
  errors, pagination, `/v1` (Art. X); OpenAPI-first (Art. XI). Moderation actions write append-only audit
  via `AuditRecordPort` (Art. II/IX). No net-new consent surface beyond the author attribution honored by
  the inherited crypto-shred erasure path (Art. VI).
- [x] **Gate 2 (post-design):** re-checked. The aggregate is recomputed-on-read (no persisted table, no
  recompute job) — recorded in Complexity Tracking as a scope reduction, not a violation; it keeps the
  aggregate always-consistent with the counting set (FR-004) and satisfies SC-002/SC-005 trivially. The
  rating signal exposed to 047 is a port (`RatingSignalPort`), keeping the ranking blend owned by 047
  (FR-006). The min-reviews-for-average suppression and require-completion toggle are read from the
  existing `OrganizationPolicySetting` store, adding no new config aggregate. Notification wiring to the
  instructor (FR-015) is deferred to 021/033; the `CourseReviewed` event is the contract.

## Design notes

- **data-model.md:** entities `CourseReview` (star 1–5, optional comment, `state`, `editedAt`,
  soft-delete), `ReviewReport` (reporter, reason), `ReviewResponse` (one per review, responder); value
  objects `Stars` (1..5) and `ReviewState`; read models `CourseRatingAggregate`
  (`{ average|null, count, distribution }`, average suppressed below the org minimum) and `ReviewPage`.
  Invariants: at-most-one review per `(tenant, course, learner)` (DB unique + upsert); star ∈ 1..5;
  at-most-one response per review (DB unique on `reviewId`); hidden/soft-deleted reviews never count;
  reviews retained when access ends (FR-016); average withheld below the org minimum (FR-017). Event:
  `CourseReviewed` via the 003 outbox. Migration adds three tables + the soft-delete trigger exemption is
  N/A (these are not append-only); audit stays in 025's `AuditLog`.
- **contracts/:** REST under `/v1` — submit/upsert (`PUT /v1/courses/:courseId/review`, idempotent on
  `(tenant,course,learner)` + `Idempotency-Key`), `DELETE /v1/courses/:courseId/review` (own),
  `GET /v1/courses/:courseId/reviews` (paged, visible-only for learners), `GET
  /v1/courses/:courseId/rating` (aggregate), `POST /v1/reviews/:reviewId/report`, `POST
  /v1/reviews/:reviewId/hide` + `/restore` (moderator), `POST /v1/reviews/:reviewId/response`
  (moderator, one per review). Typed errors 403/409/422/404. OpenAPI tag `reviews`; client regenerated.
  Internal `RatingSignalPort` (non-HTTP) supplies 047; `RatingProjectionPort` supplies 014.
- **application:** `ReviewsService` — `submitReview` (eligibility via `EnrollmentsService` +
  optional `ProgressService.computeFor`, upsert, emit `CourseReviewed` on first create), `deleteReview`
  (own), `listReviews` (paged, visible-only), `getRating` (aggregate, average suppressed below min),
  `reportReview`, `hideReview`/`restoreReview` (moderator + audit), `respondToReview` (moderator, one).
  No HTTP/SQL/cache in the service.
- **infrastructure:** `PrismaReviewRepository` (upsert in a tx + `appendToOutbox` `CourseReviewed` on
  first create; hide/restore/delete as `state`/`deletedAt` updates), `PostgresRatingReadAdapter`
  (raw-SQL tenant-scoped `GROUP BY star` over visible, non-deleted reviews → average/count/distribution),
  `EnrollmentEligibilityAdapter` (wraps `EnrollmentsService.isEnrolled` + `ProgressService.computeFor`),
  `OrgReviewSettingsAdapter` (reads `OrganizationPolicySetting` keys `reviews.require_completion`,
  `reviews.min_for_average`). `RatingSignalAdapter`/`RatingProjectionAdapter` implement the ports
  catalog/search consume.
- **presentation:** thin `ReviewsController` under `JwtAuthGuard`; `@CurrentUser` supplies the
  `Principal`; `SubmitReviewDto` (star `IsInt`/`Min(1)`/`Max(5)`, comment `MaxLength`), `ReportReviewDto`,
  `RespondDto` under the global `ValidationPipe` (whitelist + forbidNonWhitelisted); `Idempotency-Key`
  header on the submit `PUT`.
- **frontend:** apps/web — a `RatingSummary` (stars + count, average shown only when present) and a
  paged `ReviewList` on course detail/cards over `@repo/api-client` via TanStack Query (query-cache owns
  results; mutation invalidates the rating + list keys), a learner `ReviewForm` (1–5 + optional comment),
  a `ReportReviewButton`, and an instructor moderation panel (hide/restore/respond). Localized (Art. XV);
  keyboard-operable star input, screen-reader rating announcements, reduced-motion (Art. XVI); light/dark.
- **observability:** submit/hide spans; log fields review id + course + tenant + actor (no comment body
  in logs — PII); `CourseReviewed` carries `{ reviewId, courseId, learnerId, stars }` (no comment). SLO
  signals: aggregate-read latency, hidden→excluded lag.
- **quickstart.md:** enroll a learner, submit a review (re-submit to prove upsert), read the aggregate
  (suppressed below the org min, then visible), report + hide + restore and watch the count move, post an
  instructor response, and confirm cross-tenant reads return nothing.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Rating aggregate computed on read (raw-SQL `GROUP BY`), no persisted `RatingAggregate` table / recompute job | Keeps the aggregate always-consistent with the counting set on add/edit/hide/restore/delete (FR-004) with zero invalidation surface; one indexed group-by is within the p95 budget and satisfies SC-002/SC-005 immediately | A stored aggregate needs invalidation on every review state change and risks staleness; deferred behind `RatingProjectionPort` until catalog read volume demands a denormalized cache (Art. VIII) |
| Reuse the existing `OrganizationPolicySetting` store for `reviews.require_completion` + `reviews.min_for_average` | Both toggles are simple per-org key/values with an existing tenant-scoped, unique-keyed home; no new config aggregate | A bespoke settings table duplicates an existing capability for two keys |
| Notification to the instructor (FR-015) deferred to 021/033 | The `CourseReviewed` outbox event is the integration contract; no notification consumer is exercised in this slice | Wiring a subscriber here would couple this feature to notifications; the event is additive and single-owner |
| Rating ranking blend not implemented here | FR-006/Clarifications fix the blend as owned by 047; this feature exposes only `RatingSignalPort` (average + count, neutral when below the min) | Encoding a blend here would duplicate and conflict with 047's configurable weight |
| Upsert via `PUT` (not `POST`) for submit/edit | The operation is naturally idempotent on `(tenant,course,learner)` — at most one review — so `PUT` models "set my review" cleanly; `Idempotency-Key` still required per Art. X for the create side-effect/event | A `POST` that conditionally updates obscures the at-most-one invariant the route guarantees |

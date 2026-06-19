# Tasks: Web Experience (Learner + Instructor)

**Feature ID:** `030-web-experience` · plan: `specs/030-web-experience/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. This is a frontend-only slice in
> `apps/web` — no backend module, schema, domain, or use-case layers. Tasks reflect what was ACTUALLY
> built; deferred surfaces are listed explicitly.

## Phase 1 — Setup
- [x] T001 [setup] Confirm `apps/web` (005 foundation) provides the React 19 + Vite shell, React Router v7
  data router, TanStack Query client, design-system + theme providers, and i18n (en/hi); confirm
  `@repo/ui-web` shell primitives are available.

## Phase 2 — Transport & auth bridge (reused 005 plumbing)
- [x] T010 [infra] Auth-aware transport `lib/api.ts`: `createApiFetch` attaches the bearer token, performs
  401→refresh→retry once, and surfaces typed `ApiError(status, code, message)` (403/409/422). (UX-W)
- [x] T011 [test] `lib/api.test.ts` — transport unit test (token attach, 401→refresh→retry, error mapping).
- [x] T020 [infra] `AuthProvider`/`useAuth` (`lib/auth.tsx`): access token in memory, refresh credential in
  `localStorage`, `login(org,email,password)`/`logout`, `decodeClaims` JWT decode for role-aware UI (display
  only, never trusted for authz). (UX-W)
- [x] T021 [test] `lib/auth.test.ts` — `decodeClaims` unit test (valid payload, malformed token → `{}`).
- [x] T030 [infra] Route guard `components/guard.tsx` (`RequireAuth`): redirect unauthenticated visitors to
  `/login`, render the protected outlet otherwise.
- [ ] T031 [test] Guard unit test (redirect when unauthenticated; outlet when session present). *(gap — not
  shipped; covered indirectly by the auth flow; documented follow-up.)*

## Phase 3 — Data hooks (TanStack Query over /v1)
- [x] T040 [app] Typed query/mutation hooks `lib/api-hooks.ts`: `useCatalog(q)`, `useMyEnrollments`,
  `useEnroll` (invalidates `['enrollments']`), `useCourseProgress(courseId)`, `useCompleteLesson(courseId)`
  (invalidates `['progress', courseId]`); all unwrap the `{ data }` envelope. (capabilities 014/015/016)
- [ ] T041 [test] Hook unit tests with a mocked transport (cache keys + invalidation on enroll/complete).
  *(gap — not shipped; behavior asserted via the deferred e2e suite; documented follow-up.)*

## Phase 4 — Navigation shell & screens
- [x] T050 [frontend] Role-aware nav `components/nav.tsx`: learners get Dashboard + Catalog; staff
  (instructor/org_admin/org_owner/super_admin) also get Teach; `aria-label="Primary"`, active state via
  `NavLink`, composed from `@repo/ui-web` `SidebarNavItem`. (UX-W)
- [x] T051 [frontend] Login screen `features/login.tsx`: org + email + password sign-in with error surfacing.
- [x] T052 [frontend] Learner Home `features/dashboard.tsx`: continue-learning hero (resume in 1 action),
  my-courses grid (per-course progress), upcoming-deadlines area, stat tiles, loading/empty/error states.
  (capabilities 014/015/016)
- [x] T053 [frontend] Catalog `features/catalog.tsx`: search field + course tiles + enroll, empty state.
  (capability 014/015)
- [x] T054 [frontend] Course view `features/course.tsx`: course chrome, progress (done/total), mark-complete.
  (capability 012/016)
- [x] T055 [frontend] Router wiring `router.tsx` + `app.tsx`: guarded routes under `RequireAuth`, shell layout.
- [ ] T056 [test] Component tests for shell/home/catalog/course (role-gated nav visibility; loading/empty/
  error rendering). *(gap — component tests not shipped; documented follow-up.)*

## Phase 5 — Cross-cutting polish (design system, i18n, a11y)
- [x] T060 [frontend] Light/dark theme honored via `@repo/design-tokens` provider with remembered choice;
  `prefers-reduced-motion` respected through the design-system motion layer.
- [x] T061 [frontend] Localized strings (en/hi), timezone-correct dates, INR-aware numbers via `@repo/i18n`.
- [x] T062 [frontend] WCAG 2.1 AA on shipped surfaces: visible focus, labeled controls, `role="alert"` on
  errors, sufficient contrast from tokens.
- [ ] T063 [test] Playwright + axe e2e across learner and instructor journeys (keyboard-only, focus,
  contrast, screen-reader labels; assert no duplicate enrollment surfaced, no out-of-tenant/out-of-role
  data). *(gap — e2e suite not shipped; documented follow-up.)*

## Phase 6 — Deferred surfaces (specified, NOT in 030 as-built scope)
- [ ] T070 [frontend] Assessment-taking (timer + question navigator + idempotent submit) over 017/018.
- [ ] T071 [frontend] Grades + downloadable certificates over 019/020.
- [ ] T072 [frontend] Timezone-correct calendar over 023.
- [ ] T073 [frontend] Notifications center (unread count + mark-read) over 021.
- [ ] T074 [frontend] Messages/announcements over 022.
- [ ] T075 [frontend] Global search / command palette over 014, and streak surfacing over 024.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- This feature owns **no** Article-II safety invariant of its own (it is presentation-only — all rules and
  invariants live in the backend modules it consumes).
- **INV-consumed-1:** The UI MUST never surface a destination or data item the person is not permitted to
  see (backend is the enforcement authority; role-aware nav + route guard are advisory only). Asserted by
  the deferred e2e suite.
- **INV-consumed-2:** A repeated enroll or mark-complete action MUST NOT create a duplicate (backend
  idempotency from 015/016); the UI surfaces the result without producing duplicates. Asserted by the
  deferred e2e suite.

## Run-3 frontend implementation (2026-06-19) — Certificates
- [x] T-R3-CERT-1 [web] `useMyCertificates` hook over `GET /v1/me/certificates` (apps/web/src/lib/api-hooks.ts).
- [x] T-R3-CERT-2 [web] Certificates gallery screen (apps/web/src/features/certificates.tsx) — gradient
  credential cards (course title via catalog, issued date, status badge, verify link), empty state.
- [x] T-R3-CERT-3 [web] Route `/certificates` + sidebar nav item (router.tsx, components/nav.tsx).

## Run-3 frontend implementation (2026-06-19) — Assessment
- [x] T-R3-ASMT-1 [web] hooks: useCourseAssessments, useAssessmentTake, useSubmitAssessment
  (GET /v1/courses/:id/assessments, GET /v1/assessments/:id/take, POST .../submissions).
- [x] T-R3-ASMT-2 [web] Assessment quiz screen (apps/web/src/features/assessment.tsx) — question card
  (prompt, A–D single-select or short-text), progress, question navigator, submit + submitted state.
- [x] T-R3-ASMT-3 [web] Route /assessments/:assessmentId; course page lists course assessments with Start.

## Run-3 frontend implementation (2026-06-19) — Teacher grading
- [x] T-R3-GRD-1 [web] hooks: useAssessmentSubmissions, useGradeSubmission (auto + manual)
  (GET /v1/assessments/:id/submissions, POST /v1/grading/submissions/:id/{auto,grade}).
- [x] T-R3-GRD-2 [web] Teacher grading console (apps/web/src/features/teach.tsx) — course→assessment
  selectors → submissions queue with Auto-grade + manual score/Grade. Replaces the Teach stub.
- NOTE: submission view omits learnerId, so the queue is anonymous (id+attempt). Backend follow-up:
  include learnerId/name in the grading list view.

## Run-3 frontend implementation (2026-06-19) — Course player real curriculum
- [x] T-R3-CURR-1 [web] useCourseCurriculum hook (GET /v1/courses/:id/learn).
- [x] T-R3-CURR-2 [web] Course player outline now renders the REAL curriculum (sections + lessons with
  title/duration/availability: available→play+Mark-done, not_released→clock/Soon, locked→lock/Locked),
  replacing the synthetic Lesson-N list. Mark-done wired to useCompleteLesson.

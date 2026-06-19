# Contracts: Enrollments & Access (REST, OpenAPI 3.1)

**Feature ID:** `015-enrollments-access`
**Base:** all routes under `/v1`. OpenAPI tag: `enrollments`. Controller:
`apps/api/src/modules/enrollments/presentation/enrollments.controller.ts`.

> Every route requires authentication (`JwtAuthGuard`); the acting `Principal` carries `accountId`,
> `tenantId`, and `role`. Tenant context is the actor's `tenantId` (Art. IV) — there is no cross-tenant
> path. Self-actions (no `learnerId`, or `learnerId === actor`) are always allowed; acting on another
> learner requires `PolicyService.canManageMembers` (admin or owning instructor). Enroll/withdraw write an
> append-only, hash-chained `AuditRecord`.

## Routes
| Method | Path | Purpose | Auth | Audit action | Typed errors |
|---|---|---|---|---|---|
| `POST` | `/v1/courses/{courseId}/enroll` | Enroll self, or (admin/owning-instructor) a `learnerId` in the body, in a published course. Idempotent: returns the existing active enrollment if already enrolled. Rate-limited (30/60s). HTTP 200. | required | `enrollment.enrolled` | 403 `FORBIDDEN` (enroll-other without authority); 403 `FORBIDDEN` (entitlement-denied); 404 `NOT_FOUND` (course not published / not in tenant) |
| `POST` | `/v1/courses/{courseId}/withdraw` | Withdraw self, or (admin/owning-instructor) a `learnerId`. Inactivates the enrollment; access is lost immediately. No-op safe if already withdrawn. HTTP 204. | required | `enrollment.withdrawn` | 403 `FORBIDDEN` (withdraw-other without authority); 404 `NOT_FOUND` (enrollment not found) |
| `GET` | `/v1/me/enrollments` | List the actor's own active enrollments (`{ id, courseId, learnerId, status, enrolledAt }`). | required | — | — |

## Request body (`EnrollDto`)
- `learnerId?: string` — optional; omit to self-enroll/self-withdraw. When present and not the actor, the
  caller must be authorized to manage members in the tenant.

## Internal access decision (not a route)
- `EnrollmentsService.isEnrolled(tenantId, learnerId, courseId): Promise<boolean>` — the reusable access
  check exported by `EnrollmentsModule` and consumed in-process by content/progress features (012/016) to
  gate course material. Exposed as a port, not a public endpoint (FR-008).

## Error semantics
- **403** — `EnrollForbiddenError` (acting on another learner without `canManageMembers`) and
  `EntitlementDeniedError` (the 008 entitlement port, filled by 029, denied access). Both map to the
  shared forbidden error envelope.
- **404** — `CourseNotEnrollableError` (course missing / not published / not in the actor's tenant) and
  `EnrollmentNotFoundError` (no enrollment to withdraw). Both map to the shared not-found envelope.
- (No 409/422 in the as-built surface: duplicate enroll is handled idempotently rather than rejected, and
  the only request field is the optional `learnerId`.)

All errors use the shared machine-readable error envelope with a correlation id (Art. X).
`@repo/api-client` is regenerated from this OpenAPI doc (Art. XI).

## Deferred surface (source plan; not built — see spec Assumptions / plan Complexity Tracking)
- `POST /v1/enrollments` (standalone self-enroll), batch `POST /v1/courses/{id}/enrollments`,
  course-roster `GET /v1/courses/{id}/enrollments`, `DELETE /v1/enrollments/{id}`, and an explicit
  `/v1/enrollments/{id}/access` route — the as-built shape uses verb-on-course routes + the in-process
  access port instead.

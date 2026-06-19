# Data Model: Analytics & Reporting

**Feature ID:** `027-analytics-reporting`

> No new persisted entities. Analytics reads existing tables and returns derived read-models. The
> rollup/export/cohort entities from the input plan were **deferred** (see plan Complexity Tracking).

## Read-models (returned shapes — not persisted)

### EnrollmentTrendPoint
- `day: string` — `YYYY-MM-DD` (UTC, `date_trunc('day', enrolled_at)`).
- `enrollments: number` — new enrollments on that day within scope.
- Source: `enrollment` JOIN `course`, filtered by tenant + trailing window; instructor adds owner filter.

### CourseCompletion
- `courseId: string`, `title: string`.
- `enrolled: number` — distinct learners enrolled in the course.
- `completed: number` — distinct learners who completed (any lesson-completion mapped to the course).
- `completionRate: number` — `round(completed / enrolled * 100)`, `0` when `enrolled === 0`.
- Source: `course` LEFT JOIN `enrollment` LEFT JOIN (`lesson_completion` JOIN `lesson`), tenant-scoped,
  `course.deleted_at IS NULL`; instructor adds `course.owner_id` filter.

### RoleDistribution
- `Record<string, number>` — role → count of non-deleted accounts in the org. Admin-only.
- Source: `accounts` grouped by `role`, `tenant_id = $1 AND deleted_at IS NULL`.

### PlatformHealth
- `Record<string, number>` — `outbox_pending`, `outbox_failed`, `outbox_dead`, `messages_processed`.
- **Global** (not tenant-scoped) — platform administrator (`super_admin`) only.
- Source: `outbox_event` (by status) and `processed_message` counts (the Art-XIII async signals).

## Value objects / transforms
- **CSV document** — `toCsv(columns, rows)` in `domain/csv.ts`: pure RFC-4180 serializer; a field is
  quoted when it contains `,`, `"`, `\n`, or `\r`, and embedded quotes are doubled. Shared by the
  service and the controller so one tested implementation serves both.
- **DateRange (trailing window)** — `days` clamped to `[1, 365]`, default `30`; applied as
  `enrolled_at >= now() - ($n || ' days')::interval`.

## Invariants
- **INV-1 (tenant isolation):** every org-scoped query filters `tenant_id = $1`; nothing crosses orgs.
- **INV-2 (owner scoping):** an instructor's reads add `AND c.owner_id = $n` bound to their account id;
  admins+ see the whole org.
- **INV-3 (role gating):** analytics require ≥ instructor; role distribution requires org-admin policy;
  platform-health requires `super_admin`.
- **INV-4 (injection safety):** tenant, window, and owner are always bound parameters — never string
  interpolation — even though `$queryRawUnsafe` is used for query composition.
- **INV-5 (read-only/off-path):** all queries run on the read-replica client; no writes; the
  transactional path is never touched.

## Reads vs the source tables
| Source table | Used for | Tenant key |
|---|---|---|
| `enrollment` | trend, completion enrolled count | `tenant_id` |
| `course` | completion rows, owner scoping | `tenant_id`, `owner_id`, `deleted_at` |
| `lesson` + `lesson_completion` | completion completed count | `tenant_id` (via course) |
| `accounts` | role distribution | `tenant_id`, `deleted_at` |
| `outbox_event`, `processed_message` | platform-health signals | global (no tenant key) |

## Indexes
- Relies on the existing tenant-scoped indexes on `enrollment(tenant_id, …)`, `course(tenant_id,
  owner_id)`, `lesson_completion`, and `accounts(tenant_id, role)` from features 002/006/015. No new
  index introduced this slice; revisit if rollups (D1) are added.

## Domain events
- None emitted. Reporting is read-only. (FR-014 audit-on-generation and any export-ready event are
  deferred — see plan Complexity Tracking.)

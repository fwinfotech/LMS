# Data Model: Tenancy & Organizations

**Feature ID:** `006-tenancy-organizations`

## Aggregates & entities

### Tenant (aggregate root) — the organization, the isolation boundary (Art. IV)
- `id: string` (UUID v7) — stable identifier; doubles as the tenant id every other table scopes by.
- `handle: string` — globally-unique human-readable handle (persisted as `slug`).
- `name: string` — display name.
- `status: 'active' | 'suspended' | 'archived'` — lifecycle; `archived` is terminal.
- `contactEmail?: string`
- `defaultLocale: string` — default `en`.
- `defaultTimezone: string` — default `Asia/Kolkata`.
- `branding: Branding` — inline value bundle (see below).
- Behavior: `create`, `updateProfile`, `updateBranding`, `changeStatus`, `snapshot`, `rehydrate`.

### Department (entity within one tenant)
- `id: string` (UUID v7)
- `tenantId: string` — owning organization.
- `name: string`
- `parentId: string | null` — optional parent sub-unit (nested hierarchy).
- Modeled as a snapshot type (`DepartmentSnapshot`) + `makeDepartment` factory.

### OrganizationPolicySetting (entity within one tenant)
- `id`, `tenantId`, `key: string`, `value: string` — one row per `(tenantId, key)`; values bounded by
  the platform `POLICY_CATALOG`. Unset keys fall back to catalog defaults at read time.

## Value objects
- **Handle** — normalize (trim + lowercase) then validate against `/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/`
  (3–40 chars: lowercase letters, digits, hyphens; no leading/trailing hyphen). Invalid → 422.
- **Branding** — `{ logoUrl?, primary?, accent? }`; `updateBranding` merges (partial update).

## Policy catalog (platform-defined allowed values — clarify answer for FR-007)
| key | allowed | default |
|---|---|---|
| `selfSignupAllowed` | `true`, `false` | `false` |
| `defaultMemberRole` | `learner`, `instructor` | `learner` |
| `brandingOverrideAllowed` | `true`, `false` | `true` |

`validatePolicy(key, value)` throws `PolicyOutOfBoundsError` (422) on unknown key or out-of-range value;
the prior value is retained.

## Invariants
- Every tenant-scoped row carries `tenant_id`; all reads/writes filter by it (no cross-tenant path).
- Handle is unique platform-wide (`slug @unique`); claiming a taken handle → `HandleTakenError` (409).
- A department cannot be removed while it has live child sub-units → `DepartmentNotEmptyError` (409).
- Status transitions are bounded: `active ↔ suspended`, both → `archived`; `archived` is terminal
  (invalid transition → `InvalidStateTransitionError`, 409).
- Soft-delete only (`deletedAt`); reads exclude soft-deleted rows.

## Domain events (via the outbox — single owner)
- `OrganizationCreated` — payload `{ tenantId, handle }`.
- `OrganizationStatusChanged` — payload `{ tenantId, handle, status }`.
- (inferred) `Department` create/remove are not emitted as domain events in the current build; they are
  captured via the `@Audit(...)` administrative trail instead.

## Prisma models (`packages/database/prisma/schema.prisma`)
- `model Tenant` — `@@map("tenants")`; `slug @unique`; inline `branding_logo_url` / `branding_primary` /
  `branding_accent`; `@@index([deletedAt])`.
- `model Department` — `@@map("departments")`; self-relation `DepartmentTree` (`parent` / `children`);
  `@@index([tenantId, parentId])`.
- `model OrganizationPolicySetting` — `@@map("organization_policy_setting")`; `@@unique([tenantId, key])`.

## Indexes
- `tenants.slug` unique (globally-unique handle).
- `tenants(deleted_at)`.
- `departments(tenant_id, parent_id)` — tenant-scoped tree reads + child-count.
- `organization_policy_setting(tenant_id, key)` unique — upsert target.

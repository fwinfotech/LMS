# Contracts: Tenancy & Organizations (REST, OpenAPI 3.1)

**Feature ID:** `006-tenancy-organizations`
**Base:** all routes under `/v1`. OpenAPI tag: `organizations`. Controller:
`apps/api/src/modules/tenants/presentation/organizations.controller.ts`.

> Tenant context is resolved explicitly from the `X-Org-Id` header (Art. IV). Actor-authorization
> (who may act within / administer a given org) is layered on by feature 008. Mutating routes write an
> append-only, hash-chained `AuditRecord` via `@Audit(...)`.

## Platform-admin
| Method | Path | Purpose | Audit action | Typed errors |
|---|---|---|---|---|
| `POST` | `/v1/organizations` | Create an organization | `organization.created` | 409 `HANDLE_TAKEN`; 422 invalid handle/validation |
| `GET` | `/v1/organizations` | List organizations (paginated `?page&limit`) | — | — |
| `POST` | `/v1/organizations/{id}/suspend` | Suspend an organization | `organization.suspended` | 404 `ORGANIZATION_NOT_FOUND`; 409 invalid status transition |
| `POST` | `/v1/organizations/{id}/archive` | Archive an organization (terminal) | `organization.archived` | 404 `ORGANIZATION_NOT_FOUND`; 409 invalid status transition |

## Organization-scoped (profile, branding, structure, policies)
| Method | Path | Purpose | Audit action | Typed errors |
|---|---|---|---|---|
| `GET` | `/v1/organizations/{id}` | Get profile + branding | — | 404 `ORGANIZATION_NOT_FOUND`; 403 cross-tenant |
| `PATCH` | `/v1/organizations/{id}` | Update profile (name, contact, locale, timezone) | `organization.profile_updated` | 404; 403; 422 validation |
| `PATCH` | `/v1/organizations/{id}/branding` | Update branding (logoUrl, primary, accent) | `organization.branding_updated` | 404; 403; 422 validation |
| `GET` | `/v1/organizations/{id}/departments` | List departments | — | 403 cross-tenant |
| `POST` | `/v1/organizations/{id}/departments` | Create a department (name, optional parentId) | `department.created` | 404 (org/parent); 403 |
| `DELETE` | `/v1/organizations/{id}/departments/{deptId}` | Remove a department | `department.removed` | 404; 403; 409 `DEPARTMENT_NOT_EMPTY` |
| `GET` | `/v1/organizations/{id}/policies` | Get effective policies (defaults merged) | — | 403 |
| `PUT` | `/v1/organizations/{id}/policies/{key}` | Set a policy value (catalog-bounded) | `organization.policy_set` | 422 `POLICY_OUT_OF_BOUNDS`; 404; 403 |

## Error semantics
- **403** — request targets an organization the actor is not authorized for / cross-tenant access (Art.
  IV/V; enforcement layered by 008).
- **404** — `ORGANIZATION_NOT_FOUND` (org or referenced parent department missing under the tenant).
- **409** — `HANDLE_TAKEN` (handle already in use; prior handle preserved), `DEPARTMENT_NOT_EMPTY`
  (child sub-units exist), invalid status transition (`archived` is terminal).
- **422** — `POLICY_OUT_OF_BOUNDS` (unknown key or value outside catalog; prior value retained),
  handle-format / DTO validation failures.

All errors use the shared machine-readable error envelope with a correlation id (Art. X). Responses are
paginated where listed. `@repo/api-client` is regenerated from this OpenAPI doc (Art. XI).

# Contract — Template Catalog, Clone & Edit (admin)

**Surface**: `/orgs/:orgId/templates` · `@OrgScoped` + `TenantPrismaService` +
`@RequirePermission` · feature 011 (new). Read = `template:read`
(Owner/Admin/Auditor, non-mutating). Manage = `template:manage` (Owner/Admin).
Tenant scoping at the data-access layer; a foreign `:orgId`/`:id` → **404** (the
001 convention; cross-org indistinguishable from nonexistent — FR-025/SC-013).

All request bodies are validated by the global `ValidationPipe`
(whitelist+forbidNonWhitelisted) for the envelope **and** by the shared
`MeetingTemplateConfigSchema` (Zod) for `config` — a malformed config →
**422 `TEMPLATE_CONFIG_INVALID`** with a localized, field-specific reason
(FR-002/SC-009).

---

## `GET /orgs/:orgId/templates`

List the org's templates (the catalog).

**Query**: `?status=ACTIVE|ARCHIVED` (optional), `?vertical=THERAPY|…` (optional),
`?selectable=true` (optional — ACTIVE only, the picker view; also allowed with
`meeting:create` for creators, see `templates-select.md`).

**Auth**: `template:read` (or `meeting:create` when `selectable=true`).

**200**:
```jsonc
{
  "templates": [
    {
      "id": "uuid",
      "vertical": "THERAPY",
      "name": "Tele-therapy session",
      "description": "Waiting room, intake + consent, private files…",
      "status": "ACTIVE",
      "requiredSteps": ["INTAKE", "CONSENT"],   // projected from config for the list
      "clonedFromId": null,
      "createdByAccountId": "uuid",
      "createdAt": "2026-06-12T…Z",
      "updatedAt": "2026-06-12T…Z"
    }
  ]
}
```

The list **projects** a summary (not the full `config`) for the catalog; the full
`config` is returned by the single-get below (and by the editor).

---

## `GET /orgs/:orgId/templates/:id`

Get one template **including the full validated `config`** (for the clone-and-edit
editor).

**Auth**: `template:read`.

**200**:
```jsonc
{
  "id": "uuid",
  "vertical": "THERAPY",
  "name": "Tele-therapy session",
  "description": "…",
  "status": "ACTIVE",
  "config": { /* MeetingTemplateConfig — see data-model.md §4 */ },
  "clonedFromId": null,
  "createdByAccountId": "uuid",
  "createdAt": "…", "updatedAt": "…"
}
```

**404 `TEMPLATE_NOT_FOUND`** — unknown id or a template of another org.

---

## `POST /orgs/:orgId/templates`

Create a template (used by the seed path and an Admin authoring within a shipped
vertical schema). **Auth**: `template:manage` (Owner/Admin) — a non-Admin → **403
`PERMISSION_DENIED`** + `access.denied` audit (FR-023/US5-AS5).

**Request**:
```jsonc
{
  "vertical": "THERAPY",
  "name": "Tele-therapy session",
  "description": "…",
  "config": { /* MeetingTemplateConfig — validated by Zod */ }
}
```

**201**: the created template (single-get shape). Emits `template.created`
(`{ vertical, name }`).

**Errors**: **422 `TEMPLATE_CONFIG_INVALID`** (malformed config — unknown admission
policy / layout / required-step type, out-of-range reminder offset, contradictory
posture, a raw literal where an i18n key is required); **409 `VALIDATION_FAILED`**
or a uniqueness error if `(org, vertical, name)` already exists; **403** non-Admin.

---

## `POST /orgs/:orgId/templates/:id/clone`

Clone an existing org template (FR-023/US5). **Auth**: `template:manage`.

**Request** (optional overrides applied to the copy):
```jsonc
{ "name": "Tele-therapy — evening", "description": "…" }   // both optional
```

**201**: the new template (a copy of `:id`'s `config`, `clonedFromId = :id`, a new
opaque id, `status = ACTIVE`). Emits `template.cloned`
(`{ clonedFromId, vertical, name }`).

**Errors**: **404 `TEMPLATE_NOT_FOUND`** (source not in this org); **422
`TEMPLATE_CONFIG_INVALID`** if an override would invalidate the config; **403**
non-Admin.

> The clone is an **independent row** — later edits to the source do **not** change
> the clone (and vice versa); meetings already created from either are unaffected
> (C8).

---

## `PATCH /orgs/:orgId/templates/:id`

Edit a template within the validated schema (FR-023/FR-024/US5). **Auth**:
`template:manage`.

**Request** (partial; `config` is validated **in full** if present):
```jsonc
{
  "name": "…",                 // optional
  "description": "…",          // optional
  "config": { /* full MeetingTemplateConfig — re-validated */ }   // optional
}
```

**200**: the updated template. Emits `template.updated` (`{ changedFields[] }` —
field names only, never config bodies).

**Errors**: **422 `TEMPLATE_CONFIG_INVALID`** (a malformed edit is **rejected** —
an invalid template can never be selected, FR-002/SC-009/US5-AS2); **404**
not-in-org; **403** non-Admin.

> **Non-retroactive (C8/FR-024/SC-002)**: an edit changes only **new** meetings
> created from this template thereafter. Meetings already created keep their
> snapshotted config + required steps — asserted by the snapshot-immutability test.

---

## `POST /orgs/:orgId/templates/:id/archive`

Archive a template (status → ARCHIVED; unselectable for new meetings; snapshots +
clone lineage survive). **Auth**: `template:manage`.

**200**: the archived template. Emits `template.archived`.

**Errors**: **404** not-in-org; **403** non-Admin. Archiving an already-ARCHIVED
template is an **idempotent** no-op (Article XII).

---

## Authorization & isolation summary

- **Manage (create/clone/edit/archive)** = `template:manage` → Owner/Admin only.
  Non-Admin = **403 `PERMISSION_DENIED`** + `access.denied` (US5-AS5).
- **Read** = `template:read` → Owner/Admin/Auditor (Auditor **read-only**;
  `template:read` is **not** in `MUTATING_PERMISSIONS`, preserving the FR-014
  Auditor invariant).
- Every surface is **org-scoped** at the data-access layer; no org can list, get,
  clone, edit, archive, or audit another org's templates (FR-025/SC-013).

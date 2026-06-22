# Contract — Template Selection & One-Action Application

How a meeting-creator **picks** a template and how that selection **applies +
snapshots** the template's full config onto a new meeting in **one action**
(US1/FR-005/FR-006). The apply path rides the **existing, unchanged 002**
`POST …/meetings` surface — this feature changes **no 002 interface or model**; it
supplies the **real resolver** the existing surface already calls.

---

## 1. The picker list

### `GET /orgs/:orgId/templates?selectable=true`

Returns the **ACTIVE** templates of the org that a creator may select.

**Auth**: `@OrgScoped` + `meeting:create` (whoever may create a meeting may select
an available org template — C7/FR-023). (`template:read` holders also see it.)

**200**: the catalog summary list (see `templates-admin.md` — `id`, `vertical`,
`name`, `description`, `requiredSteps[]`, `status: ACTIVE`). ARCHIVED templates are
**excluded** (unselectable — C8).

The picker uses `vertical` + the i18n keys to render niche-aware labels (Article
II/FR-020). Accessibility: each selectable template + its required-step badges are
**not conveyed by color alone** and are keyboard-navigable (WCAG 2.2 AA / FR-026).

---

## 2. One-action application (existing 002 surface — unchanged)

### `POST /orgs/:orgId/meetings` (with `templateId`)

This is **feature 002's** endpoint. Its DTO **already** carries `templateId?:
string` (verified in `apps/api/src/meetings/dto/meetings.dto.ts`). On creation,
002 **already** calls `MEETING_TEMPLATE_PORT.resolve(orgId, templateId)` and
snapshots the result onto the meeting (`appliedTemplateConfig`, `requiredSteps`) —
verified in `meetings.service.ts`. **This feature supplies the real `resolve()`**
so the snapshot becomes the template's concrete config instead of plain defaults.

**Request** (002 DTO — relevant fields):
```jsonc
{
  "type": "SCHEDULED",
  "title": "Therapy session — A.B.",
  "timezone": "Asia/Kolkata",
  "durationMinutes": 50,
  "startsAt": "2026-06-20T09:00:00Z",
  "templateId": "uuid"           // ← the selected template (null/absent ⇒ plain defaults)
}
```

**Effect of the real resolver (this feature)** — in the **one** create action:

1. `MeetingTemplateResolver.resolve(orgId, templateId)` loads the **ACTIVE**
   template of **this org**, validates its `config` (defensive — already validated
   on write), and returns the **full** resolved config (a structural **superset**
   of the frozen `ResolvedTemplateConfig` — research R2).
2. 002 (unchanged) writes:
   - `admissionPolicy`, `recordingDefault`, `layoutMode` ← the resolved base
     fields (handed to 003/004/008 as today);
   - `reminderOffsetsMinutes` ← resolved offsets → 002 schedules; 016 delivers;
   - `templateId` ← the selection;
   - `appliedTemplateConfig` ← the **whole** resolved object (the snapshot the
     share/chat/recording adapters read — R2);
   - `requiredSteps` ← the resolved declared step list (immutable — C8).
3. **This feature** (in the same transaction, via a 002→011 hook or a post-create
   step inside the resolver's owning module) writes one `MeetingRequiredStep` row
   per declared step (status PENDING) and emits **`template.selected`**
   (`{ templateId, vertical, requiredSteps[] }`).

**201**: the created meeting (002's existing DTO — unchanged). The applied config +
required-step states are now in place.

**Resolution rules (FR-007)**:

| `templateId` | Resolver behavior |
|---|---|
| `null` / absent | **Plain org defaults** (`PLAIN_ORG_DEFAULTS`) — an unassociated meeting; no required steps; no `template.selected` event. (Preserves the no-template path exactly — SC-005.) |
| nonexistent | **404 `TEMPLATE_NOT_FOUND`** (treated as not selectable). |
| belongs to **another org** | **404 `TEMPLATE_NOT_FOUND`** — never applied (tenant isolation — FR-007/SC-013). |
| **ARCHIVED** | **404 `TEMPLATE_NOT_FOUND`** — unselectable (C8). |
| valid ACTIVE, this org | the template's **concrete config** is resolved, snapshotted, and required-step rows created (US1). |

---

## 3. Snapshot immutability (C8/FR-006/SC-002)

The resolved config + required steps are **copied** onto the meeting at creation
(`appliedTemplateConfig` / `requiredSteps` + the `MeetingRequiredStep` rows). A
later **edit / archive / delete** of the template **does not** rewrite any meeting
already created from it. The three meeting-keyed adapters (share/chat/recording)
read the **snapshot**, not the live template — so a later edit cannot retroactively
change their resolved values either. Asserted by the snapshot-immutability test
(create → edit template → assert the earlier meeting's applied config + required
steps + the three adapters' resolved values are unchanged).

---

## 4. What this feature does NOT change on 002

- No new field on `Meeting` (the three template fields already exist).
- No change to the `POST …/meetings` request/response DTO (only the **resolver
  binding** is repointed — Article XI).
- No change to 002's `meeting.created` audit event (this feature adds a **separate**
  `template.selected` event — data-model.md §5).

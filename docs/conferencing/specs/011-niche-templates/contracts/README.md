# Contracts — Niche Workflow Templates (011)

**Feature**: 011-niche-templates · OpenAPI-first (Article XI): every endpoint is a
NestJS controller with `@nestjs/swagger`, emitted to `apps/api/openapi.json`, and
the typed client is regenerated into `packages/api-client` (`pnpm --filter
@repo/api-client generate`) and committed. Frontends consume `@repo/api-client`
**only** (Article XIX). Clients branch on the error `code`, never the message
(`errors.md`).

This feature's external surface is **two parts**:

1. **A new REST control surface** (admin catalog + clone/edit, the required-step
   gate/satisfy actions, the template picker list) — documented in:
   - [`templates-admin.md`](./templates-admin.md) — catalog list, get, create,
     clone, edit, archive (`/orgs/:orgId/templates`), `@OrgScoped` +
     `template:read`/`template:manage`.
   - [`templates-select.md`](./templates-select.md) — the picker list a
     meeting-creator sees, and how `templateId` flows into the **existing**
     `POST …/meetings` (002, unchanged) to apply + snapshot the config.
   - [`required-steps.md`](./required-steps.md) — the required-step **gate** (how
     each dependent lifecycle point blocks) and the **satisfy**/bypass actions
     (`/session/:meetingId/required-steps`).
   - [`errors.md`](./errors.md) — typed error codes incl. **403 / 404 / 409 / 422**
     semantics.

2. **Four internal port-adapter contracts** (the drop-in replacements — the
   "interface unchanged" obligation, C5/US4). These are **NestJS DI bindings**, not
   HTTP — but they are contracts this feature MUST honor exactly, so they are
   specified here for the implementer and the drop-in tests:
   - [`port-adapters.md`](./port-adapters.md) — the real `MeetingTemplatePort` (002),
     `TemplateSharePolicyPort` (005), `TemplateChatPolicyPort` (006), and
     `RecordingTemplatePolicyPort` (008) adapters — each consumes the **unchanged**
     interface and reads the meeting's `appliedTemplateConfig` snapshot.

## Surface map

| Surface | Path | Auth | Owner |
|---|---|---|---|
| Catalog list / get | `GET /orgs/:orgId/templates`, `GET /orgs/:orgId/templates/:id` | `@OrgScoped` + `template:read` (Owner/Admin/Auditor) | 011 (new) |
| Create | `POST /orgs/:orgId/templates` | `@OrgScoped` + `template:manage` (Owner/Admin) | 011 (new) |
| Clone | `POST /orgs/:orgId/templates/:id/clone` | `@OrgScoped` + `template:manage` | 011 (new) |
| Edit | `PATCH /orgs/:orgId/templates/:id` | `@OrgScoped` + `template:manage` | 011 (new) |
| Archive | `POST /orgs/:orgId/templates/:id/archive` | `@OrgScoped` + `template:manage` | 011 (new) |
| Picker list (for creators) | `GET /orgs/:orgId/templates?selectable=true` | `@OrgScoped` + `meeting:create` | 011 (new) |
| **Apply on create** | `POST /orgs/:orgId/meetings` (`templateId`) | existing 002 surface | **002 (unchanged)** |
| Required-step gate | (implicit at recording-start / admit / lifecycle points) | the consumer's existing auth | 011 enforces |
| Satisfy a required step | `POST /session/:meetingId/required-steps/:stepType/satisfy` | public token-in-handler (host/staff) | 011 (new) |
| List required-step states | `GET /session/:meetingId/required-steps` | public token-in-handler | 011 (new) |

## Conventions (inherited, unchanged)

- **Admin surfaces** (`/orgs/:orgId/templates*`) are `@OrgScoped` + `@RequirePermission`
  + `TenantPrismaService` — foreign org ids surface as **404** (the 001 convention),
  tenant scoping at the data-access layer (Article VII).
- **Session surfaces** (`/session/:meetingId/required-steps*`) are PUBLIC with the
  002 `meeting_host`/`guest_session` token verified **in-handler** (raw client,
  scoped by the token's `org` claim — the 004/006/008/010 split).
- **The picker** (`?selectable=true`) returns **ACTIVE** templates of the org only;
  ARCHIVED templates are excluded (unselectable, C8).
- All user-facing strings (template names/descriptions are org-authored; consent
  notices / canned messages / compliance prompts / required-step labels are **i18n
  keys**) — FR-022.

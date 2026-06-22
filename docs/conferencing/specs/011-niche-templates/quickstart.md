# Quickstart — Niche Workflow Templates (011)

How to exercise and verify feature 011 locally. This is a **validation/run guide**;
model/service bodies, migrations, and full test suites belong to the implementation
phase (`tasks.md`). References: [data-model.md](./data-model.md),
[contracts/](./contracts/).

## Prerequisites

- Node.js 24 LTS, pnpm 11, Docker (the dev Postgres container `videomeet-pg`).
- Dev DB up and reachable:
  ```powershell
  Test-NetConnection localhost -Port 5434      # expect TcpTestSucceeded : True
  # if down:  docker start videomeet-pg
  $env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
  ```

## 1. Apply the additive migration + regenerate the client

```powershell
pnpm --filter @repo/database migrate:dev -- --name niche_templates
# migration prefix MUST sort AFTER 20260612040000_files (e.g. 20260612050000_niche_templates)
pnpm --filter @repo/database generate         # regenerate Prisma client
pnpm --filter @repo/api openapi:emit          # emit OpenAPI 3.1
pnpm --filter @repo/api-client generate       # regenerate + commit the typed client
```

Verify a fresh-DB deploy of **all** migrations applies cleanly (ordering — Article
XVI):
```powershell
pnpm --filter @repo/database migrate:reset --force    # dev only
```

## 2. Seed the tele-therapy template (per org)

The seed path (`TemplatesService.ensureSeeded(orgId)`, idempotent) creates the
THERAPY template with: `admissionPolicy: WAITING_ROOM`, `recordingDefault: false`,
`recording.consentNoticeKey: 'session.recording.consent.telehealth'`,
`recording.playbackAudience: ['HOST','ADMIN']`, `layoutMode: SPEAKER`,
`share.permissionMode: HOST_ONLY`, `chat.announceMode: HOST_ONLY` + therapy canned
messages + a "confirm consent" compliance prompt (i18n keys),
`filePermissionDefault: PRIVATE`, `reminderOffsetsMinutes: [1440, 60]`,
`requiredSteps: ['INTAKE','CONSENT']` (data-model.md §4 / research R7). Run the DB
seed script (or the test helper) and confirm one ACTIVE THERAPY template exists for
the org (re-running does not duplicate — idempotent).

## 3. Exercise the full path (API)

1. **Pick** — `GET /orgs/:orgId/templates?selectable=true` → the THERAPY template
   appears (ACTIVE only).
2. **Apply (one action)** — `POST /orgs/:orgId/meetings` with `templateId` (the
   existing 002 surface). Confirm the created meeting's `appliedTemplateConfig`
   snapshot carries the **full** config, `requiredSteps = ['INTAKE','CONSENT']`,
   `admissionPolicy = WAITING_ROOM`, and an audit `template.selected` event exists.
3. **Adapters reflect the template** — read the meeting's share / chat / recording
   policy through the four ports (via their consuming endpoints): share = the
   template's posture, chat = the therapy canned/compliance sets, recording = the
   telehealth `consentNoticeKey`.
4. **Required-step enforcement** — attempt `start recording` before satisfying
   `CONSENT` → **409 `REQUIRED_STEP_NOT_SATISFIED`** + a `template.required_step_blocked`
   audit event. `POST /session/:meetingId/required-steps/CONSENT/satisfy` → 200
   SATISFIED + `template.required_step_satisfied`; re-try start → proceeds. Satisfy
   again → idempotent no-op (no second event).
5. **Snapshot immutability** — `PATCH` the template (change a reminder offset) →
   the meeting from step 2 is **unchanged** (applied config + required steps + the
   three adapters' resolved values).
6. **No-template path** — `POST …/meetings` with **no** `templateId` → plain
   defaults, no required steps, no `template.selected`.
7. **Tenant isolation** — as org B, `GET /orgs/:orgA/templates` → **404**; create a
   meeting with org A's `templateId` → **404 `TEMPLATE_NOT_FOUND`**.
8. **Clone & edit** — as Admin, clone + edit within the schema (200); a malformed
   edit → **422 `TEMPLATE_CONFIG_INVALID`**; as a non-Admin → **403**.

## 4. Frontend (web + admin)

```powershell
pnpm --filter @repo/web dev        # picker on meeting creation
pnpm --filter @repo/admin dev      # template catalog + clone-and-edit editor
```

- **Picker** (web + admin meeting creation): selectable templates render with
  niche labels (i18n), required-step badges **not by color alone**, keyboard-
  navigable. HTTP is **MSW-mocked from the OpenAPI contract**.
- **Editor** (admin `pages/templates/`): RHF + Zod mirroring
  `MeetingTemplateConfigSchema`; a malformed config shows the localized
  field-specific reason; clone produces an editable copy.

## 5. Quality gates (must all be green before merge)

```powershell
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r typecheck
pnpm -r lint
pnpm -r build
pnpm -r --workspace-concurrency=1 test        # SEQUENTIAL (jsdom suites thrash if concurrent)
pnpm --filter @repo/api-client generate        # contract in sync + committed
```

If an `apps/admin` / `apps/web` UI test fails under load, **re-run that package in
isolation** (`pnpm --filter @repo/admin test`); if it passes, it was load
flakiness, not a defect. If a gate fails with a DB **connection** error, it is an
environment issue — verify `Test-NetConnection localhost 5434`, `docker start
videomeet-pg`, retry.

## 6. Test matrix (authored under `apps/api/test/` + unit specs)

| Spec | Proves | SC |
|---|---|---|
| `us1-templates-apply.spec.ts` | one-action apply: full config snapshotted + `requiredSteps` recorded + `template.selected`; no-template → plain defaults | SC-001 |
| `templates-snapshot-immutability.spec.ts` | create → edit template → earlier meeting's applied config + required steps + adapter values unchanged | SC-002 |
| `us2-required-steps-enforce.spec.ts` | PENDING blocks (409); satisfy unblocks; bypass refused (403) + recorded; idempotent re-satisfy | SC-003 |
| `templates-required-step-audit.spec.ts` | satisfaction + blocked-bypass events hash-chained via the unchanged recorder | SC-004 |
| `src/meetings/meeting-template.port.spec.ts` (unit drop-in) | 002 resolver: template path vs `PLAIN_ORG_DEFAULTS`; interface unchanged | SC-005 |
| `src/media/template-share-policy.port.spec.ts` (unit drop-in) | 005 share: template posture + pre-grants vs HOST_ONLY; host override wins | SC-006 |
| `src/chat/template-chat-policy.port.spec.ts` (unit drop-in) | 006 chat: non-empty canned/compliance + announce vs empty/host-only | SC-007 |
| `src/recording/recording-template-policy.port.spec.ts` (unit drop-in) | 008 recording: record-by-default/audience/retention/niche notice vs generic; record-ON still surfaces indicator+consent | SC-008 |
| `templates-config-validation.spec.ts` | valid writes succeed; each malformed case → 422 with a localized reason | SC-009 |
| `templates-seam-default-enforce.spec.ts` | a step whose backend (012/013/cert/identity) is unbound is still gated + recorded via the safe default | SC-010 |
| `us3-templates-niche-ux.spec.ts` (+ web/admin RTL) | template drives the therapy i18n keys via the same surfaces; i18n coverage (en+hi) | SC-011 |
| `us5-templates-clone-edit.spec.ts` | Admin clone+edit within schema; malformed edit rejected; non-Admin denied; snapshot unaffected | SC-012 |
| `templates-tenant-isolation.spec.ts` | no cross-org list/select/apply/clone/edit/audit; select-foreign → 404 | SC-013 |
| `us1-tele-therapy-e2e.spec.ts` | the seeded THERAPY template runs the full path; + a schema-extensibility assertion (adding another vertical needs no migration) | SC-014 |
| `apps/web/src/pages/meetings/template-picker.test.tsx` | picker: MSW from contract, a11y (non-color cue + keyboard), i18n | SC-011/SC-014 |
| `apps/admin/src/pages/templates/templates.test.tsx` | catalog + clone-and-edit editor: MSW, validation surfacing, auditor read-only, tenant isolation | SC-012/SC-013 |

External seams (012 consent / 013 attendance / certificate / identity / 016
reminders / 014 retention / 015 plan limits) are bound to their **safe-default
adapters** (or a test stub flipping "not satisfied" / "BLOCKED") — no live external
service is contacted (standing decisions). The drop-in port tests follow the 006
`chat-file-link-port.spec.ts` shape.

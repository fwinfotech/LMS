# Quickstart — Consent, Notices & Acknowledgments (012)

**Branch**: `012-consent` | **Date**: 2026-06-12 · [spec.md](./spec.md) ·
[plan.md](./plan.md) · [data-model.md](./data-model.md) ·
[contracts/](./contracts/README.md)

How to exercise feature 012 locally: an org authors a versioned **ConsentPolicy**, a
participant **accepts/declines** it at the **join gate**, a **version bump invalidates**
stale acceptances (re-prompt), **withdrawal** is honored per DPDP, and the **port-adapter
replacements** (recording 008 / files 010 / templates 011 / join 004) now return real
verdicts instead of the safe-default stubs. Every decision is recorded **immutably**
(append-only `consent_record`) and flows through the **009 hash-chained recorder** into
the **evidence pack**.

> All external services are behind ports/adapters and mocked in tests (LiveKit, Razorpay,
> SMTP, S3 — standing decisions). No live SFU/payment/email/storage calls run here.

---

## 0. Prerequisites

```powershell
# Postgres 17 dev DB (Docker container videomeet-pg on localhost:5434)
docker start videomeet-pg          # if not already running
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"

# Install + generate the Prisma client + the API client (from repo root)
pnpm install
pnpm --filter @repo/database generate
```

## 1. Apply the schema (3 additive models + 2 enums + the append-only trigger)

The new models are `ConsentPolicy`, `ConsentPolicyVersion`, and the **append-only**
`ConsentRecord` (`consent_record`). The BEFORE-UPDATE/DELETE append-only **trigger
template** that feature 009 already authored in
`packages/database/prisma/migrations-extra/append_only.sql` is `to_regclass`-guarded and
**binds automatically** the moment `consent_record` exists — no new trigger SQL is written
here.

```powershell
pnpm --filter @repo/database migrate:dev -- --name consent
# Produces packages/database/prisma/migrations/20260612060000_consent/ (the prefix MUST
# sort AFTER 20260612050000_niche_templates). There is NO `migrate:extra` script — instead
# PASTE the consent_record append-only block (append_only.sql lines ~48-63) into that
# migration's migration.sql TAIL so `prisma migrate deploy` reproduces the trigger binding
# in CI/prod (the 009/010 tail-paste precedent). The shipped append_only.sql is never edited.
```

Verify the trigger is attached (any UPDATE/DELETE on `consent_record` must raise):

```powershell
docker exec -i videomeet-pg psql -U videomeet -d videomeet -c `
  "INSERT INTO consent_record (id, ...) VALUES (...); UPDATE consent_record SET decision='WITHDRAW' WHERE id='...';"
# Expect: ERROR — consent_record is append-only (UPDATE/DELETE blocked).
```

## 2. Run the API

```powershell
pnpm --filter @repo/api dev        # NestJS 11, ESM
# OpenAPI 3.1 spec (consumed by @repo/api-client only — Article XIX):
pnpm --filter @repo/api openapi:emit
pnpm --filter @repo/api-client generate
```

---

## 3. Admin policy plane — author + version a policy

`@OrgScoped`, member cookie session, `@RequirePermission('consent:manage')`
(Owner/Admin manage; Owner/Admin/**Auditor** read). Base path
`/orgs/{orgId}/consent-policies`.

```http
# Author a policy (creates v1). For tele-therapy: vertical THERAPY, optional audienceRole.
# (vertical reuses the TemplateVertical enum: LEGAL | THERAPY | EDUCATION | FITNESS — there
# is NO TELE_THERAPY value. The body is a localized i18n key + optional org overrides, not a
# raw string. See contracts/policies-admin.md + data-model.md §2/§3.)
POST /orgs/{orgId}/consent-policies
{ "key": "therapy.telehealth_consent", "vertical": "THERAPY", "audienceRole": "PARTICIPANT",
  "name": "Telehealth Session Consent", "description": "Consent to a tele-therapy session.",
  "version": { "version": 1, "effectiveFrom": "2026-06-12T00:00:00Z",
               "bodyI18nKey": "consent.therapy.telehealth.body",
               "bodyByLocale": { "en": "...", "hi": "..." },
               "acknowledgmentLabelI18nKey": "consent.therapy.telehealth.ack" } }

GET  /orgs/{orgId}/consent-policies                 # list the org catalog
GET  /orgs/{orgId}/consent-policies/{id}            # policy + all versions

# Publish a NEW version (once effective, invalidates prior acceptances → participants re-prompted)
POST /orgs/{orgId}/consent-policies/{id}/versions
{ "version": 2, "effectiveFrom": "2026-06-13T00:00:00Z",
  "bodyI18nKey": "consent.therapy.telehealth.body.v2",
  "bodyByLocale": { "en": "...", "hi": "..." },
  "acknowledgmentLabelI18nKey": "consent.therapy.telehealth.ack" }

POST /orgs/{orgId}/consent-policies/{id}/retire     # retire (no longer required going forward)
```

## 4. Participant join gate — accept / decline (server-authoritative)

`@Public()`; the feature-002 `guest_session`/`meeting_host` token is verified **in-handler**
(scoped by the token's `org` claim — never `@OrgScoped`). Base path
`/session/{meetingId}/consent`.

```http
GET  /session/{meetingId}/consent/required          # the LATEST required notices for ME (unaccepted only)
POST /session/{meetingId}/consent/accept            # record ACCEPT of a specific version → join may proceed
POST /session/{meetingId}/consent/decline           # record DECLINE → held in lobby (003), entry blocked
```

**The enforcement happens at JOIN** (`media.service.ts` `mintToken`, after `requireAdmitted`):
the additive `JOIN_CONSENT_GATE_PORT` evaluates the subject against every **latest-effective**
required version. Unaccepted ⇒ **`403 CONSENT_REQUIRED`** (audit `consent.join_denied`) and
**no LiveKit credential is minted**. Accept the notice, retry the join, credential is issued.
Decline ⇒ still BLOCKED (held in the lobby); the participant may reconsider and accept later
(a fresh `ACCEPT` record).

**Manual happy/sad path:**
1. Author a required policy (step 3) for the meeting's vertical/role.
2. As a guest, attempt to join → `403 CONSENT_REQUIRED`, `required` lists the version.
3. `POST .../consent/accept` → retry join → token minted (SC-001).
4. Bump the version (step 3) → next join re-prompts; the stale acceptance no longer satisfies.

## 5. Withdrawal & erasure (DPDP rights, immutable)

```http
POST /session/{meetingId}/consent/withdraw                      # self-service; audit consent.withdrawn
POST /orgs/{orgId}/consent-policies/{id}/withdrawals            # Admin-on-behalf (consent:manage, MFA); actor recorded DISTINCTLY
POST /orgs/{orgId}/consent-erasure-requests                     # record a data-principal erasure request (routed to 014/010 seam)
```

Withdrawal creates a new immutable `WITHDRAW` record (never mutates prior rows). In an
in-progress session, consent-gated actions **not yet taken** are now `BLOCKED` (a *new*
recording cannot start; a *new* gated file exchange is refused) — FR-016/SC-008.

## 6. Evidence (Auditor view/export + the 009 pack seam)

`consent:read` (Owner/Admin/**Auditor**, read-only — Auditor may view/export but never
create/edit/withdraw/delete):

```http
GET /orgs/{orgId}/consent-policies/{id}/acceptances           # acceptances by version
GET /orgs/{orgId}/consent-policies/{id}/acceptances/export    # CSV or JSON (Accept / ?format=)
```

This feature **populates** the 009 session evidence pack's `consent` section, so an exported
pack carries the session's consent decisions end-to-end.

---

## 7. Port-adapter replacements (the build-order obligation)

012 owns consent and supplies the **real verdicts** behind the seams that 008/010/011 left
as safe-default stubs, plus the **additive** 004 join seam. Each is a drop-in: import
`ConsentModule`, flip the binding from `useClass <SafeDefault>` to `useExisting <012Adapter>`,
leave the **interface and the consumer service code untouched** (the `FILE_LINK_PORT`/011
precedent). All four adapters compute from the single `ConsentEvaluator` over the same
version-pinned `ConsentRecord` rows.

| Port (symbol) | Module edited | From (safe default) | To (012 adapter) |
|---|---|---|---|
| `CONSENT_GATE_PORT` (recording) | `recording.module.ts` | `AllowAfterNoticeConsentGateAdapter` | `RecordingConsentGateAdapter` |
| `CONSENT_GATE_PORT` (files) | `files.module.ts` | `PermissiveConsentGateAdapter` | `FileConsentGateAdapter` |
| `TEMPLATE_CONSENT_GATE_PORT` | `templates.module.ts` | `AllowAfterNoticeTemplateConsentGateAdapter` | `TemplateConsentGateAdapter` |
| `JOIN_CONSENT_GATE_PORT` (NEW) | `media.module.ts` | `AllowAllJoinConsentGateAdapter` (new no-op) | `JoinConsentGateAdapter` |

**Invariant to verify after repointing:** the **no-required-consent path still returns the
safe default** (`ALLOWED`), and **ambiguity ⇒ BLOCKED + logged** (default-deny). The
drop-in specs prove each: required-and-unaccepted → BLOCKED, accepted → ALLOWED, no-policy →
ALLOWED, and the safe-default adapter still always ALLOWS independently of 012. See
[contracts/port-adapters.md](./contracts/port-adapters.md).

---

## 8. Quality gates (all green before merge — repo root)

```powershell
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r typecheck
pnpm -r lint
pnpm -r build
pnpm -r --workspace-concurrency=1 test   # run package suites SEQUENTIALLY (jsdom + DB suites must not thrash)
```

A re-run of 008/010/011 suites must still pass through the **real** 012 adapters (the
replacement is proven by the drop-in tests above), and a required-consent meeting must deny
an unaccepted identity a media credential (`403 CONSENT_REQUIRED`, SC-001).

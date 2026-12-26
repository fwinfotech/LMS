# Lumen LMS — Spec-Kit Feature Index

Generated 2026-06-27 by reading every `specs/*/` folder. Each numbered folder holds the spec-kit
artifacts for one feature: `spec.md` (what/why), `plan.md` (how), `tasks.md` (dependency-ordered work),
plus `research.md`, `data-model.md`, `quickstart.md`, and `contracts/` where applicable. Folders
`000`–`005` predate the `spec.md` convention and carry their intent in `plan.md`. Project rules live in
[`.specify/memory/constitution.md`](../.specify/memory/constitution.md).

The features read in build order: **foundations** (`000`–`005`) → **core LMS platform** (`006`–`032`) →
**market-readiness slices** (`033`–`054`) → **deferred** (`999`).

## Status legend

- **Built** — implemented and merged to `main` (verified against git history).
- **Deferred** — placeholder spec only; nothing implemented.

> Note: the `**Status:**` field *inside* the `033`–`054` spec files still reads "Draft" — that is a stale
> spec-kit template value left over from authoring. Every one of those slices has a `Merge NNN-… into main`
> commit, so the **Built** status below reflects the actual codebase, not the document header.

## Foundations (`000`–`005`)

Shared substrate every later feature inherits — no product behavior of their own.

| # | Feature | What it is | Status |
|---|---------|------------|--------|
| 000 | [monorepo-tooling](000-monorepo-tooling/) | Bootstraps the pnpm-workspaces + Turborepo skeleton with shared TS/ESLint/Vitest presets, git hooks, and a fail-closed CI gate that makes the constitution mechanically enforceable | Built |
| 001 | [api-platform](001-api-platform/) | Cross-cutting NestJS backend platform: shared kernel, OpenAPI contracts, idempotency, rate limiting, auditing, error model, and observability that every feature module builds on | Built |
| 002 | [database-foundation](002-database-foundation/) | The shared `@repo/database` persistence layer with append-only, soft-delete, and tenant-aware conventions that every later feature inherits | Built |
| 003 | [jobs-events-foundation](003-jobs-events-foundation/) | The shared async backbone — transactional outbox/dispatcher, in-process domain-event bus, BullMQ queues, SKIP-LOCKED picker, idempotency, retry/DLQ, worker units | Built |
| 004 | [design-system](004-design-system/) | The shared UI substrate (design-tokens, ui-web, ui-native packages) with single-source tokens, theming, motion, and a11y primitives for all Lumen frontends | Built |
| 005 | [frontend-foundation](005-frontend-foundation/) | The web, admin, and mobile app shells plus shared auth transport, TanStack Query, i18n, and theming that all later UI features inherit | Built |

## Core LMS platform (`006`–`032`)

The MVP product — tenancy, identity, courses, learning, assessment, and the three app experiences.

| # | Feature | What it does | Status |
|---|---------|--------------|--------|
| 006 | [tenancy-organizations](006-tenancy-organizations/) | Makes organizations the top-level isolation boundary so every record belongs to one tenant, with admin-managed profile, branding, departments, and bounded policies | Built |
| 007 | [i18n-localization](007-i18n-localization/) | Lets people use Lumen in their preferred language with timezone-correct dates and regional number/currency formatting so the platform feels native across India and beyond | Built |
| 008 | [auth-identity-authorization](008-auth-identity-authorization/) | People securely create, access, and recover accounts and manage sessions, while role + resource-ownership authorization gates all personal data and protected actions | Built |
| 009 | [consent-compliance](009-consent-compliance/) | Records permanent append-only consent history, blocks personal-data activities lacking required consent, and honors data-subject export and erasure rights | Built |
| 010 | [users-profiles](010-users-profiles/) | People self-manage their profile and preferences while org admins invite, list, and manage members with roles, capturing personal data only with granted permission | Built |
| 011 | [courses-management](011-courses-management/) | Instructors author courses through a draft-to-published lifecycle, blocking publish until required content exists, so learners discover and enroll in complete offerings | Built |
| 012 | [lessons-content](012-lessons-content/) | Lets instructors organize courses into ordered modules, lessons, and content blocks with release scheduling and prerequisites so learners only see released, unlocked content | Built |
| 013 | [files-media](013-files-media/) | Large learning assets upload directly to storage, get scanned for malware and type-match, then deliver via time-limited CDN links without the platform proxying bytes | Built |
| 014 | [catalog-search](014-catalog-search/) | Fast, tenant-scoped, paginated keyword search over published courses so learners discover what to enrol in without slowing the platform | Built |
| 015 | [enrollments-access](015-enrollments-access/) | Grants learners course access via self- or admin/instructor enrollment, org-scoped and eligibility-checked, serving as the authority that gates course content | Built |
| 016 | [progress-tracking](016-progress-tracking/) | Records lesson completions, computes a learner's course progress on read, and exposes a single trustworthy completion signal for certificates and prerequisite gating | Built |
| 017 | [assessments-quizzes](017-assessments-quizzes/) | Instructors author, configure (deadline, attempt rules), and publish course quizzes from multiple question kinds; enrolled learners get an answer-key-free take view | Built |
| 018 | [submissions](018-submissions/) | Captures a learner's assessment attempt (typed answers and/or file uploads) exactly once as the durable, final record that must exist before grading | Built |
| 019 | [grading-workflows](019-grading-workflows/) | Turns received submissions into grades automatically for objective questions and via owner-instructor manual review otherwise, idempotently | Built |
| 020 | [certificates](020-certificates/) | Issues exactly one verifiable, tamper-evident certificate when a learner completes a course, with public code verification and authorized revocation | Built |
| 021 | [notifications](021-notifications/) | Keeps learners informed of important events (enrollment, deadlines, grades, certificates, announcements) via an in-app notification center with unread tracking | Built |
| 022 | [discussions-messaging](022-discussions-messaging/) | Course-scoped, role-gated discussion threads and replies plus staff announcements so learners and instructors can talk within a course | Built |
| 023 | [calendar-scheduling](023-calendar-scheduling/) | A unified, timezone-aware calendar showing every assessment due date from enrolled courses plus a subscribable personal feed so no due date is missed | Built |
| 024 | [gamification](024-gamification/) | Automatically awards points and badges at learning milestones and ranks learners on an org-scoped leaderboard via deterministic, idempotent rules | Built |
| 025 | [audit-logging](025-audit-logging/) | Records every sensitive action into a permanent, tamper-evident, append-only trail admins can review and report on without exposing personal data | Built |
| 026 | [data-lifecycle-retention](026-data-lifecycle-retention/) | Manages data from creation to disposal — soft-delete grace periods, scheduled retention purges, org offboarding exports, and personal-data erasure | Built |
| 027 | [analytics-reporting](027-analytics-reporting/) | Gives admins and instructors org-scoped, authorization-aware learning analytics and exportable reports, plus a platform-health view, computed off the transactional path | Built |
| 028 | [integrations-webhooks](028-integrations-webhooks/) | Lets an org securely connect to external systems via signed event webhooks, scoped API credentials, authenticated inbound messages, and credential verification | Built |
| 029 | [billing-payments](029-billing-payments/) | Sells paid learning via plans and course purchases, owns the entitlement decision gating paid content, and makes every money operation take effect exactly once | Built |
| 030 | [web-experience](030-web-experience/) | A polished, accessible, role-aware web app unifying learner and instructor experiences — home, course player, catalog, and navigation | Built |
| 031 | [admin-experience](031-admin-experience/) | A role-gated internal admin console: health, people/access management, tamper-evident audit, reports, integration governance, and platform health | Built |
| 032 | [mobile-experience-offline](032-mobile-experience-offline/) | Mobile app that lets learners browse and play courses and complete lessons offline, syncing those completions back exactly once on reconnect | Built |

## Market-readiness slices (`033`–`054`)

Gap-analysis follow-ups that turn the MVP into a sellable product — compliance, money lifecycle,
enterprise auth, assessment depth, discovery, collaboration, and operability.

| # | Feature | What it does | Status |
|---|---------|--------------|--------|
| 033 | [notifications-wiring](033-notifications-wiring/) | Wires existing domain events through the outbox to create notifications and delivers them via in-app, email, and device push with per-recipient, per-category, per-channel preferences | Built |
| 034 | [course-completed-event](034-course-completed-event/) | Persists a one-time course-completion latch and emits a single course-completed event so certificates, gating, gamification, and notifications react to one source of truth | Built |
| 035 | [entitlement-guard](035-entitlement-guard/) | Adds a single, observable, switchable entitlement decision point that can fail closed on paid-marked resources in production before billing is fully wired | Built |
| 036 | [minor-guardian-consent](036-minor-guardian-consent/) | Captures date of birth, detects minors against a configurable age threshold, and requires verified guardian consent before processing a child's data (DPDP) | Built |
| 037 | [dpdp-erasure-completeness](037-dpdp-erasure-completeness/) | Makes data-subject export and erasure cover every personal-data store via a verified registry, runs them as durable idempotent jobs, and reconciles with audit and legal holds | Built |
| 038 | [gst-tax-invoicing](038-gst-tax-invoicing/) | Computes Indian GST on billed amounts and issues compliant tax invoices with proper splits, HSN/SAC codes, gap-free numbering, and downloadable documents | Built |
| 039 | [entitlement-resolver-billing](039-entitlement-resolver-billing/) | A single lifecycle-managed resolver that answers whether an account holds a live paid entitlement from purchases, subscriptions, and seat grants — granting/revoking as money moves | Built |
| 040 | [sso-saml-mfa](040-sso-saml-mfa/) | Lets orgs connect their own identity provider for SSO with just-in-time accounts, identity linking, and a second factor with recovery codes, enforcing per-org sign-in rules | Built |
| 041 | [coupons-seat-licensing](041-coupons-seat-licensing/) | Adds promotional discount codes, free trials, and B2B bulk seat pools an admin assigns/revokes, so paid access can be discounted, trialled, and licensed at scale | Built |
| 042 | [refund-renewal-dunning](042-refund-renewal-dunning/) | Closes the post-purchase money lifecycle with exactly-once refunds, credit notes, automatic renewals, bounded dunning retries, and fair proration | Built |
| 043 | [live-class-sessions](043-live-class-sessions/) | Lets instructors schedule synchronous live classes on a course via a conferencing provider, with one-click join, auto attendance, recordings, calendar entries, and reminders | Built |
| 044 | [question-bank-rubrics](044-question-bank-rubrics/) | Adds an org-scoped reusable question bank, random pools, richer question kinds, and partial/weighted rubric grading so authoring stops being copy-paste | Built |
| 045 | [academic-integrity](045-academic-integrity/) | Adds attempt monitoring and originality/similarity checking to assessments, surfacing a single integrity report to graders | Built |
| 046 | [instructor-gradebook](046-instructor-gradebook/) | A read-only teaching cockpit composing enrollment, progress, completion, and grade data into a roster, gradebook grid, cohort dashboard, learner drill-down, and export | Built |
| 047 | [search-engine-ranking](047-search-engine-ranking/) | Replaces substring catalog search with a relevance-ranked, typo-tolerant, faceted, typeahead search engine fed by async indexing | Built |
| 048 | [course-ratings-reviews](048-course-ratings-reviews/) | Enrolled learners rate and review courses, producing a moderated, per-course aggregate rating that feeds catalog listings and search ranking | Built |
| 049 | [discussions-depth](049-discussions-depth/) | Extends the flat course forum with private DMs, nested replies, cursor pagination, moderation/reporting, author edit/delete, and notification wiring | Built |
| 050 | [mobile-offline-download](050-mobile-offline-download/) | Lets learners download lessons and media for fully offline playback, manage device storage, and keep offline completions device-persistent and synced exactly once | Built |
| 051 | [learning-paths-programs](051-learning-paths-programs/) | Compose existing courses into ordered programs with cross-course prerequisite gating, competency mapping, program progress tracking, and a spanning completion credential | Built |
| 052 | [content-standards](052-content-standards/) | Import and play standard SCORM/xAPI packages and launch LTI 1.3 tools inside lessons, flowing completion and scores into native progress and grades (promotes `999`) | Built |
| 053 | [operator-recovery-console](053-operator-recovery-console/) | A single operator console to replay dead-lettered events/jobs, re-send parked webhooks, retry set-aside export/erasure requests, and manage legal holds | Built |
| 054 | [help-support-onboarding](054-help-support-onboarding/) | A tenant-scoped help center, support ticketing with admin triage queue, first-run onboarding checklist, and feedback channel | Built |

## Deferred (`999`)

| # | Feature | What it would do | Status |
|---|---------|------------------|--------|
| 999 | [deferred-content-standards](999-deferred-content-standards/) | Original placeholder for SCORM/xAPI/LTI interoperability, kept so the omission is explicit. **Superseded by [`052-content-standards`](052-content-standards/)**, which promoted this into a built feature. | Deferred |

## A note on the numbering gaps (`055`+)

There are no spec folders above `054` (besides `999`), and that is expected — not a missing-specs problem:

- **`055`–`058`** (`web-search-discovery`, `web-learning-paths`, `web-help-support`, `web-notifications`)
  exist only as **git branches**; they shipped frontend code without generating `specs/` folders.
- **`070`–`085`** are the **cross-product integration workstreams** (identity linking, unified web shell,
  `nav-access-gate`, `workspace-lms-auth`, `conferencing-lms-auth`) created when VideoMeet/NovaFlow were
  consolidated into Lumen. They committed straight into `apps/`/`packages/` and never created spec folders.
  That integration code was removed with VideoMeet and NovaFlow before the open-source release.

So the canonical, ordered LMS spec set is exactly `000`–`054` + `999` — the list above.

## Per-feature workflow (spec-kit)

To continue any feature toward (re)implementation or to inspect its artifacts:

```bash
export SPECIFY_FEATURE=040-sso-saml-mfa        # pick a feature
# review specs/$SPECIFY_FEATURE/{spec,plan,tasks}.md, then:
/speckit-analyze     # cross-artifact consistency check
/speckit-implement   # execute tasks.md
```

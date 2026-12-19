# Femto LMS

A multi-tenant learning platform: a learner web app, an admin console and a React Native mobile app on
one TypeScript backend. Built for India first: DPDP consent, guardian consent for minors, GST invoicing.
Licensed under [AGPL-3.0](LICENSE).

## Try it

You need Node 24, pnpm 11 (`corepack enable`) and Docker.

```bash
git clone https://github.com/fwinfotech/femto-lms.git && cd femto-lms
pnpm install
pnpm demo
```

`pnpm demo` starts Postgres and Redis in Docker, creates the database, builds the API, seeds demo
accounts and courses through the API, then runs the API, the background workers and both web apps.
Ctrl-C stops the apps; `docker compose down` stops Postgres and Redis.

| App | URL | Sign in as |
| --- | --- | --- |
| Learner web app | http://localhost:5173 | `learner@demo.femto.test` |
| Admin console | http://localhost:5174 | `admin@demo.femto.test` |
| API docs (OpenAPI) | http://localhost:3000/docs | — |

Every demo account uses the password `femtodemo2026`, and the organization field is pre-filled. The
instructor account is `instructor@demo.femto.test`. These credentials are for a local demo only: never
expose a demo to a network.

## What it does

- **Courses and content:** courses, sections and lessons with release dates and prerequisites; video,
  file and embedded content; SCORM, xAPI and LTI 1.3; learning paths across courses.
- **Assessment:** quizzes, a question bank with random pools, rubrics, automatic and manual grading, an
  instructor gradebook, attempt monitoring and originality checks.
- **Completion:** progress tracking, one-time course completion, verifiable certificates with a public
  verification code and revocation, points, badges and leaderboards.
- **Community:** course discussions, direct messages, announcements, in-app, email and push
  notifications, a calendar feed of due dates, and live-class scheduling with attendance behind a
  pluggable conferencing-provider interface (only a stub provider ships today).
- **Organizations:** multi-tenant from the first table; roles plus resource ownership; SSO with SAML
  and OIDC, MFA with recovery codes; signed webhooks and scoped API keys; analytics and exportable
  reports.
- **Money:** paid courses, plans, coupons, trials, seat licences, refunds, renewals and dunning, Indian
  GST tax invoices and credit notes.
- **Privacy and compliance:** an append-only consent ledger, guardian consent for minors, data export
  and erasure across every personal-data store (by crypto-shredding, never by deleting audit rows),
  retention schedules, legal holds and a tamper-evident audit trail.
- **Mobile:** browse and play courses, download lessons for offline use, and sync completions back
  exactly once.

## How it is built

Femto LMS was built spec-first with [GitHub Spec Kit](https://github.com/github/spec-kit): one
specification per feature, 55 of them in [`specs/`](specs/INDEX.md), each taken through
specify → clarify → plan → tasks → analyze → implement. Most of the code was written by AI coding
agents; people wrote the specifications and the rules.

The rules live in a 21-article [constitution](.specify/memory/constitution.md). The ones that protect
data are also tests: 75 `*.invariant.test.ts` files in the LMS run as their own gate, and a failing one blocks a
merge. Examples: every LMS route is authenticated unless explicitly public; a certificate cannot be
issued before completion; audit and consent records are append-only; the API refuses to boot in
production with a development secret.

**Stack:** NestJS 11, Prisma 7, PostgreSQL, Redis and BullMQ on the backend (clean/hexagonal, OpenAPI 3.1
contract first, transactional outbox); React 19 and Vite for web and admin; bare React Native for
mobile; pnpm workspaces and Turborepo.

## Layout

```
apps/api        NestJS API: one module per capability under src/modules
apps/worker     Outbox relay, search indexer, notifications and other background workers
apps/web        Learner and instructor web app
apps/admin      Admin console
apps/mobile     React Native app
packages/       Shared kernel, database (Prisma schema), generated API client, design tokens,
                web and native UI kits, i18n, tooling presets
specs/          One folder per feature: spec, plan, tasks, contracts
.specify/       The constitution
```

## Develop

```bash
pnpm gate     # typecheck, lint, build, unit, integration and invariant tests (CI runs the same)
```

Integration and invariant tests need the Postgres and Redis from `docker compose up -d`. See
[CONTRIBUTING.md](CONTRIBUTING.md) for the spec-first workflow and the definition of done.

## Status

Femto LMS has not been independently audited. Read
[SECURITY.md](SECURITY.md) before running it with real learners, and
[KNOWN-ISSUES.md](KNOWN-ISSUES.md) for what is still wrong.

This repository still contains conferencing and workspace modules from an earlier consolidation of
three products. They are being removed before the first release.

## Licence

[GNU Affero General Public License v3.0](LICENSE). If you run a modified version as a network service,
the AGPL requires you to offer your users its source code.

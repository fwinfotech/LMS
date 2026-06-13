# Capability IDs & Invariant Register (reference)

Specs reference these IDs; `/speckit.tasks` tags each task with the capability ID(s) it implements,
so traceability runs spec → task → PR.

## Functional capability IDs
| ID | Capability | Feature |
|----|-----------|---------|
| TEN | Tenancy & organizations (incl. departments) | 006 |
| I18N | Internationalization & localization | 007 |
| AUTH | Auth, identity & authorization | 008 |
| CNS | Consent & compliance (DPDP) | 009 |
| USR | Users & profiles | 010 |
| CRS | Courses management | 011 |
| LSN | Lessons & content | 012 |
| MED | Files & media | 013 |
| SRCH | Catalog & search | 014 |
| ENR | Enrollment & access | 015 |
| PRG | Progress tracking | 016 |
| ASMT | Assessments & quizzes | 017 |
| SUB | Submissions | 018 |
| GRD | Grading workflows | 019 |
| CERT | Certificates | 020 |
| NOTIF | Notifications | 021 |
| DISC | Discussions & messaging | 022 |
| CAL | Calendar & scheduling | 023 |
| GAM | Gamification | 024 |
| AUD | Audit logging | 025 |
| RET | Data lifecycle & retention | 026 |
| ANL | Analytics & reporting | 027 |
| INTG | Integrations & webhooks | 028 |
| BILL | Billing & payments | 029 |
| UX-W / UX-A / UX-M | Web / Admin / Mobile experience | 030 / 031 / 032 |
| OFF | Offline sync | 032 |
| STD | Content standards (SCORM/xAPI/LTI) | 999 (deferred) |

## Cross-cutting NFR IDs
**SEC** security · **OBS** observability · **PERF** performance · **A11Y** accessibility · **DS**
design system. These are inherited via the constitution + the DoD block, not owned by one feature.

## Invariant register (the `test:invariants:gate`, Art. II)
| Invariant | Owning feature(s) |
|-----------|-------------------|
| An enrollment belongs to exactly one organization | 015 (006) |
| A submission cannot be graded before it exists | 018 → 019 |
| A certificate cannot be issued before completion criteria are met | 016 + 019 → 020 |
| A course cannot be published while required content is missing | 011 |
| Audit & consent records are append-only | 002, 009, 025 |
| Protected personal-data flows are denied when consent is absent | 009 |
| No cross-tenant read/write | 006 + all tenant-scoped features |

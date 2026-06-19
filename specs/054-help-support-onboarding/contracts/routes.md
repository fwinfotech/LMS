# Contracts: Help, Support & Onboarding — REST routes

**Feature ID:** `054-help-support-onboarding`

All routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), and derive the
organization and principal from the authenticated `Principal` (`{ accountId, tenantId, role }`). There is
no anonymous route — help content is signed-in-members-only (FR-015, D2). OpenAPI tags: `help`,
`support`, `onboarding`, `feedback`. Locale is resolved at the boundary (Art. XV) from the request
(`Accept-Language` / user preference) and selects the translation with `en` fallback. Every route is
documented in the OpenAPI 3.1 doc via `@nestjs/swagger`; `@repo/api-client` is regenerated.

Standard envelope `{ data, meta }` and typed error codes with correlation IDs (Art. X). Common errors
omitted per-route: `401 Unauthorized` (missing/invalid token), `403 Forbidden` (out of role/ownership),
`422 Unprocessable Entity` (validation, `ValidationPipe` whitelist).

---

## Help center (reader)

### Search / list articles
```
GET /v1/help/articles?q={term}&categoryId={id}&page={n}&limit={n}
```
Returns published, non-deleted articles in the viewer's tenant matching the keyword (over the resolved
locale, with `en` fallback), optionally filtered by category, paginated/sorted (Art. X). Empty `data`
array drives the empty state (FR-002, SC-001).
- **Auth:** any signed-in member.
- **Success:** `200 OK` `{ data: HelpSearchResult[], meta: { page, limit, total } }`.

### Read one article
```
GET /v1/help/articles/{idOrSlug}
```
Returns the published article's localized title/body. A draft/unpublished/foreign-tenant article is
**not found** for a reader.
- **Success:** `200 OK` `{ data: { id, slug, categoryId, title, body, locale } }`.
- **Errors:** `404 Not Found` — no published article visible to this reader (`ArticleNotFoundError`).

### Browse categories
```
GET /v1/help/categories
```
- **Success:** `200 OK` `{ data: { id, slug, name, sortOrder }[] }` (tenant-scoped, ordered).

### FAQ list
```
GET /v1/help/faqs
```
Curated, ordered, published FAQ entries in the resolved locale with `en` fallback (FR-004).
- **Success:** `200 OK` `{ data: { id, question, answer, sortOrder }[] }`.

## Help center authoring (staff)

### Create / update / publish / unpublish an article
```
POST   /v1/help/articles                     (Idempotency-Key)
PATCH  /v1/help/articles/{id}
POST   /v1/help/articles/{id}/publish
POST   /v1/help/articles/{id}/unpublish
```
Author/edit an article and its translations; publish/unpublish flips reader visibility (FR-001) and
**writes a tamper-evident audit record** (D8). Body carries `categoryId`, `slug`, `sortOrder`, and a map
of per-locale `{ title, body }` translations (`en`, `hi`).
- **Auth:** staff (`PolicyService.canManageResource` / `atLeast org_admin`).
- **Success:** `201 Created` (create) / `200 OK` (update/publish/unpublish) with the article.
- **Errors:** `403 Forbidden` (not staff); `404` (unknown article); `422` (validation);
  `409 Conflict` — publishing an article with no translation in the primary language
  (`ArticleNotPublishableError`).

*Category + FAQ authoring (`POST/PATCH /v1/help/categories`, `POST/PATCH /v1/help/faqs`) follow the same
staff-only, audited shape.*

---

## Support tickets (requester)

### Open a ticket
```
POST /v1/support/tickets        (Idempotency-Key required)
```
Opens a ticket owned by the authenticated requester within their org (FR-005). Text-only (D13).
- **Auth:** any signed-in member. **Rate-limited** (FR-013, public-facing submit).
- **Request body:** `{ subject: string, description: string, category: TicketCategory }`.
- **Success:** `201 Created` `{ data: { id, subject, category, status: "new", openedAt, ... } }`.
- **Errors:** `422` validation; idempotent replay returns the original `201` body (24h window, D11).

### List my tickets
```
GET /v1/support/tickets/mine?status={s}&page={n}&limit={n}
```
Strictly the requester's own tickets in their org (FR-006). Never another person's or org's (SC-003).
- **Success:** `200 OK` `{ data: MyTicketRow[], meta: {...} }`.

### Read a ticket thread (own)
```
GET /v1/support/tickets/{id}
```
The ticket + its chronological reply thread + current status. A requester may read only a ticket they
opened (else `403`); staff may read any ticket in their org (FR-006).
- **Success:** `200 OK` `{ data: { ticket, replies: TicketReply[] } }`.
- **Errors:** `403 Forbidden` (`TicketForbiddenError`); `404` (not in tenant).

### Reply to a ticket
```
POST /v1/support/tickets/{id}/replies      (Idempotency-Key required)
```
Adds a reply to the thread (FR-006/009). A requester reply on a `resolved` ticket re-opens it (allowed
transition, D5). A staff reply notifies the requester (FR-010) and writes an audit record (D8).
- **Auth:** the requester of the ticket, **or** staff in the org. **Rate-limited** (FR-013).
- **Request body:** `{ body: string }` (text-only, D13).
- **Success:** `201 Created` `{ data: TicketReply }`.
- **Errors:** `403` (not requester and not staff); `409 Conflict` — replying in a way that would force
  an invalid status transition (`InvalidTicketTransitionError`); `422` validation.

## Support queue (staff)

### List the org ticket queue
```
GET /v1/support/queue?status={s}&category={c}&assigneeId={id}&page={n}&limit={n}
```
The viewer's organization's tickets, filterable by status/category/assignee, paged/sorted by
`lastActivityAt` (FR-007). Strictly tenant-scoped (SC-003).
- **Auth:** staff (`SupportPolicy.canStaff`); a non-staff actor is refused and shown nothing.
- **Success:** `200 OK` `{ data: TicketQueueRow[], meta: {...} }`.
- **Errors:** `403 Forbidden` (not staff).

### Assign a ticket
```
POST /v1/support/tickets/{id}/assign       (Idempotency-Key)
```
Assigns the ticket to an agent in the same org; records who/when, notifies the requester (FR-008/010),
writes an audit record (D8).
- **Request body:** `{ assigneeId: string | null }` (null unassigns).
- **Success:** `200 OK` `{ data: ticket }`.
- **Errors:** `403`; `404` (ticket/agent not in tenant); `422`.

### Change status
```
POST /v1/support/tickets/{id}/status       (Idempotency-Key)
```
Moves the ticket through the defined lifecycle (FR-008); records who/when, notifies the requester
(FR-010), audits (D8).
- **Request body:** `{ to: TicketStatus }`.
- **Success:** `200 OK` `{ data: ticket }`.
- **Errors:** `403`; `409 Conflict` — `InvalidTicketTransitionError` (e.g. silent re-open of `closed`,
  FR-009); `422`.

---

## Onboarding (learner)

### Read my checklist
```
GET /v1/onboarding/checklist
```
The fixed-default ordered steps with each `done` computed on read from existing signals (010/015/016),
plus `complete` and `dismissed` (FR-011, D9).
- **Success:** `200 OK` `{ data: { steps: { key, done }[], complete, dismissed } }`.

### Dismiss the checklist
```
POST /v1/onboarding/checklist/dismiss
```
Marks the checklist dismissed (only when `complete`); idempotent on `(tenant, learner)`.
- **Success:** `204 No Content`.
- **Errors:** `409 Conflict` — dismissing an incomplete checklist (`ChecklistNotComplete`).

*No client-writable "mark step done" route — step completion is derived, never asserted by the client
(FR-011, D9).*

---

## Feedback

### Submit feedback
```
POST /v1/feedback        (Idempotency-Key required)
```
Records a fire-and-forget feedback item (FR-012). No assignee/status/SLA (D10).
- **Auth:** any signed-in member. **Rate-limited** (FR-013).
- **Request body:** `{ kind: FeedbackKind, message: string }`.
- **Success:** `201 Created` `{ data: { id, kind, createdAt } }`.

### List feedback (staff, read-only)
```
GET /v1/feedback?kind={k}&page={n}&limit={n}
```
Flat, read-only list for team review (FR-012/018); never appears in the ticket queue.
- **Auth:** staff. **Success:** `200 OK` `{ data: FeedbackItem[], meta: {...} }`.
- **Errors:** `403` (not staff). *No mutate/assign/status route exists for feedback by design.*

---

## Internal contracts (non-HTTP)

- **`NotificationsService.notify(input)`** (021/033, real, already built) — called in-process on staff
  reply / assignment / status change to inform the affected requester (FR-010, D7). This feature is a
  pure producer; it owns no delivery mechanics.
- **`AuditRecordPort.record(record)`** via the `AUDIT_RECORD` token (025, hash-chained append-only) —
  called for publish/unpublish, assignment, status change, and staff reply (FR-014, D8). Metadata is
  ids + from/to status only; never the reply body or requester PII.
- **`appendToOutbox(tx, TicketUpdated, args)`** (003/`@repo/jobs`) — appends `TicketUpdated` in the
  write transaction as forward-compatibility surface for 033's outbox→notification subscriber (D7).
- **Consumed in-process for onboarding derivation:** `UserProfileRepository` (010) for profile
  completeness, `EnrollmentsService.isEnrolled` / enrollment count (015), `ProgressService.computeFor`
  (016) for first-lesson completion. The `users` member directory (010) resolves requester/assignee
  names for the queue, tenant-scoped.
- **Config:** `ONBOARDING_STEPS` — the fixed ordered step-key constant (D9); same for every org at
  launch (per-org config deferred, FR-017).

## Deferred (not in this release)

- Public/anonymous help endpoints (FR-015, D2).
- Attachment upload routes on tickets/replies (FR-016, D13).
- Per-org onboarding-step configuration endpoints (FR-017, D9).
- SLA/first-response targets and breach signals on the queue (FR-018, D10).
- Full-text/`tsvector` search and versioned article history endpoints (D3).

# Quickstart: Help, Support & Onboarding

**Feature ID:** `054-help-support-onboarding`

Demonstrates the slice end-to-end: a stuck learner searches the help center, opens a ticket, and a
support agent triages it in the queue; a new learner's onboarding checklist self-completes; and feedback
is recorded. Exercises the negative and tenant-isolation paths.

## Prerequisites
- A running `apps/api` against local Postgres (see the run-full-stack-locally memory) with the
  `054` migration applied (`pnpm --filter @repo/database prisma migrate dev`).
- A tenant with: a learner account (010), an org_admin / support-agent account (010), a published
  course with a published lesson (012) and an enrolled learner (015), and at least one published help
  article with `en` + `hi` translations and a few FAQ entries.
- The notifications surface (021/033) active so ticket-update notifications land in-app.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- support
# or run the whole gate
pnpm gate
```
The integration suite (`apps/api/src/modules/support/support.integration.test.ts`) and the invariant
suite (`support.invariant.test.ts` — ticket-transition guard + cross-tenant isolation) run against
`TEST_DATABASE_URL` and are skipped when no test DB is configured.

## Demo over HTTP
Authenticate (`/v1/auth/login`) and set `Authorization` + org context as usual. Set
`Accept-Language: hi` to see Hindi content where a translation exists.

1. Learner searches the help center:
   ```
   GET /v1/help/articles?q=password
   → 200 { "data": [ { "title": "...", "snippet": "...", "locale": "hi" } ], "meta": {...} }
   ```
   A term with no match returns `{ "data": [], ... }` (the empty state, SC-001).

2. Learner can't find an answer and opens a ticket (note the `Idempotency-Key`):
   ```
   POST /v1/support/tickets   Idempotency-Key: 7b1...   { "subject": "Can't log in",
       "description": "...", "category": "account" }
   → 201 { "data": { "id": "...", "status": "new", "openedAt": "..." } }
   ```
   Re-send with the same key → the same `201` body, no duplicate ticket (D11).

3. Learner sees it in their own list:
   ```
   GET /v1/support/tickets/mine → 200 { "data": [ { "id": "...", "status": "new" } ] }
   ```

4. Agent opens the queue, assigns, replies, and resolves — entirely in the queue (SC-005):
   ```
   GET  /v1/support/queue?status=new          → 200 { "data": [ { "requesterName": "...", ... } ] }
   POST /v1/support/tickets/{id}/assign        { "assigneeId": "<agent>" }   → 200
   POST /v1/support/tickets/{id}/replies       { "body": "Try resetting..." } → 201
   POST /v1/support/tickets/{id}/status        { "to": "resolved" }          → 200
   ```
   Each staff action writes a hash-chained audit record (visible redacted in the 025 admin audit view)
   and notifies the requester in-app (SC-004).

5. Requester sees the reply + status, and replies back (re-opening the ticket):
   ```
   GET  /v1/support/tickets/{id}  → 200 { "data": { "ticket": { "status": "resolved" },
       "replies": [ ... chronological ... ] } }
   POST /v1/support/tickets/{id}/replies  { "body": "Still stuck" } → 201  # ticket → open
   ```

6. New learner's onboarding checklist self-completes:
   ```
   GET /v1/onboarding/checklist
   → 200 { "data": { "steps": [ { "key": "enrol_first_course", "done": false }, ... ],
       "complete": false, "dismissed": false } }
   ```
   Enroll (015) and complete the first lesson (016), then re-read — those steps show `done: true`
   automatically, no manual marking (SC-006). Once `complete`, dismiss in one action:
   ```
   POST /v1/onboarding/checklist/dismiss → 204
   ```

7. Send feedback (fire-and-forget):
   ```
   POST /v1/feedback   Idempotency-Key: 9c2...   { "kind": "suggestion", "message": "Add dark mode" }
   → 201 { "data": { "id": "...", "kind": "suggestion" } }
   ```
   It appears in the staff read-only feedback list, never in the ticket queue (FR-018).

## Negative paths
- A learner requests `GET /v1/support/queue` → `403` (not staff), shown no one else's tickets (SC-003).
- A learner reads/replies to a ticket they did not open → `403` (`TicketForbiddenError`).
- `POST .../status { "to": "open" }` on a `closed` ticket via a non-reopen path → `409`
  (`InvalidTicketTransitionError`, FR-009).
- Publishing an article with no primary-language (`en`) translation → `409`
  (`ArticleNotPublishableError`).
- Dismissing an incomplete checklist → `409` (`ChecklistNotComplete`).

## Tenant isolation
- Authenticate as a member of **org B** and re-run every read from steps 1–7: help search, my-tickets,
  the queue, and feedback all return only org B's rows; org A's articles, tickets, and feedback are
  never visible (Art. IV; the invariant suite asserts 0 cross-tenant rows, SC-003).

## Frontend
- **apps/web:** Help Center (search + category browse + article read + FAQ), Support (open ticket,
  my-tickets, ticket thread + reply), onboarding checklist card on Home, feedback control — TanStack
  Query owns server state over `@repo/api-client`; localized, light/dark, WCAG 2.1 AA.
- **apps/admin:** Support queue area (filter, assign, change status, reply) + read-only feedback list.

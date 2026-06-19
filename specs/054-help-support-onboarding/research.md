# Research: Help, Support & Onboarding

**Feature ID:** `054-help-support-onboarding`

Brief record of the key decisions made building the slice, and the alternatives weighed. Several entries
note where the implementation deliberately narrowed the spec's scope (all four Clarifications decisions
are honored as fixed). New names are introduced clearly; existing real names are cited where reused
(`NotificationsService`, `PolicyService`, `Principal`, `AUDIT_RECORD`/`AuditRecordPort`,
`appendToOutbox`, `EnrollmentsService.isEnrolled`, `ProgressService.computeFor`).

## Decisions

### D1 — New `support` module owning four small aggregates, not one mega-aggregate
**Chosen:** a single NestJS module `modules/support` (hexagonal: domain/application/infrastructure/
presentation) that owns four cohesive aggregates — `HelpArticle` (+ `HelpCategory`, `FaqEntry`),
`SupportTicket` (+ `TicketReply`), `OnboardingChecklist` (derived, mostly read), and `FeedbackItem`.
**Alternative:** four separate top-level modules. **Why:** the four concepts share the same tenant
scope, the same `PolicyService`/audit/notification dependencies, and the same admin/learner surfaces;
one module keeps wiring (one `SupportModule`, one set of tokens) cohesive while each aggregate stays an
independent file with its own use-case service, mirroring how `users` keeps invitations/members/profile
as separate services in one module. Splitting now adds four module boilerplates with no isolation
benefit.

### D2 — Help center is signed-in-members-only; content resolved against the viewer's tenant (Clarification)
**Chosen:** every help-center / FAQ read goes through `JwtAuthGuard` and filters by `actor.tenantId`;
there is no anonymous/public route. **Alternative:** a public marketing help surface. **Why:** the
clarify pass fixed this — help content is tenant-authored and tenant-scoped, so an anonymous reader has
no tenant to scope against (fail-closed; avoids leaking one org's content to the open internet, FR-015).
A public surface is a documented follow-up (it would need a separate, deliberately-public content set).

### D3 — Readers see only the *published* version; draft/edit lives in the same row, gated on read
**Chosen:** `HelpArticle` carries a `status` (`draft` | `published`) and a `publishedAt`; reader queries
filter `status = 'published'` and `deletedAt IS NULL`; author/staff queries see all. **Alternative:** a
separate published-snapshot table. **Why:** a single row with a status flag is the minimal correct model
for FR-001 (drafts/unpublished edits never visible to readers) and matches the existing soft-delete +
status conventions (`Invitation.status`, `Account` soft-delete). Publish/unpublish is a domain
transition that writes an audit record (D8) and is idempotent. A snapshot table is deferred until
versioned article history is required.

### D4 — Localization by per-language article *translation* rows with primary-language fallback (Clarification/i18n)
**Chosen:** an article has one or more `HelpArticleTranslation` rows keyed by `locale` (`en`, `hi`); the
reader's resolved locale selects the translation, falling back to the platform primary language (`en`)
when a localized version is absent (FR-003, SC-007). FAQ entries carry the same per-locale title/answer.
**Alternative:** one row per (article, locale) with no shared parent. **Why:** a parent `HelpArticle`
holds tenant/category/status/order shared across languages, while translations hold the localized title/
body — this keeps publish-state and category membership language-agnostic and makes fallback a single
`COALESCE`-style lookup. Locale is resolved at the boundary (Art. XV) from the request, consistent with
how 007/i18n resolves it; this feature does not re-implement locale resolution.

### D5 — Ticket lifecycle is a domain state machine `new → open → pending → resolved → closed`
**Chosen:** `TicketStatus` is a value object with a transition table; the domain rejects nonsensical
moves (e.g. a `closed` ticket is not silently re-opened by an unrelated action — FR-009). A learner
reply on a `pending`/`resolved` ticket may legitimately move it back to `open` (a defined transition),
but `closed` is terminal except via an explicit staff re-open transition. **Alternative:** a free-text
status with no guard. **Why:** FR-008/009 require a *defined* lifecycle with sensible transitions; the
invariant ("a closed ticket is not silently re-opened") is exactly the kind of safety rule that belongs
in the domain (Art. II), enforced in code and covered by an invariant test, not assumed in the UI.

### D6 — Resource-scoped ticket authorization in the application layer, two roles of access
**Chosen:** `SupportPolicy` (thin, composing the existing `PolicyService`) answers two questions:
*can-view-own-ticket* (requester == actor) and *can-staff* (actor `atLeast('org_admin')`, or a
support-agent capability). A requester sees/​replies only to tickets they opened in their own org; staff
see the whole org queue. **Alternative:** controller-only role checks. **Why:** Art. V mandates
resource-scoped authz in the application layer; a controller-only check would leak other people's
tickets within a tenant. We reuse `PolicyService.canManageMembers` as the staff predicate at launch
(org_admin+), and introduce a `support_agent` capability flag as a documented extension so non-admin
agents can be granted queue access later without a schema change to roles (see D11).

### D7 — Ticket-update notifications via the existing `NotificationsService.notify()`, no direct coupling beyond it
**Chosen:** on staff reply, assignment, or status change, the application calls the real, already-built
`NotificationsService.notify({ tenantId, recipientId, type, title, body, data })` (021/033) to inform
the affected person (FR-010, SC-004). **Alternative:** emit a `TicketUpdated` outbox event consumed by a
new notifications subscriber. **Why:** `NotificationsService` is the *single delivery surface* the
codebase already exposes and that `users` already calls; calling it directly is the established pattern
and keeps this feature a pure producer that "owns no delivery mechanics of its own" (per the spec
assumptions). We additionally append a `TicketUpdated` domain event to the outbox (`appendToOutbox`) in
the same transaction as the write, so that when 033's outbox→notification subscriber matures it can take
over delivery without changing this feature — but in-app delivery does not depend on it (fail-safe:
notify() is the source of truth today; the event is forward-compatibility surface). This is a small,
deliberate redundancy recorded in Complexity Tracking.

### D8 — Sensitive support actions write a tamper-evident `AuditRecord` via the shared `AUDIT_RECORD` port
**Chosen:** assignment, status change, staff reply, and article publish/unpublish call
`AuditRecordPort.record({ action, actorId, tenantId, resource, resourceId, occurredAt, metadata })`
(the hash-chained append-only adapter from 025, bound to the `AUDIT_RECORD` token). Metadata carries
ids and the from/to status — never the reply body or requester PII (FR-014, SC-008). **Alternative:**
log lines. **Why:** Art. II/IX require sensitive actions to be tamper-evident and append-only; the
audit adapter already hash-chains records and the admin audit view (025) reads them redacted. Learner-
authored actions (opening a ticket, sending feedback) are *not* audited as sensitive staff actions —
they are ordinary self-service writes.

### D9 — Onboarding checklist steps are a fixed platform default, derived from already-recorded actions (Clarification)
**Chosen:** a small ordered `ONBOARDING_STEPS` constant (e.g. `complete_profile`, `enrol_first_course`,
`open_first_lesson`) is the same for every org (FR-017); each step's *done* state is computed on read
from existing signals — `UserProfileRepository`/profile completeness (010), `EnrollmentsService` (015),
and `ProgressService.computeFor` / lesson-completion (016) — rather than a per-step write. The only
persisted onboarding state is a single `OnboardingState` row per (tenant, learner) holding `dismissedAt`.
**Alternative:** a per-step `OnboardingStepCompletion` table the producers write into. **Why:** the
clarify pass fixed the steps as a fixed default derived from already-recorded learner actions; computing
done-state on read keeps the checklist always-consistent with reality with no producer wiring or
backfill, exactly mirroring 016's "compute on read" decision. Per-org configurable steps and a persisted
step table are documented follow-ups.

### D10 — Feedback is a separate, read-only, fire-and-forget list — no assignee, no lifecycle, no SLA (Clarification)
**Chosen:** `FeedbackItem` (kind: `suggestion` | `praise` | `complaint`, message text, author, tenant,
createdAt) is written by any signed-in person and read only by staff as a flat list; it carries no
status, no assignee, and never appears in the ticket queue (FR-012/018). **Alternative:** feedback as a
ticket category. **Why:** the clarify pass fixed feedback as distinct from the actionable ticket queue;
keeping it a separate table prevents it from cluttering ticket triage and avoids implying an SLA/owner.
SLA tracking is a documented future extension better added once volume data exists.

### D11 — Idempotency-Key on ticket-open, reply, and feedback POSTs; rate-limit the public-facing submits
**Chosen:** the three non-idempotent learner POSTs (`open ticket`, `post reply`, `submit feedback`)
honor the existing `IdempotencyInterceptor` (`Idempotency-Key` header, 24h cache replay) so an
accidental repeat does not create duplicates (FR-013), and the submit paths are rate-limited via the
existing `RATE_LIMIT`/throttle guard used by `submissions`/`media`/`auth` (FR-013 abuse guard).
**Alternative:** a natural-key dedup like 016's unique index. **Why:** unlike a lesson completion, a
ticket/reply/feedback has no natural idempotency key (the same subject+body can legitimately be sent
twice intentionally), so the client-supplied `Idempotency-Key` is the correct dedup mechanism (Art. X) —
the platform already provides the interceptor and a 24h replay window. Rate limiting is the abuse guard
the spec asks for on public-facing submission paths.

### D12 — No new consent gate; tickets/feedback are self-authored text within existing access
**Chosen:** rely on the access already established by 010 (signed-in member of the org); opening a
ticket or sending feedback is self-authored text, not net-new protected-personal-data capture, so no
additional consent gate is added. Text is the only payload — attachments are deferred (D13). **Why:**
consistent with how 016 added no extra consent gate; the data subject is the author writing about their
own problem, within the consent already captured at onboarding. (If free-text fields are later mined for
analytics, that processing would need its own consent purpose — noted as a follow-up.)

### D13 — Text-only tickets and replies at launch; attachments deferred (Clarification)
**Chosen:** ticket subject/description and reply bodies are validated text only; no attachment fields,
no upload path. **Alternative:** allow file attachments now. **Why:** the clarify pass fixed text-only
to avoid the malware-scanning, storage-quota, and PII-in-uploads surface attachments require (fail-
closed for unscanned learner uploads, incl. minors). Attachments are a documented follow-up gated on
upload scanning + quota + attachment-level access scoping.

### D14 — Frontend is a thin presentation assembly in `apps/web` (help/support/onboarding) + `apps/admin` (queue)
**Chosen:** following 030/031, the UI consumes the generated `@repo/api-client` over the auth-aware
transport with **TanStack Query v5** owning all server state; no business rules in the SPA. Web adds a
Help Center (search + category browse + article read + FAQ), a Support area (open ticket, my-tickets
list, ticket thread + reply), and an onboarding checklist card on home + a feedback control. Admin adds
a Support queue area (filter by status/category/assignee, assign, change status, reply). **Why:** Art.
XIX/XVI — the backend stays the sole enforcement authority; the SPA mirrors role/tenant scope advisorily,
uses `@repo/design-tokens` + `@repo/ui-web` only, is localized (`@repo/i18n`), timezone-correct, light/
dark, and WCAG 2.1 AA.

## Open follow-ups (carried, not blocking)
- Public/anonymous marketing help surface with a separately-authored public content set (D2, FR-015).
- File attachments on tickets/replies once upload scanning + storage quotas + attachment-scoped access
  exist (D13, FR-016).
- Per-organization configurable onboarding step sets and a persisted per-step completion table (D9,
  FR-017).
- First-response / resolution **SLA** targets and breach alarms on the ticket queue once volume data
  exists (D10, FR-018).
- A non-admin `support_agent` capability/role grant so agents who are not org_admins can be scoped into
  the queue without elevation (D6).
- Versioned article history (a published-snapshot table) and richer search (full-text/`tsvector` or a
  search index) if reader volume demands it beyond `ILIKE` keyword match (D3).
- Migrate ticket-update delivery onto the 033 outbox→notification subscriber and retire the direct
  `notify()` call once that subscriber owns the `TicketUpdated` event (D7).

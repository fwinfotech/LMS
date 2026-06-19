# Feature Specification: Discussions Depth — DM, Threads & Moderation

**Feature ID:** `049-discussions-depth`
**Status:** Draft
**Inputs:** `speckit-prompts/049-discussions-depth/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Bring course collaboration to production quality: people can hold private one-to-one conversations,
reply in context by nesting replies under the message they answer, moderators can keep the space safe
by editing, hiding, deleting, and acting on reported content, and everyone can page back through long
conversations instead of hitting a silent ceiling — with replies, mentions, and direct messages
reaching recipients through the notification surface they already use.

> **Context (why this slice exists):** feature **022** (discussions & messaging) shipped only a
> **flat course forum** — threads plus posts in posting order, course- and tenant-scoped and
> role-gated — and explicitly deferred everything that makes a discussion space usable at scale:
> direct messaging / private inbox (022 P2, FR-004..FR-007), moderation hide/remove/restore and abuse
> reports (022 FR-011..FR-013), author edit/delete (022 FR-014), nested replies (022's flat-vs-Q&A
> question, resolved to flat), cursor pagination (022 FR-016 — built with a hard `take` cap of 100
> threads / 500 posts and **no pagination**), and any notification wiring (022 left the 021/033
> integration unwired). This slice delivers those deferred capabilities so 022's forum becomes a full
> collaboration surface. It consumes feature **033** (notification delivery & producer wiring) as the
> single owner of turning reply/mention/DM events into delivered notifications, and feature **008**
> (auth, identity & authorization) for member identity, roles, and the moderator-role checks.

## Clarifications

### Session 2026-06-20

- Q: What is the maximum reply nesting depth? → A: A small fixed depth of **3 levels** of nesting (top-level post + up to 3 levels of replies-to-replies), configurable per organization with default 3; a reply at the deepest level attaches at that depth rather than nesting further (matches the common forum/Reddit-style cap that stays readable on mobile and avoids unbounded indentation).
- Q: Who is a member permitted to direct-message? → A: **Only members who share a course context** within the same organization (a learner may DM the instructors and co-enrolled classmates of a shared course, and vice versa), **configurable per organization** to also allow any-two-members-of-the-same-org; default is the share-a-course rule (fail-closed for minors and least-surprise — strangers across the org cannot cold-message each other by default).
- Q: What is the author edit window for a post, reply, or direct message? → A: Editable only within a **configurable time window after posting (default 15 minutes)**; after the window the item is no longer editable (delete-with-tombstone remains available), and the window is enforced per organization (standard chat/forum convention that allows quick typo fixes without letting history be silently rewritten).

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a person in a discussion, I want to reply directly under the specific message I am
  answering and to page back through a long conversation, so that the conversation stays readable and
  I can find context no matter how many messages exist.
  - Acceptance (Given/When/Then):
    - **Given** a post in a thread I have access to, **When** I reply to that specific post, **Then**
      my reply is recorded as a child of that post, attributed to me, and shown nested under it (down
      to a defined maximum depth) while remaining in stable order among its siblings.
    - **Given** a thread or inbox with more content than fits one page, **When** I request the next
      page from where I left off, **Then** I receive the following batch in stable order with a marker
      to continue, and I can keep paging until I have seen everything — with no silent cap that hides
      older or newer content.
    - **Given** two requests for the same page position, **When** content is added in between,
      **Then** paging remains stable (no item is skipped or shown twice for a given continuation
      marker).

- **P2 (direct messaging):** As any platform member, I want a private inbox where I can send and
  receive one-to-one direct messages with another person I am permitted to contact, so that I can have
  a private conversation without it appearing in a course forum.
  - Acceptance (Given/When/Then):
    - **Given** another person I am permitted to message, **When** I send them a direct message,
      **Then** a private one-to-one conversation is created or continued, the message reaches their
      inbox, only the two of us (and, under policy, an authorized moderator) can read it, and they are
      notified.
    - **Given** I open my inbox, **When** I view my conversations, **Then** I see each conversation
      with its other participant, the latest message and its time, and an unread indicator, with an
      accurate unread count that updates as I read.
    - **Given** a person I am **not** permitted to contact, **When** I try to message them, **Then**
      the action is refused and no conversation is created.

- **P3 (moderation & authoring):** As a moderator, I want to edit, hide, delete, and act on reported
  content, and as an author I want to edit or delete my own contributions, so that the space stays
  safe and accurate and mistakes can be corrected.
  - Acceptance (Given/When/Then):
    - **Given** a post, reply, or direct message that violates policy, **When** an authorized
      moderator hides or deletes it, **Then** it stops being shown to ordinary members, the action is
      recorded, and the original content is retained for review rather than silently destroyed.
    - **Given** a member finds a piece of content objectionable, **When** they report it, **Then** the
      report is recorded and surfaced to the responsible moderators, and the reporter cannot report
      the same item repeatedly to inflate it.
    - **Given** my own post, reply, or message, **When** I edit or delete it within the rules of the
      space, **Then** the change takes effect and the item is clearly marked as edited or removed.
    - **Given** I am mentioned in a post or reply, **When** the content is saved, **Then** I am
      notified that I was mentioned.

## Functional requirements

- **FR-001:** The system MUST let an authorized participant reply to a specific post within a thread,
  recording the reply as a child of the post it answers, so that replies form a nested structure
  rather than a single flat list. The system MUST present a thread's posts and their nested replies in
  a stable order (top-level posts oldest-first; replies ordered under their parent).
- **FR-002:** The system MUST bound reply nesting at a maximum depth of **3 levels** of replies under a
  top-level post (configurable per organization, default 3); a reply at the deepest allowed level MUST
  still be possible but MUST attach at that maximum depth (re-parenting to the deepest ancestor) rather
  than nesting further.
- **FR-003:** The system MUST let members retrieve a thread's content and their inbox content in
  bounded pages, each page carrying a continuation marker, so that members can page through arbitrarily
  long conversations without loading everything at once and **without any silent cap that omits older
  or newer content**. Paging MUST be stable across concurrent additions for a given continuation
  marker.
- **FR-004:** The system MUST provide every member a private inbox of one-to-one direct-message
  conversations, and MUST let a member send a direct message to another person they are permitted to
  contact, delivering it to that person's inbox and creating or continuing the private conversation.
- **FR-005:** The system MUST keep each direct-message conversation private to its two participants, so
  that no one other than those participants — and, where lawful, an authorized moderator acting under
  policy — can read it.
- **FR-006:** The system MUST present each member their inbox as a list of conversations showing the
  other participant, the latest message and its time, and an unread indicator, and MUST maintain an
  accurate per-member unread count that updates as messages are read; marking a conversation read MUST
  be idempotent.
- **FR-007:** The system MUST define and enforce who a member is permitted to direct-message. By
  default a member MAY direct-message only other members who **share a course context** within the same
  organization (e.g. a learner and the instructors and co-enrolled classmates of a shared course);
  the system MUST allow an organization to widen this to **any two members of the same organization**.
  The default (share-a-course) MUST be applied fail-closed when no organization override is set, and the
  rule MUST be evaluated server-side on every send.
- **FR-008:** The system MUST recognize a moderator role for discussion content — at minimum the
  owning instructor for their own course's discussions and organization admins org-wide — and MUST let
  moderators hide or delete a thread, post, reply, or direct message that violates policy, after which
  it is no longer shown to ordinary members.
- **FR-009:** The system MUST retain the original content of moderated (hidden or deleted) items rather
  than destroying it, so the action can be reviewed, and MUST record who moderated what, when, and (where
  provided) why.
- **FR-010:** The system MUST let an author edit their own post, reply, or direct message **only within
  a configurable time window after posting (default 15 minutes)**, and MUST let an author delete their
  own item at any time; after the edit window closes the item is no longer editable but remains
  deletable. The system MUST clearly indicate when an item has been edited (an "edited" marker) or
  removed (a tombstone that preserves thread structure). The edit window MUST be enforced server-side
  per organization.
- **FR-011:** The system MUST let any member report a post, reply, or direct message they find
  objectionable, record the report with the reporter, the reported item, and a reason, surface reports
  to the responsible moderators, and prevent a member from inflating a report by submitting the same
  report repeatedly.
- **FR-012:** The system MUST detect explicit mentions of other participants within a post or reply and
  MUST cause each mentioned, access-eligible participant to be notified that they were mentioned.
- **FR-013:** When a reply is added to a thread the system MUST cause the relevant participants (at
  minimum the author of the post being replied to) to be notified, and when a direct message is
  received the system MUST cause its recipient to be notified — in every case through the platform's
  single notification owner rather than this feature contacting recipients directly, and off the
  request path.
- **FR-014:** The system MUST scope every conversation surface correctly: course threads/posts/replies
  belong to exactly one organization and one course; direct-message conversations and messages belong
  to exactly one organization; and the system MUST never let a person read or act on content belonging
  to another organization, another course they lack access to, or another person's private
  conversation.
- **FR-015:** The system MUST validate and constrain all member-authored content (replies, direct
  messages, edited bodies, report reasons) — including length limits — before it is stored or shown to
  others, consistent with the existing forum's content limits.
- **FR-016:** The system MUST record moderation actions (hide, delete, restore), author deletions, and
  the resolution of reports as sensitive actions so they can later be reviewed; a moderator MUST be
  able to restore an item they (or another moderator) hid.

## Key entities (plain-language business concepts)

- **Post (Reply) — extended:** a single contribution to a thread (from 022), now additionally
  carrying an optional parent post it replies to (forming a nested tree under the thread's top-level
  posts), an edited marker, and a removed/hidden state with a tombstone that preserves structure.
- **Direct Conversation:** a private one-to-one exchange between two members within one organization;
  has its two participants, an ordered set of direct messages, and per-participant read state and
  unread count.
- **Direct Message:** a single message within a direct conversation; has a sender, body content, a
  time, and an edited/removed state.
- **Mention:** a recognized reference to a participant inside a post or reply, used to notify that
  participant; resolves only to participants eligible to see the content.
- **Moderator (role rule):** the rule, derived from course ownership and organization role, that
  determines who may hide, delete, restore, and resolve reports for a given piece of content — the
  owning instructor for their course's discussions and org admins org-wide.
- **Moderation Action:** a recorded act of hiding, deleting, or restoring a piece of content by a
  moderator, capturing who, what, when, and why; the original content is retained.
- **Abuse Report:** a member's flag that a piece of content is objectionable, capturing the reporter,
  the reported item, a reason, and its handling/resolution state.
- **Page marker (continuation):** an opaque position used to retrieve the next batch of a thread's
  content or a member's inbox in stable order, replacing the prior hard result cap.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A member can page through a thread of at least 1,000 posts and replies, and an inbox of
  at least 200 conversations, retrieving every item across successive pages with **0 items silently
  omitted** by a fixed cap, each page returning within 2 seconds under normal load.
- **SC-002:** A reply made to a specific message appears nested under that message 100% of the time
  across the test suite, and never breaks the visible order of the surrounding conversation.
- **SC-003:** 0 people other than a direct conversation's two participants (and an authorized moderator
  acting under policy) can read its messages across the full test suite, and 0 messages are delivered
  to a recipient the sender was not permitted to contact.
- **SC-004:** A member's inbox unread count matches the actual number of unread conversations 100% of
  the time across the test suite, and a member can clear an unread conversation in no more than 1
  action.
- **SC-005:** 100% of moderated (hidden or deleted) items stop being shown to ordinary members while
  100% of their original content remains retrievable for moderator review, and every hide/delete/restore
  is recorded.
- **SC-006:** A reply to a post, a mention of a participant, and a received direct message each result
  in the affected recipient being notified exactly once per event across the test suite, with no
  duplicate notification on redelivery.
- **SC-007:** 0 cross-organization and 0 cross-course-without-access reads or actions on any thread,
  post, reply, conversation, or message succeed across the full test suite.

## Assumptions

- Assumes feature **022** (discussions & messaging) is delivered (provides the flat course forum —
  threads, posts, announcements, participant-access rule, and content limits — that this slice extends
  with nesting, pagination, moderation, edit/delete, and direct messaging).
- Assumes feature **033** (notification delivery & producer wiring) is delivered and is the single
  owner that turns reply / mention / direct-message events into delivered notifications; this feature
  raises those events and never contacts recipients directly. (Feature 021 supplied the underlying
  in-app notification surface; 022 left it unwired from discussions.)
- Assumes feature **008** (auth, identity & authorization) is delivered (provides member identity,
  roles, the `atLeast` org-admin check, and the resource-scoped checks used to decide who may
  read/post/reply/moderate and who may message whom).
- Assumes features **006** (tenancy & organizations) and **011/012** (courses & enrollments) remain
  the source of organization scope, course ownership, and the enrollment-based access check the forum
  already relies on.
- Default assumptions: direct messages are one-to-one (not group); moderation is
  hide/delete/restore plus report (no temporary muting or posting rate-limits in this slice); the
  owning instructor moderates their course and org admins moderate org-wide; mentions are explicit
  references to eligible participants only.
- Resolved defaults (see Clarifications): reply nesting is capped at 3 levels (configurable per org);
  direct-message eligibility defaults to members who share a course context (configurable to org-wide);
  the author edit window is 15 minutes after posting (configurable per org), with delete available at
  any time.

**Implements** DISCUSS-DEPTH; **satisfies** Articles IV, V, VI, X, XIV.

---

## Definition of Done (inherited by every feature — Lumen constitution)

Every feature, in addition to its own acceptance scenarios, is **not done** until:

- **Tests (Art. XX):** every code task ships with a test; unit + integration + contract pass; any safety
  invariant it touches is covered by `test:invariants:gate`.
- **Contract-first (Art. XI):** new/changed routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- **Strict TS (Art. XVII):** compiles clean under strict mode, no `any`.
- **Clean/Hexagonal (Art. XII) & use-case purity (Art. III):** rules in the domain; thin controllers;
  infra behind ports; use cases free of HTTP/SQL/Redis.
- **Multi-tenancy (Art. IV):** tenant-scoped data carries `tenant_id`, filtered by tenant, no cross-tenant path.
- **Security & authz (Art. V):** resource-scoped authorization in the application layer; rate-limited where
  public; no secrets/PII in logs.
- **Privacy/consent (Art. VI):** personal-data flows consent-gated; data-subject rights honored; erasure
  via crypto-shred (never deletes audit).
- **Async/events (Art. VII, XIV):** jobs idempotent + retry-safe with DLQ; state changes via outbox; one
  subscriber owns each event.
- **API semantics (Art. X):** machine-readable error codes + correlation IDs; `Idempotency-Key` on
  non-idempotent POSTs; pagination/filter/sort; `/v1`.
- **Frontend (Art. XIX) & a11y/design-system (Art. XVI):** UI consumes `@repo/api-client` +
  `@repo/design-tokens`/`ui-*`; TanStack Query owns server state; WCAG 2.1 AA; light/dark;
  `prefers-reduced-motion`; localized (Art. XV), timezone-correct, INR-aware.
- **Observability (Art. XIII):** traces/logs/metrics with correlation IDs.
- **Audit (Art. II/IX):** sensitive actions write append-only, hash-chained `AuditRecord`s.
- **Gates green:** `pnpm turbo run typecheck lint build && pnpm turbo run test:integration &&
  pnpm test:invariants:gate` and `ci.yml` pass.

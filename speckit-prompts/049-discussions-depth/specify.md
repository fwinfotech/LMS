Bring course collaboration to production quality. Feature 022 shipped only a flat course forum (threads + posts, course- and tenant-scoped, role-gated) and deferred everything that makes a discussion space usable: direct messaging, nested replies, moderation, author edit/delete, cursor pagination, and any notification wiring. The forum currently reads with a hard cap (100 threads / 500 posts) and no pagination. This slice delivers those deferred capabilities on top of 022, using 033 (notifications) as the single delivery owner and 008 (roles) for moderator authorization.

Capabilities to build:
- Direct (1:1) messaging with a private inbox: send/receive, per-conversation unread state and accurate unread count, eligibility-gated by who a member may contact.
- Threaded/nested replies: reply under a specific post, bounded nesting depth, stable order, tombstones that preserve structure.
- Moderation: hide, delete, restore, and edit; abuse reports surfaced to moderators; moderator roles (owning instructor for their course, org admins org-wide); original content retained for review.
- Author edit/delete of own posts/replies/messages with clear edited/removed markers.
- Cursor pagination for thread content and inbox, replacing the silent read cap so all content is reachable.
- Notification wiring for replies, mentions, and direct messages, raised as events for 033 to deliver off the request path.
- Per-org / per-course scoping preserved across all new surfaces.

Dependencies: extends 022 (discussions & messaging); consumes 033 (notification delivery & producer wiring) and the 021 in-app surface beneath it; uses 008 (auth, roles, resource-scoped checks); relies on 006 (tenancy), 011/012 (courses & enrollments) for scope and access.

User stories (priority): P1 nested replies + cursor pagination (remove the cap); P2 private 1:1 direct messaging with inbox + unread counts; P3 moderation (hide/delete/restore/report), author edit/delete, and mention/reply/DM notifications.

Open questions (resolve in clarify):
- Maximum reply nesting depth (single level, small fixed depth, or unbounded with flattened display past a threshold)?
- Direct-message eligibility (any two org members, only members sharing a course context, or configurable per org)?
- Author edit window (always, time-boxed after posting, or locked once replied to)?

Success criteria (measurable, no tech nouns): page through 1,000+ posts and 200+ conversations with 0 items silently omitted, each page < 2s; replies nest correctly 100% of the time; 0 non-participant reads of a direct conversation; inbox unread count exact and clearable in 1 action; 100% of moderated items hidden from ordinary members while content stays retrievable; reply/mention/DM notify the recipient exactly once with no duplicate on redelivery; 0 cross-org / cross-course-without-access reads or actions.

Implements DISCUSS-DEPTH; satisfies Articles IV, V, VI, X, XIV.

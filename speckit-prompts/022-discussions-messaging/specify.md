People in a course can talk to each other and to their instructors: each course has discussion threads where learners ask questions and discuss material, every person has a private inbox for direct messages, and instructors and organization admins can post announcements that appear in the course. All of this conversation is scoped to one organization and, where relevant, to one course, is aware of each person's role and access, and can be moderated so the space stays safe and on-topic.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner enrolled in a course, I want to open a discussion thread, post a message, and reply to others, so that I can ask questions and learn together with my classmates and instructor.
    Acceptance (Given/When/Then):
      - Given I am enrolled in a course (or am its instructor), When I open the course discussion area, Then I see the threads for that course and can create a new thread with a subject and an opening message.
      - Given an existing thread in a course I have access to, When I post a reply, Then my reply appears in that thread attributed to me, in order, and is visible to others who have access to the thread.
      - Given I am not enrolled in and do not teach a course, When I attempt to view or post in its discussions, Then the action is refused and I see nothing from that course's discussions.
- P2: As any platform member, I want a private inbox where I can send and receive direct messages, so that I can have a one-to-one conversation with another person I am permitted to contact without it being public.
    Acceptance (Given/When/Then):
      - Given another person I am permitted to message, When I send them a direct message, Then a private conversation is created or continued, the message is delivered to their inbox, and only the two of us can read it.
      - Given I open my inbox, When I view my conversations, Then I see each conversation with its other participant, the latest message, a timestamp, and an unread indicator, with the unread count reflecting messages I have not yet read.
      - Given I attempt to message a person I am not permitted to contact, When I send, Then the message is refused and no conversation is created.
- P3: As an instructor or organization admin, I want to post an announcement in a course and to moderate discussion and message content, so that I can broadcast important information and remove abusive or off-topic content to keep the space safe.
    Acceptance (Given/When/Then):
      - Given I am an instructor of a course (or an org admin), When I post an announcement to that course, Then it appears prominently in the course's discussion area for everyone with access and a broadcast event is raised so recipients can be notified.
      - Given a post, reply, or message that violates policy, When an authorized moderator hides or removes it, Then it is no longer shown to ordinary members, the action is recorded, and the original content is retained for review rather than silently destroyed.
      - Given a member finds a post or message objectionable, When they report it, Then the report is recorded and surfaced to moderators for action.

Functional requirements:
- FR-001: The system MUST let an authorized member of a course create discussion threads within that course, each with a subject and an opening message, and MUST list a course's threads to members who have access to that course.
- FR-002: The system MUST let authorized course members post replies to a thread, attribute each post to its author, preserve posting order, and show the conversation to everyone with access to that thread. [NEEDS CLARIFICATION: thread shape — free-form nested/flat discussion forum, or a structured question-and-answer format with an accepted answer, or both selectable per course?]
- FR-003: The system MUST restrict who may read and post in a course's discussions to people with access to that course (its enrolled learners, its instructors, and organization admins), and MUST never expose one course's discussions to people without access to that course.
- FR-004: The system MUST provide every member a private inbox of direct-message conversations and MUST let a member send a direct message to another person they are permitted to contact, delivering it to that person's inbox.
- FR-005: The system MUST keep each direct-message conversation private to its participants, so that no one other than the conversation's participants (and, where lawful, an authorized moderator acting under policy) can read it. [NEEDS CLARIFICATION: direct-message scope — peer-to-peer between any two members, only between a learner and the instructors of a shared course, or configurable per organization?]
- FR-006: The system MUST present each member their inbox as a list of conversations showing the other participant, the latest message and its time, and an unread indicator, and MUST maintain an accurate per-member unread count that updates as messages are read.
- FR-007: The system MUST let a member mark a conversation (or individual messages) as read, and MUST reflect that immediately in the unread count.
- FR-008: The system MUST let an authorized instructor or organization admin post an announcement to a course, which appears prominently in that course's discussion area to everyone with access to the course. [NEEDS CLARIFICATION: announcement targeting at launch — a single course's members, a defined cohort/role within a course, or a wider org-level audience?]
- FR-009: The system MUST raise a broadcast event whenever an announcement is posted (and, where applicable, when a member receives a new direct message), so that other parts of the platform can inform recipients without the discussions feature contacting them directly.
- FR-010: The system MUST validate and constrain all member-authored content (thread subjects, posts, replies, messages, announcements) — including length limits and rejection of malformed or unsafe content — before it is stored or shown to others, so that no member-supplied content can harm a reader.
- FR-011: The system MUST let authorized moderators (a course's instructor for that course's discussions, and organization admins) hide or remove a thread, post, reply, message, or announcement that violates policy, after which it is no longer shown to ordinary members.
- FR-012: The system MUST retain the original content of moderated (hidden/removed) items rather than destroying it, so the action can be reviewed, and MUST record who moderated what and when.
- FR-013: The system MUST let any member report a post, reply, message, or announcement they find objectionable, record the report, and surface reports to the responsible moderators. [NEEDS CLARIFICATION: abuse-handling policy beyond hide/remove — e.g. temporary muting of a member, edit windows, rate limits on posting.]
- FR-014: The system MUST let an author edit or delete their own post, reply, or message within the rules of the space, and MUST clearly indicate when an item has been edited or removed.
- FR-015: The system MUST ensure every thread, post, message, conversation, and announcement belongs to exactly one organization, and MUST never let a person read or act on conversation content belonging to another organization.
- FR-016: The system MUST present conversation content in a stable, paginated order and MUST let members retrieve older content in a course's threads and in their inbox without loading everything at once.
- FR-017: The system MUST record moderation actions and announcement broadcasts as sensitive actions so they can later be reviewed.

Key entities (plain-language business concepts, with key attributes/relationships):
- Discussion Thread: a conversation within a single course on a subject; belongs to one course and one organization; has an author, a subject, a creation time, and an ordered set of posts.
- Post (Reply): a single contribution to a thread; belongs to one thread; has an author, body content, a time, an edited/removed state, and a position in the thread's order.
- Conversation: a private direct-message exchange between two (or more) participants; belongs to one organization; has its participants, an ordered set of messages, and per-participant read state.
- Message: a single direct message within a conversation; has a sender, body content, a time, and an edited/removed state.
- Announcement: an authored broadcast posted by an instructor or admin to a course audience; belongs to one course and organization; appears in the course discussion area and triggers a broadcast event for downstream notification.
- Moderation Action: a recorded act of hiding, removing, or restoring a piece of conversation content by an authorized moderator, capturing who, what, when, and why; the original content is retained.
- Abuse Report: a member's flag that a piece of content is objectionable, capturing the reporter, the reported item, a reason, and its handling state.
- Participant Access: the rule, derived from course access and role, that determines who may read and contribute to a given thread or conversation.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: An enrolled learner can open a course's discussions and post a new thread in 3 steps or fewer.
- SC-002: 0 people without access to a course can read, list, or post in that course's discussions across the full test suite.
- SC-003: 0 people other than a conversation's participants (and authorized moderators under policy) can read its direct messages across the full test suite.
- SC-004: 0 cross-organization reads or actions on any thread, post, message, conversation, or announcement succeed across the full test suite.
- SC-005: 95% of post, reply, and message actions are saved and shown to the author within 2 seconds under normal load.
- SC-006: When an announcement is posted, exactly 1 broadcast event is raised for it, even if the post action is requested up to 5 times in quick succession.
- SC-007: A member's inbox unread count matches the actual number of unread conversations 100% of the time across the test suite, and a member can clear an unread conversation in no more than 1 action.
- SC-008: 100% of moderated (hidden/removed) items stop being shown to ordinary members while 100% of their original content remains retrievable for moderator review.
- SC-009: A course's discussion list and a member's inbox each return within 2 seconds for the most recent page even when the course has at least 1,000 posts or the inbox has at least 200 conversations.

Assumptions:
- Assumes feature 006 (tenancy & organizations) is already delivered (provides the organization that scopes all conversation content and the tenant context).
- Assumes feature 008 (auth, identity & authorization) is already delivered (provides member identity, roles, and the resource-scoped permission and ownership checks used for who may read/post/moderate and who may message whom).
- Assumes feature 011 (courses management) is already delivered (provides the course a discussion thread or announcement belongs to and the course-access relationship used for thread visibility).
- Assumes feature 021 (notifications) is already delivered and is the single owner of turning broadcast events into delivered notifications; this feature raises the announcement/new-message events and surfaces in-course content but does not itself send email/push/in-app notifications.
- Default assumption pending clarification: at launch, discussion threads are a flat course forum, direct messages are permitted between any two members of the same organization who share a course context, and announcements target a single course's members; moderation is limited to hide/remove plus report, with the owning instructor moderating their course and org admins moderating org-wide.
- Open questions are flagged inline as [NEEDS CLARIFICATION] for thread shape, direct-message scope, announcement targeting, and the abuse-handling policy beyond hide/remove.

Implements DISC; satisfies Articles XII, XVIII.

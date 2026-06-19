# 054 — Help, Support & Onboarding

## Intent

Lumen has no self-serve guidance surface. There is no help center, no way for a user to
ask for help and track the answer, no FAQ, and no contextual onboarding for a brand-new
learner. Today people are stuck the moment they hit a wall, and admins have no queue to
triage incoming problems. This slice closes that gap with a help/support/onboarding module
plus its learner-facing surface (in 030) and an admin support queue (in 031).

## Capabilities to build

- **Help center / knowledge base:** authored articles organized into categories, localized
  (English/Hindi), searchable by keyword, with a public-to-the-org reading surface. Only the
  published version is visible to readers; staff author and publish.
- **FAQ:** a curated, ordered list of common question/answer pairs surfaced prominently
  (a lightweight view over knowledge-base content or its own short-form list).
- **Support ticket submission:** any signed-in user can open a ticket (subject, description,
  category, optional attachment/context), see their own tickets and statuses, and reply on
  the thread.
- **Admin / support ticket queue:** support staff see the org's tickets in a queue, filter by
  status/category/assignee, assign a ticket to an agent, change status (new → open → pending
  → resolved → closed), and reply to the requester.
- **Contextual learner onboarding checklist:** a small set of first-run steps (e.g. complete
  profile, enroll in a course, open the first lesson) shown to new learners, each auto-checked
  as the underlying action happens, dismissible once done.
- **Feedback channel:** a lightweight "send feedback" entry distinct from a support ticket
  (suggestion/praise/complaint), routed to the same admin queue or its own list.
- **Ticket-update notifications:** when a ticket is replied to, assigned, or its status changes,
  the affected user receives a notification through the existing notification surface.

## Dependencies

- New backend module (`support`/`help`), surfaced in **030** (learner help center + ticket
  submission + onboarding checklist) and **031** (admin ticket queue).
- **021/033** notifications for ticket-update notifications (in-app today; email/push via 033).
- **010 users** for the requester/agent identities and roles.
- Tenant isolation, audit, i18n inherited from the constitution.

## Open questions

- Should the help center / FAQ be readable by signed-out visitors, or only signed-in org members?
- Can a learner attach a file to a ticket at launch, or text-only first?
- Are onboarding checklist steps a fixed platform default, or org-configurable?
- Does feedback go into the same ticket queue, or a separate read-only feedback list?
- SLA/first-response targets — tracked/visible now, or deferred?

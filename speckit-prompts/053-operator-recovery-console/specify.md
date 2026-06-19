# 053 — Operator Recovery Console

## Intent

The async and compliance machinery already parks failed work durably — but there is
no human way to act on it. When the outbox dispatcher exhausts retries it routes the
event to a dead-letter holding (003) with `last_error` retained, never silently
dropped and never auto-purged — yet nothing lets an operator inspect or replay it.
When a webhook delivery exhausts its retry budget it is parked (028 FR-004), and 028
explicitly defers re-send of a parked delivery as a follow-up. Export and erasure
jobs that fail past their retry budget are diverted to a dead-letter path for
"operator attention" (037 FR-007) — but no operator surface exists to give that
attention. And the legal hold that blocks erasure (037 FR-010, the concept 026 noted
as absent) needs a place to be placed and released. This slice builds the single
operator recovery console that closes all of these "parked, now what?" gaps.

## Capabilities to build

- **Inspect & replay dead-lettered outbox events / jobs**: list parked entries with
  their last error, attempt count, age, and originating event; requeue a single entry
  or a selected set back into normal processing; replay must be idempotent so a
  requeued event is acted on effectively once.
- **Re-send parked webhook deliveries**: list dead-lettered (parked) outbound webhook
  deliveries per destination with their last error; trigger a re-send of one or many;
  re-send carries the original signed payload and event reference so partners can
  still de-duplicate.
- **Manage async export / erasure jobs**: view each data-subject export/erasure
  request's state (in progress, complete, held, dead-lettered), and retry a
  dead-lettered request so it resumes safely and completes exactly once.
- **Place / release legal hold**: an authorized party places a hold on a subject
  (blocking erasure) and later releases it, letting any suspended erasure proceed.
- **Audit everything**: every replay, re-send, retry, hold placement and release is a
  sensitive action recorded in the tamper-evident history, attributed to the operator.
- **Operator UI in admin**: surfaced as new areas within the existing admin console
  (031), role-gated, organization-scoped, with clear empty/loading/error states.

## Dependencies

- Extends 003 (jobs/events) — the dead-letter holding exists with retained errors but
  has **no replay/requeue tooling**; this adds it.
- Extends 028 (webhooks) — durable parked-delivery records exist; **re-send was
  deferred**; this delivers it.
- Extends 026/037 — export/erasure dead-letter path and the legal hold concept; this
  gives operators the surface to manage holds and retry parked requests.
- Surfaced in 031 (admin console) as new role-gated areas. Relies on 006 tenancy,
  008 authz, 025 audit.

## Open questions

- Who may operate recovery — any org admin, or a narrower platform-operator role?
- Bulk-replay safety ceiling: max entries per single requeue/re-send action, and
  whether re-driving is rate-limited to protect downstream partners.
- Whether replaying an outbox entry whose originating record no longer exists is
  refused, skipped, or discarded-with-reason.
- Whether dead-letter entries are ever auto-aged-out, or retained until an operator
  resolves each one.

# Quickstart — Collaboration (050)

A comment → mention → follow → react walkthrough against a running sync-server. All routes use the
`{ data, meta }` envelope under `/v1`; dev auth via `x-account-id` / `x-workspace-id` / `x-role`.

```bash
WS=<workspace-uuid>; H=(-H "x-account-id: alice" -H "x-workspace-id: $WS" -H "x-role: member")
# 1. Create a task to discuss.
TASK=$(curl -s "${H[@]}" -H 'content-type: application/json' \
  -d '{"type":"Task","properties":{"title":"Ship it"}}' localhost:8080/v1/nodes | jq -r .data.id)

# 2. Comment on it, @mentioning bob (a workspace member). unresolvedMentions is in meta.
curl -s "${H[@]}" -H 'content-type: application/json' \
  -d '{"body":"hey @bob take a look"}' localhost:8080/v1/nodes/$TASK/comments

# 3. List the node's comments (chronological).
curl -s "${H[@]}" localhost:8080/v1/nodes/$TASK/comments

# 4. Bob's mentions inbox (everything I'm mentioned in) — run as bob.
curl -s -H "x-account-id: bob" -H "x-workspace-id: $WS" -H "x-role: member" localhost:8080/v1/mentions/inbox

# 5. Follow the task (idempotent) + list subscriptions.
curl -s "${H[@]}" -X POST localhost:8080/v1/nodes/$TASK/follow
curl -s "${H[@]}" localhost:8080/v1/subscriptions

# 6. React, then view grouped reactions.
curl -s "${H[@]}" -H 'content-type: application/json' -d '{"emoji":"👍"}' localhost:8080/v1/nodes/$TASK/reactions
curl -s "${H[@]}" localhost:8080/v1/nodes/$TASK/reactions
```

Mention/follow activity enqueues durable, deduped events into `notification_outbox` (drained by Epic
051). Self-actions are never self-notified; a mention of a member who cannot read the node is suppressed
(and audited). Over-limit bursts return a machine-readable 429, never a 500.

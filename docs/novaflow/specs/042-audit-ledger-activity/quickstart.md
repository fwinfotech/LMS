# Quickstart: Audit Ledger Wiring, Activity Feed & Trust Page

Drive every mutation, read the ledger, and re-derive the head-hash. Assumes the sync-server is running
(see the `run-app` skill) with dev headers enabled. `WS` = a workspace id; admin headers shown.

```bash
ADMIN='-H x-account-id:admin -H x-workspace-id:'$WS' -H x-role:org_admin'
MEMBER='-H x-account-id:alice -H x-workspace-id:'$WS' -H x-role:member'

# 1. Drive each mutating route (each appends exactly one audit entry).
NID=$(curl -s $MEMBER -H content-type:application/json \
  -d '{"type":"Task","properties":{"title":"Ship"}}' :3100/v1/nodes | jq -r .data.id)
curl -s $MEMBER -H content-type:application/json -X PATCH \
  -d '{"properties":{"status":"done"}}' :3100/v1/nodes/$NID
BID=$(curl -s $MEMBER -H content-type:application/json \
  -d '{"type":"Task","properties":{"title":"B"}}' :3100/v1/nodes | jq -r .data.id)
curl -s $MEMBER -H content-type:application/json \
  -d "{\"from\":\"$NID\",\"to\":\"$BID\",\"type\":\"depends_on\"}" :3100/v1/edges
curl -s $MEMBER -X DELETE :3100/v1/nodes/$BID
# a doc op commit + restore append doc.op.committed / doc.restored entries

# 2. Read the ledger (admin only).
curl -s $ADMIN ':3100/v1/audit?limit=50' | jq '.data | length, .[].action'
curl -s $ADMIN ':3100/v1/audit?action=node.deleted' | jq '.data[].target'

# 3. The activity feed (any member) merges audit + CRDT ops, newest first.
curl -s $MEMBER ':3100/v1/activity' | jq '.data[] | {action, description, deepLink}'

# 4. Trust page surfaces.
curl -s $ADMIN :3100/v1/audit/head   | jq .data   # { headHash, count }
curl -s $ADMIN :3100/v1/audit/verify | jq .data   # { ok: true }
```

**Independent verifiability (FR-020)**: export the entry list from `GET /v1/audit`, recompute the
chain with the documented `computeHash(prevHash, entry)` over `(prevHash, workspaceId, actorId, action,
target, payload, created)`, and confirm the final hash equals `head.headHash`.

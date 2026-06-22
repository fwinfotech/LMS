# Quickstart: Fine-Grained Authorization (056)

Grant a node → preview → revoke, via `curl` against the running sync-server. This is the manual
validation gate for the epic.

## Prereqs

```bash
# Start the sync-server (dev headers ON in non-production), e.g.:
export TEST_DATABASE_URL="postgresql://localhost:5432/novaflow"   # or DATABASE_URL for the real server
pnpm --filter @novaflow/database db:push
pnpm --filter @novaflow/sync-server dev   # listens on http://localhost:3000 (adjust to your config)
```

Dev headers stand in for a resolved Principal (`x-account-id`, `x-workspace-id`, `x-role`). In
production these are ignored — the principal is resolved from a session/API key (Epic 041).

```bash
BASE=http://localhost:3000
WS=<a-workspace-uuid>        # SELECT id FROM workspaces LIMIT 1;
ADMIN=(-H "x-account-id: admin" -H "x-workspace-id: $WS" -H "x-role: org_admin")
```

## 1. Create a node (the creator is recorded)

```bash
NODE=$(curl -s "${ADMIN[@]}" -X POST "$BASE/v1/nodes" \
  -H 'content-type: application/json' \
  -d '{"type":"Task","properties":{"title":"Shared doc"}}' | jq -r .data.id)

# The creator is exposed on read (FR-002):
curl -s "${ADMIN[@]}" "$BASE/v1/nodes/$NODE" | jq '.data.createdBy'   # => "admin"
```

## 2. A non-creator member is refused (the ownership hole is closed, US1)

```bash
MEMBER=(-H "x-account-id: bob" -H "x-workspace-id: $WS" -H "x-role: member")
curl -s -o /dev/null -w '%{http_code}\n' "${MEMBER[@]}" -X PATCH "$BASE/v1/nodes/$NODE" \
  -H 'content-type: application/json' -d '{"properties":{"title":"hijacked"}}'   # => 403
```

## 3. Grant bob `write` on the node (US2)

`bob` must be a node in the workspace to be a grant subject. Create a Person node and use its id as
both the grant subject and bob's account id:

```bash
BOB=$(curl -s "${ADMIN[@]}" -X POST "$BASE/v1/nodes" \
  -H 'content-type: application/json' -d '{"type":"Person","properties":{"name":"Bob"}}' | jq -r .data.id)

GRANT=$(curl -s "${ADMIN[@]}" -X POST "$BASE/v1/nodes/$NODE/grants" \
  -H 'content-type: application/json' -H "idempotency-key: grant-1" \
  -d "{\"subject\":\"$BOB\",\"level\":\"write\"}" | jq -r .data.id)

BOBH=(-H "x-account-id: $BOB" -H "x-workspace-id: $WS" -H "x-role: member")
curl -s -o /dev/null -w '%{http_code}\n' "${BOBH[@]}" -X PATCH "$BASE/v1/nodes/$NODE" \
  -H 'content-type: application/json' -d '{"properties":{"title":"bob edits"}}'   # => 200
```

## 4. Preview / explain (US4)

```bash
# Admin previews bob's effective permission on the node — returns { level, explanation[] }:
curl -s "${ADMIN[@]}" "$BASE/v1/nodes/$NODE/effective-permission?subject=$BOB" | jq '.data'
# => { "level": "write", "explanation": [ { "kind": "direct-grant", "grantEdgeId": "...", ... } ] }
```

## 5. Revoke (US2)

```bash
curl -s -o /dev/null -w '%{http_code}\n' "${ADMIN[@]}" -X DELETE "$BASE/v1/nodes/$NODE/grants/$GRANT"  # => 204

# bob is forbidden again on the NEXT request (revocation timing):
curl -s -o /dev/null -w '%{http_code}\n' "${BOBH[@]}" -X PATCH "$BASE/v1/nodes/$NODE" \
  -H 'content-type: application/json' -d '{"properties":{"title":"after revoke"}}'   # => 403
```

## What this proves

- created_by is recorded + exposed; non-creator members can't modify (US1).
- A grant edge unlocks exactly that node for exactly that subject; revoke removes it (US2).
- The preview agrees with enforcement and cites the cause (US4, AUTHZ-TRUST-SPINE).
- No-escalation, workspace isolation, idempotency, and audit hold at the route boundary.

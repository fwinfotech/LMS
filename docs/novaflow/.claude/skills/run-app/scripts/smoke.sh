#!/usr/bin/env bash
# Drive the running NovaFlow sync-server end-to-end over a real socket.
# Usage: bash smoke.sh [BASE_URL]   (default http://localhost:3100)
set -uo pipefail

B="${1:-http://localhost:3100}"
CRDT_DIST="/Users/fwinfotech/NovaFlow/packages/crdt/dist/index.js"
GEN_OPS="$(dirname "$0")/gen-ops.mjs"

ACC="11111111-1111-1111-1111-111111111111"
WS_A="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
WS_B="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
DOC="cccccccc-cccc-cccc-cccc-cccccccccccc"

A=(-H "x-account-id: $ACC" -H "x-workspace-id: $WS_A" -H "x-role: org_owner")
BWS=(-H "x-account-id: $ACC" -H "x-workspace-id: $WS_B" -H "x-role: org_owner")
GUEST=(-H "x-account-id: $ACC" -H "x-workspace-id: $WS_A" -H "x-role: guest")
J=(-H "content-type: application/json")
idof(){ sed -n 's/.*"id":"\([^"]*\)".*/\1/p'; }
line(){ printf '\n\033[1m== %s ==\033[0m\n' "$1"; }
decode(){ node -e "import('$CRDT_DIST').then(m=>{const d=m.createDoc();m.applyUpdate(d,new Uint8Array(Buffer.from(process.argv[1],'base64')));console.log(JSON.stringify(m.text(d).toString()))})" "$1"; }

line "health";          curl -s "$B/v1/health"; echo

line "create Task";     N1=$(curl -s -X POST "$B/v1/nodes" "${A[@]}" "${J[@]}" -d '{"type":"Task","properties":{"title":"Ship NovaFlow","status":"in_progress","estimate":5,"priority":"high"}}'); echo "$N1"; ID1=$(echo "$N1" | idof)
line "get Task";        curl -s "$B/v1/nodes/$ID1" "${A[@]}"; echo
line "patch -> done";   curl -s -X PATCH "$B/v1/nodes/$ID1" "${A[@]}" "${J[@]}" -d '{"properties":{"status":"done"}}'; echo
line "create Epic";     N2=$(curl -s -X POST "$B/v1/nodes" "${A[@]}" "${J[@]}" -d '{"type":"Epic","properties":{"title":"Q3 Launch"}}'); ID2=$(echo "$N2" | idof); echo "$N2"
line "edge depends_on"; curl -s -X POST "$B/v1/edges" "${A[@]}" "${J[@]}" -d "{\"from\":\"$ID1\",\"to\":\"$ID2\",\"type\":\"depends_on\"}"; echo
line "impact of Epic";  curl -s "$B/v1/nodes/$ID2/impact" "${A[@]}"; echo

line "NovaQL filter";   curl -s -X POST "$B/v1/query" "${A[@]}" "${J[@]}" -d '{"query":"tasks(filter: {status: \"done\"})"}'; echo
line "NovaQL traverse"; curl -s -X POST "$B/v1/query" "${A[@]}" "${J[@]}" -d '{"query":"tasks ->depends_on-> epics"}'; echo
line "NovaQL aggregate";curl -s -X POST "$B/v1/query" "${A[@]}" "${J[@]}" -d '{"query":"tasks aggregate: count by status"}'; echo

line "AUTHZ: no headers -> 401";  curl -s -o /dev/null -w '%{http_code}\n' -X POST "$B/v1/nodes" "${J[@]}" -d '{"type":"Task","properties":{"title":"x"}}'
line "AUTHZ: guest create -> 403";curl -s -o /dev/null -w '%{http_code}\n' -X POST "$B/v1/nodes" "${GUEST[@]}" "${J[@]}" -d '{"type":"Task","properties":{"title":"x"}}'
line "ISOLATION: B reads A -> 404";curl -s -o /dev/null -w '%{http_code}\n' "$B/v1/nodes/$ID1" "${BWS[@]}"
line "NEVER-500: bad query -> 422"; curl -s -o /dev/null -w '%{http_code}\n' -X POST "$B/v1/query" "${A[@]}" "${J[@]}" -d '{"query":"tasks(filter: {status: })"}'

line "IDEMPOTENCY: replay same key -> same id"
KEY="smoke-$ID1"
R1=$(curl -s -X POST "$B/v1/nodes" "${A[@]}" "${J[@]}" -H "Idempotency-Key: $KEY" -d '{"type":"Task","properties":{"title":"idem"}}' | idof)
R2=$(curl -s -X POST "$B/v1/nodes" "${A[@]}" "${J[@]}" -H "Idempotency-Key: $KEY" -d '{"type":"Task","properties":{"title":"idem"}}' | idof)
[ -n "$R1" ] && [ "$R1" = "$R2" ] && echo "PASS exactly-once ($R1)" || echo "FAIL ($R1 vs $R2)"

line "CRDT co-edit + time-travel"
OPS=$(node "$GEN_OPS" 2>/dev/null)
for k in op1 op2 op3; do
  OP=$(echo "$OPS" | sed -n "s/.*\"$k\":\"\([^\"]*\)\".*/\1/p")
  curl -s -o /dev/null -X POST "$B/v1/docs/$DOC/ops" "${A[@]}" "${J[@]}" -d "{\"op\":\"$OP\",\"clientId\":\"alice\"}"
done
STATE=$(curl -s "$B/v1/docs/$DOC" "${A[@]}" | sed -n 's/.*"state":"\([^"]*\)".*/\1/p')
echo "doc now      => $(decode "$STATE")"
S2=$(curl -s "$B/v1/docs/$DOC/at/2" "${A[@]}" | sed -n 's/.*"state":"\([^"]*\)".*/\1/p')
echo "doc @ v2     => $(decode "$S2")"
curl -s -o /dev/null -X POST "$B/v1/docs/$DOC/restore" "${A[@]}" "${J[@]}" -d '{"version":2,"clientId":"alice"}'
echo "history versions: $(curl -s "$B/v1/docs/$DOC/history" "${A[@]}" | grep -o '"serverSeq"' | wc -l | tr -d ' ')"

echo; echo "done."

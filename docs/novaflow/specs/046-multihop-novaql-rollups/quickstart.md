# Quickstart: Multi-hop NovaQL & Roll-ups (046)

End-to-end walkthrough: seed a small graph, then exercise the multi-hop `POST /v1/query` surface and
all three roll-up read routes. Uses the dev-header auth (`x-account-id` / `x-workspace-id`).

## 0. Boot

```bash
export PATH="/Applications/Postgres.app/Contents/Versions/latest/bin:$PATH"
export TEST_DATABASE_URL="postgresql://fwinfotech@localhost:5432/novaflow_test"
pnpm --filter @novaflow/database db:push
pnpm --filter @novaflow/sync-server dev   # serves on http://localhost:3100
```

Pick a workspace id (create one if needed) and export it:

```bash
WS=$(psql "$TEST_DATABASE_URL" -tAc "INSERT INTO workspaces(name) VALUES('demo') RETURNING id")
H=(-H "x-account-id: dev" -H "x-workspace-id: $WS" -H "content-type: application/json")
B=http://localhost:3100
```

## 1. Seed a graph

```bash
mk() { curl -s "${H[@]}" "$B/v1/nodes" -d "{\"type\":\"$1\",\"properties\":$2}" | jq -r .data.id; }
ln() { curl -s "${H[@]}" "$B/v1/edges" -d "{\"from\":\"$1\",\"to\":\"$2\",\"type\":\"$3\"}" >/dev/null; }

GOAL=$(mk Goal '{"title":"Ship v2"}')
T1=$(mk Task '{"title":"a","status":"done","estimate":3}')
T2=$(mk Task '{"title":"b","status":"open","estimate":5}')
ln "$T1" "$GOAL" part_of
ln "$T2" "$GOAL" part_of

PERSON=$(mk Person '{"name":"Avery"}')
ln "$T1" "$PERSON" assigned_to
ln "$T2" "$PERSON" assigned_to

SPRINT=$(mk Sprint '{"name":"S1","start":"2026-06-01T00:00:00.000Z","end":"2026-06-14T00:00:00.000Z"}')
ln "$T1" "$SPRINT" part_of
ln "$T2" "$SPRINT" part_of
```

## 2. Multi-hop NovaQL over POST /v1/query

Recursive reverse traversal + traverse-then-aggregate (the primitive, US1):

```bash
# every transitive child of the goal (recursive reverse part_of)
curl -s "${H[@]}" "$B/v1/query" \
  -d "{\"query\":\"goals(filter:{id:\\\"$GOAL\\\"}) <-part_of*<- tasks\"}" | jq '.data.nodes | length'   # 2

# sum the estimate assigned to the person (reverse assigned_to then sum)
curl -s "${H[@]}" "$B/v1/query" \
  -d "{\"query\":\"people(filter:{id:\\\"$PERSON\\\"}) <-assigned_to<- tasks aggregate: sum estimate\"}" \
  | jq '.data.rows[0].sum'   # 8
```

Syntax: `->edge->` forward, `<-edge<-` reverse, `*` recursive, `depth(n)` bounds it. Default max
depth is **32**; over-depth / malformed queries return a typed code (never a 500).

## 3. Roll-up routes

```bash
# Derived Goal progress (1 of 2 leaves done → 0.5) with explainability
curl -s "${H[@]}" "$B/v1/goals/$GOAL/progress" | jq '.data'

# Workload board (per person: summed estimate + item count, sorted by total)
curl -s "${H[@]}" "$B/v1/workload" | jq '.data.rows'

# Sprint summary / forecast
curl -s "${H[@]}" "$B/v1/sprints/$SPRINT?view=summary"  | jq '.data'
curl -s "${H[@]}" "$B/v1/sprints/$SPRINT?view=forecast" | jq '.data'
```

All roll-ups are read-only computations: they never overwrite stored `Goal.progress` or any node, and
never reach a node in another workspace.

# Quickstart: Productivity — Time-Tracking, WIP, Celebrations

Headers for all calls: `x-account-id`, `x-workspace-id`, `x-role` (dev stand-in).

```bash
# 1. Create a task
curl -XPOST $API/v1/nodes -H "$H" -d '{"type":"Task","properties":{"title":"Write report","status":"in_progress"}}'
# 2. Log a manual TimeEntry (or stop a focus session — same node)
curl -XPOST $API/v1/nodes -H "$H" -H 'Idempotency-Key: te-1' \
  -d '{"type":"TimeEntry","properties":{"startedAt":"2026-06-20T09:00:00Z","endedAt":"2026-06-20T09:25:00Z","durationSeconds":1500,"source":"manual"}}'
# 3. Link it to the task
curl -XPOST $API/v1/edges -H "$H" -d '{"type":"tracked_for","from":"<teId>","to":"<taskId>"}'
# 4. Replay step 2 with the SAME Idempotency-Key → still exactly one TimeEntry node
# 5. Bad input: endedAt < startedAt → 422 VALIDATION_FAILED (reason time_entry.end_before_start), never 500
# 6. WIP: configure a limit, then 4 owned in_progress tasks trips a warning in My Day
curl -XPUT $API/v1/wip-limits -H "$H" -d '{"wipLimits":{"in_progress":3}}'
# 7. Throughput (epic 048): real completed-per-period series
curl "$API/v1/analytics/throughput?period=day&window=7" -H "$H"
```

In the web app: My Day shows a WIP over-limit warning and a single dismissible celebration on a genuine
open→done transition; the Focus timer persists each stopped session as a durable TimeEntry.

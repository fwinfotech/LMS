# Contract — Error envelope & semantics (038)

All errors use the repo's standard `AppException` envelope (`{ statusCode, code, message }`); clients branch on `code`. Below are the codes this feature raises, with the trigger and the source.

| Code | HTTP | Trigger | Source |
| --- | --- | --- | --- |
| `ENGAGEMENT_NOT_PERMITTED` | 403 | A non-host caller attempted a host action (open/close a poll, answer/dismiss a question). Records `engagement.action_denied` before throwing (FR-001). | `engagement.service.ts` `notPermitted()` |
| `ALREADY_VOTED` | 409 | A second `PollVote` by the same resolved identity on a poll — caught `P2002` on `@@unique(pollId, voterResolvedIdentityKey)` (FR-002). | `engagement.service.ts` `alreadyVoted()` |
| `POLL_NOT_OPEN` | 409 | A vote on a non-OPEN poll, or a close whose CAS matched 0 rows (FR-003). | `engagement.service.ts` `pollNotOpen()` |
| `ALREADY_UPVOTED` | 409 | A duplicate `QaUpvote` by the same identity — caught `P2002` on `@@unique(qaQuestionId, voterResolvedIdentityKey)` (FR-005). | `engagement.service.ts` `alreadyUpvoted()` |
| `QUESTION_NOT_OPEN` | 409 | An answer/dismiss whose CAS matched 0 rows (already answered/dismissed) (FR-005). | `engagement.service.ts` `questionNotOpen()` |
| `REACTION_RATE_LIMITED` | 429 | Per-identity reaction rate limit exceeded inside the current window (FR-006). | `reaction.service.ts` `rateLimited()` |
| `NOT_FOUND` | 404 | Token `meetingId`/org ≠ path; no live `MediaSession`; unknown/foreign poll/question; cross-poll `pollOptionId`; cross-org / non-own meeting on the staff read (FR-007 — indistinguishable from nonexistent). | `notFound()` (both services + admin service) |
| `VALIDATION_FAILED` | 400 | A request body/param failed the global `ValidationPipe` (bad enum, missing field, option count out of 2..10, length bounds). | global `ValidationPipe` |
| `PERMISSION_DENIED` | 403 | The staff read by an actor without `engagement:manage` (Participant/Assistant/Auditor). | `PermissionsGuard` (RBAC) |

## Semantics

- **404 over 403 for tenant/own-scope (Article VII).** A cross-org or non-own resource is **404**, never 403 — its existence is not disclosed. This holds on both the live path (token org/meeting mismatch) and the staff read (`@OrgScoped` + Host own-scope).
- **409 over silent coercion (Article XII).** An invalid lifecycle transition (vote on a closed poll, answer an already-answered question, re-close) is an explicit **409**, never silently re-applied — the per-row CAS `count !== 1` is the detector.
- **403 + audited denial (FR-001).** A host-action denial records `engagement.action_denied` (with `attemptedAction` + `reason: 'not_permitted'`, never content) before the 403, so refusals are on the 009 timeline. RBAC denials on the staff read record the standard `access.denied` via the guard.

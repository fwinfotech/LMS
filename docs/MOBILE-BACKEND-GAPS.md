<!-- Generated 2026-07-01 by the mobile-backend-gap-audit workflow (15 agents). Source of truth for the overnight backend-gap build. -->

# Lumen Mobile — Backend Gaps (from the design import)

> **Historical note.** Written while this repository also contained the VideoMeet (conferencing) and
> NovaFlow (workspace) products. Both were removed before the open-source release; findings about them
> no longer apply.

## Summary

Across 85 verified design-vs-API findings, **58 are backend gaps** (the API genuinely lacks a field or endpoint the design needs) and **27 are mobile-wiring gaps** (the endpoint already exists and is in the contract; the screen renders a placeholder). Of the 58 backend gaps, **24 are unambiguous** (a missing field/endpoint with one obvious shape) and **34 carry a product/data-model decision** (instructor PII exposure, pass marks, attempt timers, reminder/passcode/short-code models, the discussion "question" taxonomy, identity unification for the Workspace realm). The genuinely missing backend surfaces concentrate in: a **learner-facing LMS notification controller** (service logic exists, no HTTP route), **learner-safe read models for course/program/instructor/certificate metadata** (titles, counts, durations, prices, instructor names that today live only on owner-gated or PII-free indexes), **assessment learner-state** (pass marks, per-learner status, attempt timers, answer review), and **cross-session meeting/recording/attendance feeds**. Everything in Meetings (VideoMeet) and Workspace (NovaFlow) that looks "missing" is overwhelmingly contract-exposure + auth-realm wiring, not new backend logic.

| Kind | high | medium | low | Total |
|---|---|---|---|---|
| **backend** | 11 | 31 | 16 | **58** |
| **mobile_wiring** | 7 | 11 | 9 | **27** |
| **Total** | **18** | **42** | **25** | **85** |

Backend split: 24 need no product decision (roadmap-eligible), 34 need a product/data-model decision.

---

## Genuine backend gaps

### Learn

| Screen | Feature | What's missing | Recommendation | Sev | Eff | Prod? |
|---|---|---|---|---|---|---|
| Home #3 | Course title per enrollment | `EnrollmentView` has no title; `/courses/{id}` is owner-gated | Add `courseTitle`,`slug` to `EnrollmentView` on `GET /me/enrollments` | med | S | No |
| Home #3 | Per-course progress | No progress on enrollments; only per-course `/progress` (N+1) | Add `progress {completed,total,percentage}` to enrollment rows, or `GET /me/progress` batch | med | M | No |
| Home #3 | Hero resume label | `CourseProgress` has no resume pointer; no playhead persisted | Add `resume`/`nextLessonId` (+lesson/section titles) to course progress | low | M | Yes |
| Catalog #4 | Instructor name+avatar | `SearchableCourse` is PII-free; no learner-safe owner→name resolver | Index `instructorName` (+avatar/initial) on catalog item | med | M | Yes |
| Catalog #4 | Lesson count + duration | No `lessonCount`/duration on catalog item | Add `lessonCount`,`totalDurationMinutes` (denormalized at index) | med | M | No |
| Catalog #4 | Enrolled count | No enrollment-count aggregate | Add `enrolledCount` (denormalized/periodic) | low | M | Yes |
| Course detail #5 | Instructor block | `CourseView` carries only `ownerId`; no learner-safe profile resolve | Embed `instructor {name,headline,avatarUrl}` on learner course read model, or public ownerId→profile GET | med | M | Yes |
| Course detail #5 | "What you'll learn" | No `learningOutcomes` field (free-form metadata only) | Add `learningOutcomes: string[]` to course + learner read model | med | M | Yes |
| Course detail #5 | Pre-enroll outline w/ counts | Rich curriculum exists but is owner/admin-gated (403 pre-enroll) | Add public pre-enroll curriculum preview (section titles + lessonCount + duration; lesson titles, no content) | med | M | Yes |
| Course detail #5 | Header meta + level | No `lessonCount`/duration/`level` on `CourseView` | Surface `lessonCount`,`totalDurationMinutes`,`level` on learner course read model | low | M | No |
| Course detail #5 | Price display | `CourseView` has `accessRequirement` but no price; `priceMinor` only on catalog | Add `priceMinor`+`currency` to learner course read model | med | S | No |
| Player #6 | Video playback | Signed media exists (`GET /media/{id}/download`); no playhead persistence | Wire to signed URL; optionally add per-lesson playhead for resume | med | L | Yes |
| Player #6 | Now-playing breadcrumb | `/learn` curriculum sufficient client-side; no API "current lesson" | Track current lesson client-side; optional current-lesson pointer in progress | low | M | Yes |
| Player #6 | Resources tab | File blocks exist in learn payload; no resources-listing endpoint | Derive from `kind='file'` blocks, or add resources endpoint; repoint tab off AssessmentList | low | M | Yes |
| Program detail #7 | Program header meta | No learner-facing `GET /programs/{id}` read endpoint | Add `GET /programs/{id}` → `{title,description,type,totalCourses,totalDurationMinutes,certificateOnCompletion}` | high | M | No |
| Program detail #7 | Per-course path items | `ProgramProgress` is aggregate-only; no per-course array | Return `courses[] {courseId,title,position,required,status,completedLessons,totalLessons,lockReason}` | high | L | No |
| Program detail #7 | Continue CTA names course | `nextCourseId` exists; no next-course title | Include next-course title via program `courses[]` | low | S | No |
| Certificates #8 | Per-course cert cards | `/me/certificates` view has no course title | Add `courseTitle` to `GET /me/certificates`; switch mobile screen to course-level | high | M | Yes |
| Certificates #8 | Download PDF | No downloadable artifact route/field | Add `GET /certificates/{id}/document` → signed PDF URL/file | med | L | No |
| Certificates #8 | Share verify link | `verify?serial=` exists; no canonical `verifyUrl` field | Return ready-made `verifyUrl` per certificate | low | S | No |
| Offline #9 | Downloaded lesson title | `offline-index` returns ids, no lesson title | Add `title` (+ course title) to offline-index response, or cache at download time | med | S | No |

### Assessments

| Screen | Feature | What's missing | Recommendation | Sev | Eff | Prod? |
|---|---|---|---|---|---|---|
| List #10 | Per-learner status badge | `listByCourse` returns no per-learner status; no passed/locked model | Add `latestAttempt {status,score,maxScore,passed}` / derived `learnerStatus`; `passed` needs pass mark; `locked` needs new gating model | high | L | Yes |
| List #10 | Type/kind label | No assessment-level `kind` (only per-question type) | Add `kind` (quiz\|assignment\|exam) to aggregate + list response | med | M | Yes |
| List #10 | Score + completion date | List omits score/date (exists on `/submissions/mine`) | Include best/last `score`,`submittedAt` (+`gradedAt`) in list via submissions join | med | M | No |
| List #10 | Attempts-allowed hint | `maxAttempts` omitted from list payload | Add `maxAttempts` (+`attemptsUsed` from `countAttempts`) to list | low | S | No |
| List #10 | Assignment draft state | No draft/autosave concept; no `draft` status | Add draft/answers-autosave endpoint + `draft` status, or drop the label | low | L | Yes |
| Take #11 | Live countdown timer | No server attempt-start/deadline; only `timeLimitMinutes` | Add `POST /assessments/{id}/attempts` → `startedAt`(+deadline) and `remainingSeconds` for authoritative countdown | med | L | Yes |
| Take #11 | MCQ + free-text rationale | Question is choices XOR free text; `AnswerEntry` has no rationale | Model explanation as separate question, or extend `AnswerEntry` with optional rationale | low | M | Yes |
| Result #12 | Pass/fail + threshold | No `passMark`; no `passed` flag | Add `passMark`/`passingScore` to aggregate + derived `passed` on submission view | high | M | Yes |
| Result #12 | Per-section breakdown | No section/category on questions; `autoScore` totals only | Add question sections + per-section aggregation at grade time → `sections:[{name,score,maxScore}]` | med | XL | Yes |
| Result #12 | Correct-answer count | View exposes points, not correct/total count | Add `correctCount`,`questionCount` to graded view (signal already transient in `scoreQuestion`) | low | M | Yes |
| Result #12 | Review answers | Take view withholds correct answers; no graded detail endpoint | Add `GET /submissions/{id}/review` → per-question `{prompt,yourResponse,correctResponse,correct,points}`, reveal-policy gated | med | L | Yes |

### Discussion

| Screen | Feature | What's missing | Recommendation | Sev | Eff | Prod? |
|---|---|---|---|---|---|---|
| Course discussion #13 | Thread author name+avatar | `ThreadSummary` has `authorId` only; `/users[/id]` admin-gated | Join `displayName`(+`avatarUrl`) into `listThreads`, or add learner-safe `GET /users/{id}/public-profile` (batch) | high | M | No |
| Course discussion #13 | Reply count badge | No `replyCount` on thread list; no count column | Add `replyCount` (denormalized column, or `COUNT(DiscussionPost)` groupBy in `listThreads`) | med | M | No |
| Course discussion #13 | Thread body excerpt | Root post is a separate row; `listThreads` never reads it | Include `bodyPreview` (truncated root post) in list read model | med | M | No |
| Course discussion #13 | "Questions" filter chip | `kind` is `thread`\|`announcement` only; no `question` | Add `question` to `kind` enum + surface in `ThreadSummary`, or drop the filter | med | M | Yes |
| Thread #14 | Post author name + role | `PostNode` has `authorId` only; no name/role | Enrich post-tree with author `{displayName,avatarUrl?,courseRole}` via UserProfile join, or batch public-profile lookup | high | M | No |
| Thread #14 | INSTRUCTOR badge | Author's role never computed (only viewer's) | Add `authorRole`/`isStaff` per post (compare `authorId` vs `course.ownerId`/org-admin) | med | M | No |
| Thread #14 | "Helpful" reaction + count | No reaction model/route for discussion posts | Add `PostReaction` model + `POST/DELETE /courses/{courseId}/posts/{postId}/reactions` + `helpfulCount` | med | L | Yes |

### Live sessions

| Screen | Feature | What's missing | Recommendation | Sev | Eff | Prod? |
|---|---|---|---|---|---|---|
| Detail #16 / List #15 | Host identity card | `SessionView` has no host; only `hostId` on record, `hostUrl` host-only | Add `host {id,displayName,title?,avatarUrl?}` resolved from `hostId` to both detail + list rows | high | M | Yes |
| List #15 | "42 watching" count | No learner-facing live participant count | Add `liveParticipantCount` on `SessionView` (joinState=open) or `GET /live-sessions/{id}/presence` from `leftAt IS NULL` ledger | med | M | Yes |
| List #15 | "Set reminder" action | No reminder opt-in route/field (reminders auto-fan-out) | Add `POST/DELETE /live-sessions/{id}/reminder` + `reminderSet` on view, or make button a passive "Reminder on" state | med | M | Yes |
| Detail #16 | Host role/title subtitle | No role/title field anywhere | Covered by adding `host.title`/`role` to `SessionView` host object | low | S | Yes |
| Detail #16 | "Add to calendar" (per session) | No per-session ICS (`/calendar/ics` is whole-feed, keyed by session id) | Add `GET /live-sessions/{id}/calendar.ics` (single VEVENT, reuse `CalendarService` stamp) | low | S | No |

### Meetings (VideoMeet)

| Screen | Feature | What's missing | Recommendation | Sev | Eff | Prod? |
|---|---|---|---|---|---|---|
| Home #17 / Detail #18 / Lobby #21 | Host display name | No resolved host name on live-session or conferencing DTOs | Add `host {accountId,displayName,avatarInitial}` to `SessionView` and/or `MeetingSummaryDto`/`MeetingDto` | med | M | No |
| Home #17 | "Join with code" | Join is opaque-token only; no short numeric code | Add short meeting-code → join-token resolve endpoint, or drop short-code join | med | M | Yes |
| Detail #18 | Agenda | No structured agenda field (only free-text `description`) | Reuse `description` for free-text agenda, or add `agenda: string[]` to meeting/session model | med | M | Yes |
| Detail #18 | Participants roster | No pre-meeting invitees/roster endpoint; attendance host-gated/opaque | Add roster endpoint `{count, members:[{displayName,avatarInitial}]}` (resolved names) | med | L | Yes |
| Detail #18 | Shareable join link | No stable learner share link (`joinUrl` only when open; conferencing url at issuance only) | Expose a stable share URL (live-session early `joinUrl` or conferencing join-link url) | med | M | Yes |
| Records #23 | Recordings list (cross-meeting) | Recording access is per-session, no title/date/size/duration; admin list is org-scoped | Add learner "my recordings" list (or extend per-session view with `title,date,sizeBytes,durationSeconds`) | high | L | Yes |
| Records #23 | My attendance log (cross-session) | Only per-session `/attendance/me`; no title/date/status, no cross-session list | Add `GET /me/attendance` → per-session `{title,date,attendedSeconds,expectedDurationMinutes,status}` | high | L | Yes |

### Workspace (NovaFlow)

| Screen | Feature | What's missing | Recommendation | Sev | Eff | Prod? |
|---|---|---|---|---|---|---|
| My Day #24 | Project label + color dot | No `Project` type (parent via `part_of`); no `color` on any node; no decorated task projection | (a) Denormalize `parentName` into My-Day projection or accept N+1 `part_of` lookups; (b) add color attribute to parent node or derive client-side from parent id | low | M | Yes |

### Account / Auth / Cross-cutting

| Screen | Feature | What's missing | Recommendation | Sev | Eff | Prod? |
|---|---|---|---|---|---|---|
| Home / all headers | LMS notification feed + unread | `NotificationsService` (listMine/unreadCount/markRead/markAllRead) + emitters exist; **no LMS HTTP controller** (only workspace one, different principal) | Add LMS controller: `GET /me/notifications`, `GET /me/notifications/unread-count`, `POST /me/notifications/{id}/read`, `POST /me/notifications/read-all` (JwtAuthGuard) | high | M | No |
| Consent #2 | Per-purpose description | `listMine` drops `description` (in scope at the mapping) | Add `description: p.description` to each `/consents/me` status item | med | S | No |
| Login #1 | Continue with SSO | Federation routes need a `providerId`; no public discovery by email/org | Add public `GET /auth/sso/discover?email=`/`?org=` → enabled `providerIds`+names | med | L | Yes |
| Profile #25 | Email + role under name | `/me/profile` `ProfileView` has no email/role (only on admin `MemberView`) | Add `email`,`role` to `/me/profile` `ProfileView` (decide if email is consent-gated) | low | S | Yes |
| Preferences | Notification toggles + language persist | Runtime DTO correct but **openapi.json is stale**: `UpdatePreferencesDto.properties=[]`, no `ProfileView`/`PreferencesView` response schemas | Regenerate `openapi.json` so DTO + `/me/profile`/`/me/preferences` response schemas emit; remove `as Record<string,never>` casts | med | S | No |
| Ticket detail | Reply author display name | Replies carry `authorId`/`authorRole` but no display name | Add author display name to each reply in `GET /support/tickets/{id}` (join authorId→account/member) | low | M | No |

---

## Mobile-wiring gaps (API exists, design uses placeholder)

These are **not backend work** — the endpoint exists and (unless noted) is in the mobile contract.

| Screen | Feature | Existing endpoint | Wire | Sev | Eff |
|---|---|---|---|---|---|
| Home #3 | Next live session preview | `GET /calendar` (first `live_session`) | Render card + Join via `/live-sessions/{id}/join` (instructor sub-label is a separate backend add) | med | M |
| Home #3 | Notification bell dot | `GET /notifications/unread-count` | Show dot when count>0, route to list | low | S |
| Home #3 | Certificates count | `GET /me/certificates` | Show `.length` on card | low | S |
| Catalog #4 | Search + facets + sort | `GET /catalog/courses` (`q,level,category,facets`), `/catalog/suggest` | Wire search→`?q=`, server filters, `facets=true`, drive count from total | high | M |
| Course discussion #13 | Relative timestamp | `createdAt` already returned/consumed | Client `timeAgo` helper | low | S |
| Course discussion #13 | New-thread FAB | `POST /courses/{courseId}/threads` | Composer + `useCreateThread` mutation | med | M |
| Live sessions #15 | Watch recording | `GET /live-sessions/{id}/recording` | `mapRecording`+`useRecording`, gate on `available`, handle 403 consent | med | S |
| Live session detail #16 | Recording-available row | `GET /live-sessions/{id}/recording` | Render row only when `available`; reuse #15 hook | low | S |
| Meetings home #17 | Upcoming meetings list | `GET /calendar` (in contract) or conferencing list (needs contract add) | Pick surface; wire feed (host name is separate backend add) | high | M |
| Meeting detail #18 | Title/time range/room-open | `GET /live-sessions/{id}` via `useLiveSession` (hook exists) | Render real fields; derive range + map `joinState`→"Room open" | high | S |
| Meeting detail #18 / Prejoin #20 | Join meeting CTA | `POST /live-sessions/{id}/join` via `useJoinLiveSession` (hook exists) | Fetch join coordinate, show `recordingNotice`, hand off to fold | high | M |
| Create meeting #19 | Create meeting form | conferencing `POST .../meetings` (not in contract) or course `POST /courses/{courseId}/live-sessions` (in contract) | Pick surface; submit form (Idempotency-Key) | high | M |
| Create meeting #19 | Waiting-room / record / passcode toggles | conferencing `admissionPolicy`,`recordingDefault`; passcode `POST .../access/passcode` (Feature 028) — none in contract | Expose conferencing update+passcode routes in contract; wire (passcode is a separate post-create call) | med | L |
| Prejoin #20 | Device pickers + self-preview | n/a — native WebRTC `getUserMedia` | Native media layer, or hand off to conferencing fold | low | M |
| Lobby #21 | Waiting-for-host / admit | conferencing `/conferencing/lobby/arrivals` (register/poll/leave) — not in contract | Expose routes; wire register+poll; replace timer | med | L |
| In-call #22 / #22D | Live WebRTC room | conferencing `/conferencing/session/*` (recording/chat/etc.) — not in contract | Keep room in MeetingsFold; native InCall is placeholder | high | XL |
| In-call #22 | In-call chat + unread badge | conferencing `/conferencing/session/:meetingId/chat` (Feature 004) — not in contract | Keep in fold; if native, expose chat routes, derive unread client-side | low | M |
| Records #23 | Verify a certificate | `GET /certificates/verify` (in contract) | Wire card to verify flow, render result | med | S |
| My Day #24 | Task list (buckets) | `POST v1/query` (`tasks() sort: due`) — not in contract, behind `WorkspacePrincipalGuard` | Wire once identity unified; feed `toViewNodes→myDay` | high | L |
| My Day #24 | Today's schedule strip | `GET v1/schedule` (CPM planner, not agenda blocks) / LMS `/calendar` — ambiguous shape | Resolve product question first, then wire | med | M |
| My Day #24 | Add-a-task composer | `POST v1/nodes` (`type:Task`) — not in contract, workspace guard | Wire once realm reachable; refetch `v1/query` | med | M |
| My Day #24 | Complete a task | `PATCH v1/nodes/:id {properties:{status:'done'}}` — not in contract, workspace guard | Wire checkbox; surface `status` through `toViewNodes` | med | M |
| Login #1 | Forgot password | `POST /auth/forgot-password`, `/auth/reset-password` | Add forgot/reset screens | med | M |
| Login #1 | Create account | `POST /auth/register`, `/auth/verify-email` (needs X-Org-Id) | Add registration screen (confirm tenant story) | low | M |
| Login #1 | MFA challenge | `POST /auth/mfa/verify` (`@Public`); mobile already models `mfa` outcome | Add MFA screen, POST `{challengeToken,code}`, store session | med | M |
| Profile #25 | Avatar image | `/me/profile` returns `avatarUrl` (mapped) | Render `<Image>` with initial fallback | low | S |
| Support / Ticket list | Opened/updated date | `GET /support/tickets/mine` returns `openedAt` (mapped) | Render date on row | low | S |

---

## Needs a product/data-model decision

For each, the **safe reversible default** to assume meanwhile:

- **Hero resume label (Learn #3)** — default: static "Continue" with no lesson name; add resume pointer later (reversible: additive field).
- **Catalog instructor name/avatar (#4)** — index is intentionally PII-free. Default: omit instructor on cards. Reversible: gate behind a per-tenant "show instructor publicly" flag before indexing.
- **Catalog enrolled count (#4)** — default: hide count. Reversible: ship as denormalized aggregate, refresh interval tunable.
- **Course detail instructor block (#5)** — default: omit block (or show course owner org, not person). Reversible: learner-safe profile is additive.
- **"What you'll learn" outcomes (#5)** — default: hide section until authors populate `learningOutcomes`. Reversible: empty array renders nothing.
- **Pre-enroll curriculum outline (#5)** — default: show section titles only (no counts/durations) from existing public `CourseView.sections`. Reversible: enrich preview later.
- **Course player video + playhead (#6)** — default: play from signed URL with **client-only** resume; defer server playhead.
- **Now-playing / resume pointer (#6)** — default: client-side current-lesson tracking.
- **Resources tab (#6)** — default: derive client-side from `kind='file'` blocks; defer dedicated endpoint.
- **Per-course certificate cards (#8)** — default: keep program credentials; add `courseTitle` as additive field, switch screen when ready.
- **Assessment learner-status badge (#10)** — default: render `not_started`/`submitted`/`graded` from `/submissions/mine`; defer `passed`/`locked` (depend on pass mark + new gating model).
- **Assessment kind label (#10)** — default: drop the type label until `kind` is modeled (don't hardcode "Quiz").
- **Assignment draft state (#10)** — default: drop the "Draft saved" label (no draft concept). Reversible: add later only if save-as-you-go is a goal.
- **Attempt countdown timer (#11)** — default: client-side display of `timeLimitMinutes` (non-authoritative), no server expiry enforcement yet.
- **MCQ + free-text rationale (#11)** — default: model as a separate (ungraded) question. Reversible.
- **Pass/fail + threshold (#12)** — default: keep client `PASS_MARK=70` hardcode but flag it; do **not** show "Passing score is X%" until server-sourced.
- **Per-section score breakdown (#12)** — default: hide breakdown (XL effort; no data). Reversible.
- **Correct-answer count (#12)** — default: show points `score/maxScore` (current), relabel to avoid "correct" until captured.
- **Review answers (#12)** — default: hide the button until reveal policy decided.
- **Discussion "Questions" filter (#13)** — default: drop the Questions tab (it can never match today). Reversible: add `question` kind later.
- **"Helpful" reaction (#14)** — default: hide the reaction. Decide single-`helpful` vs multi-emoji before building `PostReaction`.
- **Live host card name/role/title (#16/#15)** — default: show host display name only (resolvable); leave role/title blank until a source field is decided.
- **Live "watching" count (#15)** — default: hide count; if shown, use a cached/approximate count to avoid per-poll cost.
- **Live "Set reminder" (#15)** — default: render passive "Reminder on" (matches current auto-on-enrollment behavior); add opt-in only if product wants it.
- **Live host role/title subtitle (#16)** — covered by host decision above; default placeholder (duration/joinState).
- **Meetings "Join with code" (#17)** — default: keep links-only; hide the code field until a short-code model is approved.
- **Meeting agenda (#18)** — default: reuse free-text `description` as agenda; defer structured `agenda[]`.
- **Meeting participants roster (#18)** — default: show sample/empty until "participants" is defined (invitees vs join-link holders).
- **Meeting share link (#18)** — default: copy the live-session `joinUrl` when open; no synthesized links.
- **Meetings home upcoming list (#17)** — default: keep delegating to MeetingsFold; don't ship native lists until the backing surface is chosen.
- **Create meeting (#19)** — default: course-scoped `POST /courses/{courseId}/live-sessions` with a course picker (already in contract); defer standalone conferencing meeting.
- **In-call native room + chat (#22)** — default: keep the live room in MeetingsFold; treat native InCall as a visual placeholder.
- **Lobby admission flow (#21)** — default: delegate lobby to the conferencing fold rather than exposing arrival routes natively.
- **Cross-session recordings list (#23)** — default: per-session playback only; defer the "my recordings" feed.
- **Cross-session attendance log (#23)** — default: per-session `/attendance/me` only; defer `GET /me/attendance`.
- **Workspace task project label + color (#24)** — default: label "Workspace", derive a stable color client-side from parent id; defer stored color.
- **Workspace "Today's schedule" (#24)** — highest ambiguity. Default: hide the strip until "schedule" is defined (planner output vs calendar events).
- **Login SSO discovery (#1)** — default: hide SSO button until a public discovery endpoint exists (no orgId available to unauth learner).
- **Create account / self-registration (#1)** — default: hide "Create account" until the self-serve tenant-selection story is decided (`register` needs an org id).
- **Profile email + role (#25)** — default: show name + phone only; decide whether email display is consent-gated before adding to `/me/profile`.

---

## Proposed backend roadmap

Ordered, dependency-aware, **smallest-safe-first**, covering **only the 24 backend gaps that need no product decision**. Product-decision gaps are excluded (see section above).

1. **220-openapi-prefs-regen** — Regenerate `openapi.json` so `UpdatePreferencesDto` properties and `ProfileView`/`PreferencesView` response schemas emit for `/me/profile` + `/me/preferences`. *Invariant:* generated client types match the runtime NestJS DTOs (no `Record<string,never>`); a round-trip PUT→GET preserves every preference field.

2. **221-consent-purpose-description** — Add `description: p.description` to each `/consents/me` status item. *Invariant:* `/consents/me` description equals the catalogue `/consent-purposes` description for the same purpose key.

3. **222-lms-notifications-controller** — Add LMS-domain controller exposing existing `NotificationsService`: `GET /me/notifications`, `GET /me/notifications/unread-count`, `POST /me/notifications/{id}/read`, `POST /me/notifications/read-all` (JwtAuthGuard). *Invariant:* a caller only ever sees notifications scoped to their own `tenantId`+`recipientId` (no cross-tenant/cross-user leakage), and `unread-count` equals the count of rows with `readAt IS NULL`.

4. **223-enrollment-course-title** — Add `courseTitle`,`slug` to `EnrollmentView` on `GET /me/enrollments`. *Invariant:* the inlined title equals the course's own title for every row, with zero per-row `/courses/{id}` fan-out and no owner-gating 403.

5. **224-certificate-course-title** — Add `courseTitle` to `GET /me/certificates`. *Invariant:* every certificate's `courseTitle` matches its `courseId`'s title.

6. **225-certificate-verify-url** — Return a canonical `verifyUrl` per certificate. *Invariant:* `GET /certificates/verify?serial=` with the serial embedded in `verifyUrl` resolves to the same certificate.

7. **226-offline-index-titles** — Add lesson `title` (+ course title) to the offline-index response. *Invariant:* titles are captured at index time so they render correctly offline (no live lookup required).

8. **227-livesession-host-name** *(name only; role/title excluded — product decision)* — Add resolved `host {accountId,displayName,avatarInitial}` to `SessionView` (and conferencing `MeetingSummaryDto`/`MeetingDto`) from `hostId`. *Invariant:* only non-PII display fields are exposed (no email/host-only `hostUrl`); learner view still omits the host join coordinate.

9. **228-livesession-ics** — Add `GET /live-sessions/{id}/calendar.ics` (single VEVENT, reuse `CalendarService` stamp). *Invariant:* the VEVENT `UID` and `DTSTART` match the same session's entry in the whole-feed `/calendar/ics`.

10. **229-discussion-thread-enrichment** — Add `authorName`(+`authorAvatarUrl?`), `replyCount`, `bodyPreview` to `listThreads` `ThreadSummary`. *Invariant:* author names resolve only for the course-eligible set (owner + active enrollments); `replyCount` equals `COUNT(DiscussionPost)` for the thread.

11. **230-discussion-post-author** — Enrich the post-tree read model with author `{displayName,avatarUrl?,courseRole,isStaff}` (reuse the UserProfile join; `isStaff` = `authorId` vs `course.ownerId`/org-admin). *Invariant:* `isStaff` reflects the **author's** role, not the viewer's; non-eligible viewers cannot resolve names of non-participants.

12. **231-catalog-counts-denorm** — Add `lessonCount`,`totalDurationMinutes` to the catalog item (denormalized at index). *Invariant:* indexed counts equal a fresh aggregate over the course's published lessons at index time (re-index on curriculum change).

13. **232-learner-course-read-model** — Add a learner-facing course read model surfacing `lessonCount`,`totalDurationMinutes`,`level`,`priceMinor`,`currency` (reuse enriched catalog item). *Invariant:* this learner endpoint is reachable **without** owner/admin entitlement (no `canManageResource` gate) and exposes no authoring-only fields.

14. **233-program-read-endpoint** — Add `GET /programs/{id}` → `{title,description,type,totalCourses,totalDurationMinutes,certificateOnCompletion}`. *Invariant:* readable by any enrolled/eligible learner; `totalCourses` equals the program's required+optional course count.

15. **234-program-courses-array** — Return `courses[] {courseId,title,position,required,status,completedLessons,totalLessons,lockReason}` (on `GET /programs/{id}` or progress) and surface the next-course title for the Continue CTA. *Invariant:* per-course `status` is derived from the caller's own progress and ordering, and `nextCourseId`'s title equals its entry in `courses[]`. *(Depends on 233.)*

16. **235-assessment-list-attempt-summary** — Add `maxAttempts`,`attemptsUsed`, and the caller's best/last `score`,`submittedAt`(+`gradedAt`) to `GET /courses/{courseId}/assessments` (submissions join). *Invariant:* the joined attempt data belongs only to the calling learner; the list result is identical to fanning out `/submissions/mine` per row. *(Excludes pass/locked status — product decision.)*

17. **236-certificate-pdf** — Add `GET /certificates/{id}/document` → signed PDF URL/file. *Invariant:* the document is served only to the certificate's owner (or a valid verify token) and the signed URL expires.

18. **237-support-reply-author-name** — Add author display name to each reply in `GET /support/tickets/{id}` (join `authorId`). *Invariant:* staff agent identity is shown per the support PII policy and never leaks beyond the ticket's requester/staff.

---

*Files referenced are paths within `apps/api/src`, `apps/mobile/src`, and `packages/` as cited in the verified evidence; this doc adds no new gaps beyond the input.*

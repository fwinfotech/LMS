# 034 — Course Completion Event (source prompt)

Create one authoritative course-completion signal so downstream features stop re-deriving completion
and drifting apart.

Feature 016 computes progress on read and emits only a per-lesson `LessonCompleted` event; it did not
persist a course-completed moment or emit a `CourseCompleted` event. Certificates (020), lesson/path
prerequisites (012), and gamification (024) each interpret "completed" on their own, and behavior when
lessons change after 100% is unspecified.

Deliver:

1. **Single event:** emit exactly one course-completed event the first time a learner's progress
   reaches 100% of a course's countable lessons, carrying learner, course, organization, and the
   completion moment, through the transactional outbox.
2. **Durable completion fact:** persist that the learner completed the course and when, as a one-time
   latch per learner+course, so it survives later content changes.
3. **Idempotent / exactly-once:** repeated lesson completions, re-reads, or event redelivery never
   produce a second event or a second record.
4. **Content-change policy:** adding/removing countable lessons after completion keeps the recorded
   completion and any issued certificate valid and does not re-emit; the on-read percentage may dip
   below 100. Default: no re-completion cycle this release.
5. **Single consumer source:** certificates (020), path gating (012), gamification (024), and
   notifications (021/033) consume this fact/event instead of re-deriving completion.
6. Preserve 016's existing lesson-completion recording and on-read progress.

Depends on 016 (progress) and 003 (outbox). Consumed by 020, 012, 024, 021/033.

Open question: do any institutions require re-completion after substantial new content is added?

# 033 — Notification Delivery & Producer Wiring (source prompt)

Activate the notification pathway that feature 021 left dormant.

021 shipped the in-app notification center plus a single in-process delivery surface, but no producer
calls it and only the in-app channel exists. Wire it up end to end:

1. **Outbox subscriber (sole event owner):** subscribe to the event outbox and turn the domain events
   the platform already emits into notifications — learner enrolled, grade available, certificate
   issued, deadline approaching, announcement posted, badge awarded — off the request path, exactly
   once per recipient per event.
2. **Multi-channel delivery:** add email and device push alongside in-app; each channel delivered and
   tracked independently; in-app creation never blocked by an external channel.
3. **Preferences:** per-recipient, per-category, per-channel preferences, with required service
   categories always on and optional categories mutable.
4. **Localized templates:** render title/body from a localized template in the recipient's language and
   timezone.
5. **Delivery tracking + retry:** per-channel status (queued/sent/delivered/failed/suppressed) with
   bounded retry on transient failure; permanent failures observable.
6. **Suppression + deliverability feedback:** suppression list for hard bounces/complaints; ingest
   provider bounce/complaint callbacks; never deliver to a suppressed address.
7. **Consent gating:** never deliver on a contact channel that lacks the required consent.
8. **Calendar reminders:** schedule deadline-approaching reminders from due dates so they notify ahead
   of time, honoring preferences.

Depends on 021 (surface), 003 (outbox/jobs), 007 (i18n), 009 (consent), 028 (provider adapters +
deliverability feedback), 032 (push tokens), and the producing features 015/019/020/022/023/024.

Open questions: which email/push provider(s); default reminder lead times; announcement audience
targeting (carried from 021 FR-014).

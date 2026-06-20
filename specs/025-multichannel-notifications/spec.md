## Feature 025 — Multichannel notifications (SMS + WhatsApp)

### Summary
Extend feature 016's channel-agnostic notification delivery with two new delivery channels — SMS and WhatsApp — behind no-live-send adapters (mirroring the email adapter), and capture a per-recipient mobile contact with explicit opt-in so reminders/notices can reach meeting participants who today are display-name-only. The exactly-once delivery ledger (NotificationLog) and dedupe primitive are extended to be channel-scoped.

### User scenarios
- US1 (Reach participants by SMS): An org admin captures a participant's mobile number + SMS opt-in. When a meeting reminder fires, the participant receives the reminder on SMS in addition to (or instead of) email, per the org's channel policy. Acceptance: an opted-in contact + a policy listing SMS for MEETING_REMINDER ⇒ an SMS NotificationLog row (channel=SMS) is recorded and the dev-outbox captured the body; no opt-in ⇒ email only, recorded.
- US2 (WhatsApp channel): Same as US1 for WhatsApp, with an independent opt-in. Acceptance: whatsappOptIn drives a channel=WHATSAPP row; SMS opt-in alone does NOT enable WhatsApp.
- US3 (Opt-in is consented + withdrawable): An admin can opt a contact out; subsequent sends on that channel are suppressed-with-reason (never silently dropped). Acceptance: opt-out sets optOutAt, writes notification.contact_opted_out, and the SMS leg records a SUPPRESSED/skip reason.
- US4 (Admin sees what was sent per channel): The existing delivery log shows channel=SMS/WHATSAPP rows alongside EMAIL, filterable by channel, never exposing the phone in clear. Acceptance: the log surface (already channel-aware) lists the new rows; the contact list masks the number.
- US5 (Exactly-once per channel): A re-fired tick / restart never double-sends on any channel, and email + SMS of the same notification are distinct, not deduped against each other.

### Functional requirements
- FR-001 Add SMS and WhatsApp as first-class NotificationChannel values; NotificationLog records the channel for every delivery (reuses the existing channel column + index).
- FR-002 EXACTLY-ONCE per (channel, dedupeKey): the dedupe key includes the channel; NotificationLog.dedupeKey stays globally unique.
- FR-003 SMS/WhatsApp delivery goes through a MessagingPort with a no-live-send dev outbox + an env-wired provider stub (no live sends in this feature — standing decision parity with email).
- FR-004 Capture a per-subject (account or guest) mobile contact (E.164) with per-channel opt-in, org-scoped, PII-minimized (contactRef = sha256(e164) truncated) at the contact/admin/audit/log boundaries; the raw number is stored only to route the send and never logged or audited in clear.
- FR-005 Channel selection is server-authoritative: a per-org channel policy maps notification kinds → channels with EMAIL as the safe default; SMS/WhatsApp fire only when the org master switch is on AND an opted-in contact exists, else the channel is recorded-as-skipped (never silent).
- FR-006 Opt-in and opt-out are trust-relevant state changes recorded via notification.contact_opted_in / notification.contact_opted_out; SMS/WhatsApp SENDS reuse notification.sent/suppressed/bounced with the channel in the payload.
- FR-007 Admin surfaces (contact capture/withdraw, channel policy) require notification:manage (Owner/Admin, MFA-gated); reads require notification:read. Tenant-scoped + default-deny.
- FR-008 Provider delivery/bounce webhooks reconcile SMS/WhatsApp rows by providerMessageId via the existing webhook path, unchanged.
- FR-009 i18n: SMS/WhatsApp bodies render from the same kind/state/locale templates (en + hi); no subject for SMS/WhatsApp (body-only).

### Out of scope (follow-ups, not dropped)
- India DLT / WhatsApp Business template registration + sender-ID compliance (required before any LIVE send).
- Live Twilio/Gupshup transport wiring (the stub stays no-live-send).
- Recipient self-service opt-in (a public link / apps/web UI) — capture is admin-only in this slice.
- Per-channel retry/backoff durability (BullMQ V2).
- apps/admin + apps/web UI for the contact + policy surfaces (API-first this slice).

### Non-functional / invariants
- Tenant isolation (Article VII): every contact/policy/log row carries organizationId; every query scoped.
- DPDP (Article I): opt-in default OFF; opt-out honored; phone PII-minimized at boundaries; erasedAt present for the 020 erasure hook.
- Server-authoritative + idempotent (Article X): channel fan-out reuses the 002 sweeper + the channel-scoped unique dedupe key.
- Audit completeness (Article XIV): no unaudited trust-relevant state change.
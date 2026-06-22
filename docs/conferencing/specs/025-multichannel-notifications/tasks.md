## Tasks — 025-multichannel-notifications (layer-ordered)

### Schema + shared (land first)
- [ ] T001 schema.prisma: add WHATSAPP to NotificationChannel enum; add RecipientContact + OrgChannelPolicy models + Organization back-relations. Run pnpm --filter @repo/database migrate:dev -- --name 025_multichannel_notifications. (No append-only triggers — these are mutable config/contact tables.)
- [ ] T002 packages/shared/src/audit.ts: add 'notification.contact_opted_in' + 'notification.contact_opted_out' to NOTIFICATION_ACTIONS; extend the block doc. (RESOLVE channel-policy-audit decision: add 'notification.channel_policy_updated' here too OR mark policy-write audit a follow-up.) VERIFY KNOWN_ACTIONS in audit-recorder.service.ts auto-includes them (no edit expected).
- [ ] T003 apps/api/src/config/env.ts: add MESSAGING_TRANSPORT zod enum (dev|twilio|gupshup, default dev) + ApiEnv.messagingTransport + loadApiEnv mapping (mirror EMAIL_TRANSPORT).
- [ ] T004 apps/api/src/notifications/dto/notification-log.dto.ts: add 'WHATSAPP' to NOTIFICATION_CHANNELS const.

### Dedupe (the load-bearing exactly-once change)
- [ ] T005 notification-dedupe.ts: add channel to DedupeKeyInput + buildDedupeKey ('{org}:{channel}:{kind}:{sourceRef}:{recipientRef}[:{offset}]'); update JSDoc.
- [ ] T006 UPDATE apps/api/test/notifications-dedupe.spec.ts: new key shape + EMAIL-vs-SMS distinctness cases.

### Messaging module (no-live-send, mirrors email)
- [ ] T007 messaging.port.ts (MessagingPort + MESSAGING_PORT).
- [ ] T008 dev-outbox.adapter.ts (in-memory capture, metadata-only logs, synthesized providerMessageId).
- [ ] T009 provider-stub.adapter.ts (warn stub, no send).
- [ ] T010 dev-outbox.controller.ts (dev-only inspector) + messaging.module.ts (@Global, useFactory by MESSAGING_TRANSPORT, exports MESSAGING_PORT + DevOutboxAdapter).
- [ ] T011 Register MessagingModule in AppModule (it is @Global; add to imports for clarity).

### Notifications delivery fan-out
- [ ] T012 channel-policy.service.ts (SINGLETON, root PRISMA): selectChannels({org, kind}) → ordered NotificationChannel[] with EMAIL baseline, SMS/WHATSAPP only if master switch on.
- [ ] T013 recipient-contact.resolver.ts (SINGLETON, root PRISMA): resolve opted-in contact for a subject+channel → {phoneE164, contactRef} | null.
- [ ] T014 messaging-notification.adapter.ts (wraps MESSAGING_PORT for SMS/WHATSAPP).
- [ ] T015 notification-delivery.service.ts: inject ChannelPolicyService + RecipientContactResolver + MESSAGING_PORT; fan deliver() across selected channels; per-channel address resolution + channel-scoped key + channel-stamped NotificationLog.create (replace hardcoded 'EMAIL') + route EMAIL_PORT vs MESSAGING_PORT + store providerMessageId; SMS/WHATSAPP-no-contact ⇒ recorded skip/suppressed. KEEP all five existing adapter call sites unchanged.
- [ ] T016 notification-events.ts: add contactOptedIn/contactOptedOut typed builders (ACCOUNT actor, targetType RecipientContact, payload = channel(s)+contactRef, NEVER phoneE164).

### Admin surfaces (REQUEST-scoped, audited)
- [ ] T017 dto/recipient-contact.dto.ts + dto/channel-policy.dto.ts (class-validator + explicit @ApiProperty type:; E.164 @Matches; enum validation; masked list item).
- [ ] T018 contact-opt-in.service.ts (TenantPrismaService + RequestActor): upsert contact (idempotent), normalize E.164, compute contactRef, set per-channel opt-in, audit in same tx.
- [ ] T019 contact-opt-in.controller.ts (PUT/DELETE/GET, notification:manage / notification:read, masked responses) + channel-policy.controller.ts (GET/PUT).
- [ ] T020 notifications.module.ts: add new providers (ChannelPolicyService, RecipientContactResolver, ContactOptInService, MessagingNotificationAdapter) + controllers; import MessagingModule.

### Tests
- [ ] T021 messaging-helpers.ts (seedContact, putChannelPolicy, REST wrappers, dev-outbox assertions).
- [ ] T022 us1-multichannel-delivery.spec.ts.
- [ ] T023 multichannel-exactly-once.spec.ts (LOUD EXACTLY-ONCE-PER-CHANNEL).
- [ ] T024 contact-opt-in.spec.ts (audited state change + masking + opted-out skip).
- [ ] T025 multichannel-tenant-isolation.spec.ts (LOUD TENANT-ISOLATED).
- [ ] T026 messaging-no-live-send.spec.ts.
- [ ] T027 EXTEND notifications-audit-completeness.spec.ts (two new actions + channel-stamped sends).

### Contract + gate
- [ ] T028 pnpm --filter @repo/api openapi:emit; pnpm --filter @repo/api-client generate.
- [ ] T029 Gate: pnpm -r typecheck && lint && build && test.

### Follow-ups (tracked, not dropped)
- [ ] F001 India DLT / WhatsApp template registration + sender-ID compliance before any live send.
- [ ] F002 Live Twilio/Gupshup transport behind MESSAGING_TRANSPORT.
- [ ] F003 Recipient self-service opt-in (public link / apps/web).
- [ ] F004 Per-channel retry/backoff durability (BullMQ).
- [ ] F005 apps/admin + apps/web UI for contact + channel policy surfaces.
- [ ] F006 RecipientContact erasure contributor wired into feature 020's registry (erasedAt + null
  phoneE164). DEFERRED (recorded): the 020 ledger keys `ErasureItem.domain` to the CLOSED prisma
  enum `ErasureDomain` (ACCOUNT|GUEST|CHAT|RECORDING|FILE|ATTENDANCE) + the orchestrator's inline
  union — adding a `NOTIFICATION_CONTACT` domain needs a new enum value + migration + orchestrator
  edit, which the prompt says to record rather than half-wire. The `erasedAt` column + nullable
  phoneE164/whatsappE164 + the resolver's `erasedAt !== null → null` guard are ALREADY in place, so
  the contributor is a small additive change when it lands.
- [ ] F007 Channel-policy config-write audit (`notification.channel_policy_updated`). DEFERRED
  (recorded decision from plan.md risks): the per-org channel-policy PUT is NOT audited tonight; the
  trust-relevant CONSENT state changes (contact opt-in/out) ARE audited. A config-write audit action
  slots in additively (KNOWN_ACTIONS spreads NOTIFICATION_ACTIONS).
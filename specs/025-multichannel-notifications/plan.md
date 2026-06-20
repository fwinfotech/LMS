## Plan — 025-multichannel-notifications

### Constitution check
- Article I (DPDP): opt-in default-off, opt-out honored, phone PII-minimized to contactRef at log/audit/admin boundaries, erasedAt on the contact model for the 020 erasure hook. PASS.
- Article VII (tenant isolation): RecipientContact + OrgChannelPolicy carry organizationId; admin surfaces use TenantPrismaService; delivery-path reads scope by organizationId. PASS.
- Article X (server-authoritative, idempotent scheduling): no new scheduler; reuses 002's reminder.sweeper + the channel-scoped dedupe key + NotificationLog.dedupeKey @unique. PASS.
- Article XIV (audit): contact opt-in/out = two new notification.* actions (same tx as the write); sends reuse notification.sent/suppressed/bounced (channel in payload). Channel-policy config-write auditing: DECISION (see risks) — recommend adding notification.channel_policy_updated OR descoping policy-write audit to a follow-up; resolve before tasks. PASS once resolved.
- Article XIX (frontends consume @repo/api-client only): API-first; regenerate the client after the new controllers. Web/admin UI descoped. PASS.

### Architecture
- NEW leaf module apps/api/src/messaging (mirrors apps/api/src/email): MessagingPort + MESSAGING_PORT token, DevOutboxAdapter (in-memory no-live-send capture), ProviderStubAdapter (env-wired warn stub), DevOutboxController (dev-only), @Global() MessagingModule with a useFactory binding by MESSAGING_TRANSPORT. Leaf: depends only on PRISMA/Logger/API_ENV — no edge back to notifications (no cycle).
- EXTEND apps/api/src/notifications:
  - notification-dedupe.ts: channel becomes part of the key (load-bearing for exactly-once-per-channel).
  - notification-delivery.service.ts (SINGLETON): deliver() fans each recipient across ChannelPolicyService.selectChannels(kind); per channel resolves the address (EMAIL via the existing email path; SMS/WHATSAPP via RecipientContactResolver), builds the channel-scoped key, writes the channel-stamped NotificationLog row (guarded insert / P2002 → DEDUPED), and routes the send to EMAIL_PORT or MESSAGING_PORT. SMS/WHATSAPP with no opted-in contact ⇒ recorded SUPPRESSED/skip ('no_opted_in_contact'), never silent.
  - ChannelPolicyService + RecipientContactResolver: SINGLETON, inject ROOT PRISMA (NOT TenantPrismaService) — they run inside the singleton delivery graph (REQUEST-SCOPE TRAP avoidance).
  - ContactOptInService + ContactOptInController + ChannelPolicyController: admin surfaces, REQUEST-scoped (TenantPrismaService + RequestActor), notification:manage, audited.
  - MessagingNotificationAdapter: thin notifications-owned wrapper over MESSAGING_PORT (parity with email-notification.adapter indirection).
- Schema: RecipientContact (@@unique([organizationId, resolvedIdentityKey])), OrgChannelPolicy (@unique organizationId); add WHATSAPP to NotificationChannel + 'WHATSAPP' to the NOTIFICATION_CHANNELS DTO const. Migration 025_multichannel_notifications.

### Data model
- RecipientContact: subject ref (accountId|guestIdentityId + resolvedIdentityKey), phoneE164 (route-only) + contactRef (PII-min handle), countryCode, smsOptIn/whatsappOptIn (default false) + optInAt/optOutAt/optInSource, erasedAt, capturedByAccountId, correlationId.
- OrgChannelPolicy: channelsByKind JSON (validated against enums), smsEnabled/whatsappEnabled master switches, updatedByAccountId.

### Test strategy
- Unit: channel-scoped buildDedupeKey (EMAIL vs SMS distinct, deterministic, offset/recipient distinct) — update the existing notifications-dedupe.spec.ts.
- Integration (fresh org per test, createHarness/createOrgWithOwner): us1-multichannel-delivery, multichannel-exactly-once (LOUD invariant), contact-opt-in (audited state change), multichannel-tenant-isolation (LOUD), messaging-no-live-send, authorization (reuse the notifications matrix pattern — non-manage roles 403).
- Audit-completeness: extend notifications-audit-completeness.spec.ts for the two new actions + channel-stamped sends.

### Gate
pnpm --filter @repo/database migrate:dev -- --name 025_multichannel_notifications; pnpm --filter @repo/api openapi:emit (controllers/DTOs changed); pnpm --filter @repo/api-client generate; then pnpm -r typecheck && lint && build && test.

### Sequencing / rollback
- Additive + forward-compatible: schema additions are additive; WHATSAPP is an additive enum value. The dedupe-key change is forward-compatible (existing EMAIL rows keep their old keys; new sends use channel-prefixed keys; uniqueness holds).
- Risk-first ordering: land the dedupe-key change + its spec update FIRST (proves exactly-once-per-channel), then the messaging module, then delivery fan-out, then the admin surfaces.
# Phase 1 — Data Model: Integrations (019)

All changes are **additive** to `packages/database/prisma/schema.prisma`. **No existing model is altered** except `Organization`, which gains additive back-relations only. One versioned migration (`20260612130000_integrations`). Conventions match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + `Organization` relation (`onDelete: Cascade` for org-owned records), `@@index([organizationId, …])`, `createdAt`/`updatedAt`, secrets stored as a one-way hash (`secretHash`) or encrypted blob (`*Enc`) — never plaintext.

**Tenant scoping rule (Article VII):** every owned model carries `organizationId` and is read/written only through the request-scoped `TenantPrismaService` for human/admin routes, and via an explicit `organizationId` filter (the `EntitlementService`/sweeper precedent) for machine-auth and sweeper paths. The webhook **event catalog** is platform-level constant code (`packages/shared/src/integrations.ts`), NOT a table.

**Secret-handling rule (Article XIII / FR-008 / FR-027):** auth secrets (API key, OAuth client secret) are stored as a one-way **argon2id** hash (`secretHash`) — verify-only, never reproduced. The webhook **signing secret** must be reproducible to compute HMACs, so it is stored **encrypted-at-rest** (AES-256-GCM, the `*_ENC_KEY` precedent) in `signingSecretEnc`, decrypted only in-process at signing time. No secret column is ever logged (pino redaction) or placed in an audit record (the `FORBIDDEN_KEY` scrub).

---

## 1. Enums (additive)

```prisma
/// Machine-credential kind (R4). API_KEY = simple bearer key; OAUTH_CLIENT = a
/// client-credentials client exchanged at /oauth/token for a short-lived JWT.
enum MachineCredentialKind {
  API_KEY
  OAUTH_CLIENT
}

/// Machine-credential lifecycle (FR-006/FR-009). ACTIVE authorizes; ROTATED = a prior
/// secret retired by a rotation (kept for history; not usable); REVOKED = owner removal
/// (immediate default-deny); EXPIRED = past expiresAt (server-driven, default-deny).
enum MachineCredentialStatus {
  ACTIVE
  ROTATED
  REVOKED
  EXPIRED
}

/// Webhook subscription state (FR-011). ENABLED delivers; DISABLED is paused (kept for
/// history/audit, delivers nothing); a DELETE soft-tombstones (deletedAt) for the log.
enum WebhookSubscriptionStatus {
  ENABLED
  DISABLED
}

/// A single delivery's lifecycle (FR-015). PENDING (enqueued) → RETRYING (a failed
/// attempt, backoff scheduled) → DELIVERED (2xx) | FAILED (bound reached; still
/// replayable). REPLAY mints a NEW delivery row, never mutates a terminal one.
enum WebhookDeliveryStatus {
  PENDING
  RETRYING
  DELIVERED
  FAILED
}

/// External calendar provider (C3). GOOGLE/MICROSOFT are the named providers; all
/// connectivity is mock/no-live tonight (R3) — the column models the connection so a
/// live adapter attaches later behind the unchanged port.
enum CalendarProvider {
  GOOGLE
  MICROSOFT
}

/// Calendar connection state (FR-021). CONNECTED reconciles; DISCONNECTED stops sync
/// (kept for history/audit). No live OAuth token is stored tonight (mock/no-live).
enum CalendarConnectionStatus {
  CONNECTED
  DISCONNECTED
}

/// A meeting↔external-entry mapping state (R3/R8). SYNCED = mirror current; PENDING =
/// reconcile due; REMOVED = external entry cancelled/removed (cancelled meeting).
enum CalendarMappingState {
  PENDING
  SYNCED
  REMOVED
}

/// Connector kind for the same-port-pattern stubs (FR-022, V2 for live). CRM /
/// FILE_STORAGE are declared so the column needs no later migration.
enum ConnectorKind {
  CRM
  FILE_STORAGE
}

/// Connector state (stub tonight). CONNECTED/DISCONNECTED mirror the calendar pattern.
enum ConnectorStatus {
  CONNECTED
  DISCONNECTED
}

/// Inbound-event source for the exactly-once ledger (R9). CALENDAR now; CONNECTOR
/// reserved for the V2 connectors behind the same boundary.
enum InboundEventSource {
  CALENDAR
  CONNECTOR
}
```

---

## 2. `MachineCredential` — API key / OAuth client (FR-006…FR-010; US1, US4)

```prisma
model MachineCredential {
  id             String                  @id @default(uuid())
  organizationId String                  // tenant boundary (FR-004)
  kind           MachineCredentialKind
  status         MachineCredentialStatus @default(ACTIVE)
  label          String                  // human label shown in the admin list
  /// The public, non-secret identifier embedded in the presented credential
  /// (vmk_<keyId> / OAuth client_id). Used to look the row up before verifying.
  keyId          String                  @unique
  /// One-way argon2id hash of the secret (R10). NEVER the plaintext. The plaintext is
  /// returned exactly once at issue and never again. Redacted everywhere.
  secretHash     String
  /// The mapped RBAC role (R5) — one of the six OrgRole values. Authorizes via the
  /// SAME ROLE_PERMISSIONS matrix as a human of that role (no escalation).
  mappedRole     OrgRole
  /// OPTIONAL further-narrowing permission subset (a subset of the mapped role's
  /// permissions). Empty = full mapped-role permissions. Never broadens.
  permissionSubset String[]              @default([])
  /// Issuer's account id (separation-of-duties bound: scope ≤ issuer's authority, R5).
  issuedByAccountId String
  lastUsedAt     DateTime?               // last-used visibility (key management, FR-005)
  expiresAt      DateTime?               // optional expiry → default-deny past it
  rotatedAt      DateTime?               // set when ROTATED (old secret retired)
  revokedAt      DateTime?               // set when REVOKED (immediate default-deny)
  createdAt      DateTime                @default(now())
  updatedAt      DateTime                @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@index([organizationId, status])
  @@index([organizationId, kind])
}
```

- **Lifecycle (state machine):** `ACTIVE` → (rotate) the active row becomes `ROTATED` and a NEW `ACTIVE` row is minted with a fresh `keyId`/`secretHash` (old secret stops working immediately, no overlap); `ACTIVE`/`ROTATED` → (revoke) `REVOKED` (immediate default-deny); `ACTIVE` → `EXPIRED` server-side past `expiresAt`. A `REVOKED`/`EXPIRED`/`ROTATED` credential authenticates nothing (default-deny, `401 CREDENTIAL_REVOKED`/`CREDENTIAL_EXPIRED`).
- **No-escalation invariant (FR-007/C5):** at issue, `mappedRole`/`permissionSubset` must be ≤ org entitlements AND ≤ the issuer's own role authority, else `403 INTEGRATION_SCOPE_EXCEEDS_ISSUER`.
- **Auditor invariant:** an `AUDITOR`-mapped credential inherits read-only automatically (the matrix has nothing in `MUTATING_PERMISSIONS` for AUDITOR).

---

## 3. `WebhookSubscription` — org-registered subscription (FR-011, FR-012; US2)

```prisma
model WebhookSubscription {
  id             String                    @id @default(uuid())
  organizationId String                    // tenant boundary
  status         WebhookSubscriptionStatus @default(ENABLED)
  /// Delivery target URL (validated; https in prod). Redacted in logs (`*.url`).
  url            String
  /// Subscribed event types — each MUST be in the shared WEBHOOK_EVENT_TYPES catalog
  /// (R1). An unknown type is rejected at registration (default-deny).
  eventTypes     String[]
  /// AES-256-GCM-encrypted signing secret (R10) — reproducible to sign HMACs, never
  /// one-way hashed, never logged. Shown once (plaintext) at registration.
  signingSecretEnc String
  createdByAccountId String
  deletedAt      DateTime?                 // soft tombstone (DELETE keeps the delivery log readable)
  createdAt      DateTime                  @default(now())
  updatedAt      DateTime                  @updatedAt

  organization Organization      @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  deliveries   WebhookDelivery[]

  @@index([organizationId, status])
}
```

- Only `ENABLED` subscriptions receive deliveries, and only for `eventTypes` they listed (an unsubscribed type delivers nothing). Create/update/delete are audited (`integration.webhook_subscription_*`).

---

## 4. `WebhookDelivery` + `WebhookDeliveryAttempt` — signed, retried, replayable (FR-013…FR-017; US2)

```prisma
model WebhookDelivery {
  id             String                @id @default(uuid())
  organizationId String                // tenant boundary (denormalized for org-scoped log reads)
  subscriptionId String
  /// The event type delivered (a catalog member). Drives subscription matching.
  eventType      String
  /// Stable per-event idempotency key — REUSED across every retry of this event→sub
  /// so the receiver de-duplicates (at-least-once, R2). A replay reuses the same key.
  idempotencyKey String
  /// The canonical minimum-metadata payload (ids/type/timestamp ONLY — never bodies/
  /// files/media/secrets, R1/FR-014). The HMAC is computed over its canonical bytes.
  payload        Json
  status         WebhookDeliveryStatus @default(PENDING)
  attempt        Int                   @default(0)   // attempts made so far
  maxAttempts    Int                                  // snapshot of the bound at enqueue
  nextAttemptAt  DateTime                             // bucketed due-time (sweeper claim key, Article X)
  lastResponseCode Int?                               // last HTTP status observed
  deliveredAt    DateTime?
  failedAt       DateTime?                            // bound reached (still replayable)
  /// Set when this delivery was created by a replay of an earlier delivery (audited).
  replayOfDeliveryId String?
  correlationId  String
  createdAt      DateTime              @default(now())
  updatedAt      DateTime              @updatedAt

  organization Organization            @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  subscription WebhookSubscription     @relation(fields: [subscriptionId], references: [id], onDelete: Cascade)
  attempts     WebhookDeliveryAttempt[]

  /// Exactly-once enqueue guard: one delivery per (subscription, idempotencyKey) so a
  /// re-fanned event never double-enqueues. A replay uses a fresh delivery id but is
  /// tracked via replayOfDeliveryId (it is a deliberate re-send, not a duplicate).
  @@unique([subscriptionId, idempotencyKey, replayOfDeliveryId])
  @@index([status, nextAttemptAt])          // sweeper: claim due rows (FOR UPDATE SKIP LOCKED)
  @@index([organizationId, createdAt(sort: Desc)]) // org-scoped log view (FR-017)
}

model WebhookDeliveryAttempt {
  id             String   @id @default(uuid())
  deliveryId     String
  attemptNumber  Int
  responseCode   Int?     // null when the endpoint was unreachable
  outcome        String   // 'success' | 'http_error' | 'unreachable' | 'timeout'
  occurredAt     DateTime @default(now())

  delivery WebhookDelivery @relation(fields: [deliveryId], references: [id], onDelete: Cascade)

  @@index([deliveryId, attemptNumber])
}
```

- **Dispatch (Article X):** the `@Cron(EVERY_MINUTE)` sweeper claims `status IN (PENDING, RETRYING) AND nextAttemptAt <= now()` with `FOR UPDATE SKIP LOCKED`, POSTs via `WebhookSenderPort`, appends a `WebhookDeliveryAttempt`, and transitions: 2xx → `DELIVERED`; else `attempt++`, `nextAttemptAt = now + backoff(attempt)`, `RETRYING`; at `attempt >= maxAttempts` → `FAILED` (+`failedAt`). Sweeper disabled under `NODE_ENV=test`; covered by direct invocation.
- **Replay (FR-016):** mints a new `WebhookDelivery` (same `eventType`, `payload`, `idempotencyKey`, `replayOfDeliveryId` = source id, `status=PENDING`), audited `integration.webhook_delivery_replayed`. A replay of a non-existent/foreign delivery → `404`; of a delivery already in-flight → idempotent (a fresh replay row is allowed; the receiver de-dups on the shared key).
- Delivery outcomes (`succeeded`/`failed`/`replayed`) are audited.

---

## 5. `CalendarConnection` + `CalendarSyncMapping` — the 002 seam, mock/no-live (FR-018…FR-021; US3)

```prisma
model CalendarConnection {
  id             String                   @id @default(uuid())
  organizationId String                   // tenant boundary
  provider       CalendarProvider
  status         CalendarConnectionStatus @default(CONNECTED)
  /// A non-secret display label for the connected calendar (e.g. the account email
  /// hint). NO live OAuth token is stored tonight (mock/no-live, R3). A future live
  /// adapter stores an encrypted token blob here behind the unchanged port.
  accountLabel   String?
  connectedByAccountId String
  disconnectedAt DateTime?
  createdAt      DateTime                 @default(now())
  updatedAt      DateTime                 @updatedAt

  organization Organization          @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  mappings     CalendarSyncMapping[]

  /// One active connection per provider per org (a second CONNECTED → 409
  /// CALENDAR_ALREADY_CONNECTED). Enforced as a partial unique index in
  /// migrations-extra (WHERE status = 'CONNECTED') since Prisma cannot express it.
  @@index([organizationId, provider, status])
}

model CalendarSyncMapping {
  id             String              @id @default(uuid())
  organizationId String              // tenant boundary (denormalized)
  connectionId   String
  meetingId      String              // the VideoMeet meeting this entry mirrors
  /// The mock external-calendar entry id the adapter created (R3). In a live adapter
  /// this is the provider's event id; in mock mode a generated stable id.
  externalEventId String
  state          CalendarMappingState @default(PENDING)
  lastSyncedAt   DateTime?
  createdAt      DateTime            @default(now())
  updatedAt      DateTime            @updatedAt

  organization Organization       @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  connection   CalendarConnection @relation(fields: [connectionId], references: [id], onDelete: Cascade)

  /// One mapping per (connection, meeting) — the reconcile upsert key (R3).
  @@unique([connectionId, meetingId])
  @@index([organizationId, state])
}
```

- **Reconcile (R3):** meeting `create` → `pushMeeting` upserts a `CalendarSyncMapping` (state `SYNCED`); `update` → `pushMeeting` upserts (state `SYNCED`, `lastSyncedAt` bumped); `cancel` → `removeMeeting` sets the mapping `REMOVED` (no active external entry). Conflict (R8): VideoMeet-authority — the mapping is overwritten to match the meeting, audited `integration.calendar_reconciled`.
- Connect/disconnect + each reconcile are audited; all org-scoped.

---

## 6. `Connector` — CRM / file-storage same-port stubs (FR-022; V2 for live)

```prisma
model Connector {
  id             String          @id @default(uuid())
  organizationId String          // tenant boundary
  kind           ConnectorKind
  status         ConnectorStatus @default(CONNECTED)
  label          String?
  connectedByAccountId String
  disconnectedAt DateTime?
  createdAt      DateTime        @default(now())
  updatedAt      DateTime        @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@index([organizationId, kind, status])
}
```

- Establishes the same port/adapter pattern (`ConnectorPort` + `NoopConnectorAdapter`); live behavior is a later slice behind the unchanged port. Connection changes audited.

---

## 7. `ProcessedInboundEvent` — exactly-once inbound ledger (FR-023; US5)

```prisma
model ProcessedInboundEvent {
  id             String             @id @default(uuid())
  source         InboundEventSource
  /// The third-party event id (from the validated, authenticated payload). The
  /// exactly-once primitive: a duplicate (source, externalEventId) insert is a caught
  /// no-op (P2002), so a stale/duplicate inbound event never double-effects (R9).
  externalEventId String
  organizationId String?            // resolved via the STORED connection ref, never client-asserted
  correlationId  String
  appliedAt      DateTime           @default(now())

  @@unique([source, externalEventId])
  @@index([organizationId])
}
```

- Mirrors billing's `ProcessedWebhookEvent`. An unknown/cross-tenant reference is ignored (no row created); a malformed/unverifiable payload is rejected before this ledger is touched.

---

## 8. `Organization` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  machineCredentials   MachineCredential[]
  webhookSubscriptions WebhookSubscription[]
  webhookDeliveries    WebhookDelivery[]
  calendarConnections  CalendarConnection[]
  calendarSyncMappings CalendarSyncMapping[]
  connectors           Connector[]
}
```

No other existing model is touched. (Meeting↔mapping is referenced by `meetingId` without a back-relation to avoid altering the `Meeting` model; the mapping is queried by `(connectionId, meetingId)`.)

---

## 9. Migration & constraints

- One additive migration `packages/database/prisma/migrations/20260612130000_integrations/migration.sql` (next in the timestamp sequence after `20260612120000_analytics`).
- Non-declarative constraint in `prisma/migrations-extra/` (or appended to the migration's extra SQL): the partial unique index enforcing **one CONNECTED `CalendarConnection` per (org, provider)** — `CREATE UNIQUE INDEX … ON "CalendarConnection"("organizationId","provider") WHERE status = 'CONNECTED';` (Prisma cannot express a partial unique index declaratively, Article XVI).
- Secrets columns (`secretHash`, `signingSecretEnc`) are added to the pino `redact` paths if their names are not already covered by the existing `*.secret`/`*.passwordHash`/`*.tokenHash` wildcards (they are — `secretHash`/`signingSecretEnc` match `*.secret`/no, so add explicit paths `*.secretHash`, `*.signingSecretEnc`).
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name integrations`, regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).

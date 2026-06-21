/**
 * T008 — tenant-scoping client extension tests (research R9, Article VII).
 *
 * Runs against the local dev Postgres (DATABASE_URL from packages/database/.env).
 * Two organizations are seeded; the suite proves that a tenant client for
 * org A (1) injects organizationId on reads/writes for every tenant-owned
 * model, (2) throws on explicit cross-org addressing, and (3) leaves
 * account-owned models untouched.
 */
import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { PrismaClient } from './generated/prisma/client.js';
import { createPrismaClient } from './index.js';
import {
  createTenantClient,
  TENANT_OWNED_MODELS,
  type TenantClient,
  TenantIsolationError,
} from './tenant.js';

const run = randomUUID().slice(0, 8);

/**
 * Feature 009 added DB-enforced append-only triggers to AuditEvent + the
 * recording event tables. Production never deletes those rows; this test-only
 * teardown helper bypasses the BEFORE-DELETE trigger via a txn-local
 * `session_replication_role='replica'` so the suite can clean up after itself.
 */
async function forceDeleteAppendOnly(
  prisma: PrismaClient,
  table: string,
  orgIds: string[],
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`);
    await tx.$executeRawUnsafe(
      `DELETE FROM "${table}" WHERE "organizationId" = ANY($1::text[])`,
      orgIds,
    );
  });
}

describe('createTenantClient', () => {
  let prisma: PrismaClient;
  let tenantA: TenantClient;
  let orgAId: string;
  let orgBId: string;
  let accountAId: string;
  let accountBId: string;
  let authAId: string;
  let authBId: string;
  let inviteBId: string;
  let membershipBId: string;

  beforeAll(async () => {
    prisma = createPrismaClient();

    const accountA = await prisma.account.create({
      data: {
        email: `tenant-a-${run}@test.invalid`,
        displayName: 'Tenant A Owner',
        passwordHash: 'x',
      },
    });
    const accountB = await prisma.account.create({
      data: {
        email: `tenant-b-${run}@test.invalid`,
        displayName: 'Tenant B Owner',
        passwordHash: 'x',
      },
    });
    accountAId = accountA.id;
    accountBId = accountB.id;

    const orgA = await prisma.organization.create({
      data: { name: `Org A ${run}`, createdByAccountId: accountAId },
    });
    const orgB = await prisma.organization.create({
      data: { name: `Org B ${run}`, createdByAccountId: accountBId },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    await prisma.membership.create({
      data: {
        organizationId: orgAId,
        accountId: accountAId,
        role: 'OWNER',
      },
    });
    const membershipB = await prisma.membership.create({
      data: {
        organizationId: orgBId,
        accountId: accountBId,
        role: 'OWNER',
      },
    });
    membershipBId = membershipB.id;

    await prisma.invitation.create({
      data: {
        organizationId: orgAId,
        email: `invitee-a-${run}@test.invalid`,
        role: 'HOST',
        tokenHash: `hash-a-${run}`,
        invitedByAccountId: accountAId,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const inviteB = await prisma.invitation.create({
      data: {
        organizationId: orgBId,
        email: `invitee-b-${run}@test.invalid`,
        role: 'HOST',
        tokenHash: `hash-b-${run}`,
        invitedByAccountId: accountBId,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    inviteBId = inviteB.id;

    await prisma.organizationDomain.create({
      data: {
        organizationId: orgAId,
        domain: `a-${run}.test`,
        createdByAccountId: accountAId,
      },
    });
    await prisma.organizationDomain.create({
      data: {
        organizationId: orgBId,
        domain: `b-${run}.test`,
        createdByAccountId: accountBId,
      },
    });

    const authA = await prisma.guestJoinAuthorization.create({
      data: {
        organizationId: orgAId,
        meetingRef: `meet-a-${run}`,
        createdByAccountId: accountAId,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const authB = await prisma.guestJoinAuthorization.create({
      data: {
        organizationId: orgBId,
        meetingRef: `meet-b-${run}`,
        createdByAccountId: accountBId,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    authAId = authA.id;
    authBId = authB.id;

    await prisma.guestIdentity.create({
      data: {
        organizationId: orgAId,
        joinAuthorizationId: authAId,
        meetingRef: `meet-a-${run}`,
        displayName: 'Guest A',
      },
    });
    await prisma.guestIdentity.create({
      data: {
        organizationId: orgBId,
        joinAuthorizationId: authBId,
        meetingRef: `meet-b-${run}`,
        displayName: 'Guest B',
      },
    });

    await prisma.auditEvent.create({
      data: {
        organizationId: orgAId,
        actorType: 'ACCOUNT',
        actorAccountId: accountAId,
        action: 'org.created',
        correlationId: `corr-a-${run}`,
      },
    });
    await prisma.auditEvent.create({
      data: {
        organizationId: orgBId,
        actorType: 'ACCOUNT',
        actorAccountId: accountBId,
        action: 'org.created',
        correlationId: `corr-b-${run}`,
      },
    });

    tenantA = createTenantClient(prisma, orgAId);
  });

  afterAll(async () => {
    // FK-safe cleanup of everything this suite created.
    await forceDeleteAppendOnly(prisma, 'AuditEvent', [orgAId, orgBId]);
    await prisma.guestIdentity.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.guestJoinAuthorization.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.organizationDomain.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.membership.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.invitation.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.organization.deleteMany({
      where: { id: { in: [orgAId, orgBId] } },
    });
    await prisma.account.deleteMany({
      where: { id: { in: [accountAId, accountBId] } },
    });
    await prisma.$disconnect();
  });

  it('covers exactly the tenant-owned models (001 + 002 + 003 + 004 + 005 + 006 + 007 + 008 + 010 + 011 + 012 + 013 + 014 + 015 + 016 + 017 + 018 + 019 + 021 + 027 + 028)', () => {
    expect([...TENANT_OWNED_MODELS].sort()).toEqual(
      [
        'AuditEvent',
        'GuestIdentity',
        'GuestJoinAuthorization',
        'Invitation',
        'JoinLink',
        'Meeting',
        'MeetingDelegation',
        'MeetingOccurrence',
        'RecurrenceRule',
        'ReminderScheduleEntry',
        'Membership',
        'OrganizationDomain',
        // Feature 003.
        'LobbyRoom',
        'LobbyArrival',
        'LobbyArrivalFlag',
        'AutoAdmitRule',
        'PreScreeningGrant',
        // Feature 004.
        'MediaSession',
        'ParticipantMediaState',
        // Feature 005.
        'ScreenShareState',
        'ScreenShareGrant',
        'ScreenShareEvent',
        // Feature 006.
        'ChatChannel',
        'ChatPolicy',
        'ChatMessage',
        'ChatMessageRecipient',
        'ChatModerationEvent',
        // Feature 007.
        'BreakoutSession',
        'BreakoutRoom',
        'BreakoutMembership',
        'BreakoutEvent',
        // Feature 008.
        'Recording',
        'RecordingAccessGrant',
        'RecordingAccessEvent',
        'RecordingLifecycleEvent',
        // Feature 010.
        'File',
        'FileVersion',
        'FileAccessGrant',
        'FileUploadAuthorization',
        'FileAccessEvent',
        // Feature 011.
        'MeetingTemplate',
        'MeetingRequiredStep',
        // Feature 012.
        'ConsentPolicy',
        'ConsentPolicyVersion',
        'ConsentRecord',
        // Feature 023 — verifiable parental consent + age-gating. The mutable age profile
        // (idempotent upsert) + the append-only/state-guarded guardian ceremony are both
        // organizationId-scoped; the singleton MinorConsentGate reads via the raw client
        // scoping by orgId explicitly, but the models are registered for catalog completeness
        // + the request-scoped admin ceremony reads/writes.
        'SubjectAgeProfile',
        'GuardianConsentVerification',
        // Feature 013.
        'AttendanceSegment',
        'AttendanceRecord',
        'Certificate',
        'AttendanceExport',
        // Feature 014.
        'OrgMeetingDefaults',
        'RetentionPolicy',
        'LegalHold',
        // Feature 015. Plan/AddOn are platform-level catalogs (excluded); InvoiceLineItem
        // has no organizationId (written via its Invoice); ProcessedWebhookEvent has a
        // nullable orgId and uses the raw client on the public webhook path (all excluded).
        'Subscription',
        'SeatGrant',
        'SubscriptionAddOn',
        'Invoice',
        'PaymentMethodRef',
        // Feature 016 — notifications & reminders. Templates + the delivery log are
        // organizationId-scoped; the delivery adapters stamp orgId via the raw client and
        // the public webhook reconciles by providerMessageId → row → its org.
        'NotificationTemplate',
        'NotificationLog',
        // Feature 025 — multichannel notifications. The per-recipient mobile contact + opt-in and
        // the per-org channel policy are organizationId-scoped (the admin opt-in/policy plane is
        // request-scoped; the singleton delivery resolver/policy services scope by orgId explicitly).
        'RecipientContact',
        'OrgChannelPolicy',
        // Feature 017 — branding & white-labeling. Both models are organizationId-scoped;
        // the public serve/resolve paths use the raw client and resolve the org from the
        // opaque asset id / join token (never from a client-supplied org id).
        'BrandingSettings',
        'BrandAsset',
        // Feature 018 — analytics & reporting. The per-org derived facts + the audit-of-export
        // trail are organizationId-scoped; AnalyticsRefreshRun is org-agnostic (excluded).
        'AnalyticsDailyFact',
        'AnalyticsExport',
        // Feature 019 — integrations. The seven org-owned integration models are
        // organizationId-scoped; ProcessedInboundEvent is a platform-level exactly-once
        // ledger written from the @Public inbound path (org via the stored ref) — excluded.
        'MachineCredential',
        'WebhookSubscription',
        'WebhookDelivery',
        'WebhookDeliveryAttempt',
        'CalendarConnection',
        'CalendarSyncMapping',
        'Connector',
        // Feature 021 — data-principal rights portal. Both the request + its append-only
        // transition ledger are organizationId-scoped; the overdue sweeper uses the raw
        // client (the sweeper precedent), stamping each row with its own org.
        'DataPrincipalRightsRequest',
        'DataPrincipalRightsTransition',
        // Feature 022 — personal-data breach notification. The mutable incident + its
        // append-only per-dispatch evidence ledger are both organizationId-scoped; the
        // breach services are singletons (consumed by the dispatcher) and scope by orgId
        // explicitly via the raw client, but the models are registered for catalog
        // completeness + the request-scoped read paths.
        'BreachIncident',
        'BreachNotification',
        // Feature 024 — GST-compliant invoicing. The mutable per-org GST profile + the gap-free
        // sequence counters + the append-only credit notes + the append-only e-invoice IRNs are
        // all organizationId-scoped; CreditNoteLineItem has no organizationId (written via its
        // CreditNote, the InvoiceLineItem precedent) — excluded.
        'BillingGstProfile',
        'InvoiceSequence',
        'CreditNote',
        'InvoiceIrn',
        // Feature 026 — versioned legal agreements + Trust Center. The mutable agreement + its
        // immutable versions + the append-only org acceptance trail are all organizationId-scoped;
        // the @Public Trust-Center read uses the raw client (the branding-public split), but the
        // three models are registered for the request-scoped admin plane.
        'LegalAgreement',
        'LegalAgreementVersion',
        'LegalAgreementAcceptance',
        // Feature 027 — in-meeting moderation controls. The append-only abuse-report evidence +
        // its review history, and the mutable hand-raise queue + its append-only event trail, are
        // all organizationId-scoped; the @Public participant/host surfaces use the raw client
        // scoping by the session token's org claim (the 004/005 media split), but all four are
        // registered for catalog completeness + the request-scoped staff abuse-review plane.
        'AbuseReport',
        'AbuseReportEvent',
        'HandRaiseRequest',
        'HandRaiseEvent',
        // Feature 028 — meeting access hardening. The mutable per-meeting passcode + the mutable
        // per-invitee binding, and the append-only host-grant + re-proof ledgers, are all
        // organizationId-scoped; the @Public host-grant/verify/reconnect paths use the raw client
        // scoping by the token org claim (the 004/005/027 media split), but all four are registered
        // for catalog completeness + the request-scoped admin access plane.
        'MeetingPasscode',
        'MeetingInvitee',
        'MeetingHostGrant',
        'ProcessedReproof',
        // Feature 029 — verified party/witness identity. The append-only + state-guarded
        // identity-verification ledger is organizationId-scoped; the @Public verify surface +
        // both gate adapters use the raw client scoping by the token/meeting org claim (the
        // 004/005/012/027/028 media split), but the model is registered for catalog completeness
        // + the request-scoped admin read plane (@RequirePermission('consent:read')).
        'IdentityVerification',
        // Feature 030 — tele-law privilege & evidence. The MUTABLE privilege intervals + their
        // APPEND-ONLY event ledger, and the MUTABLE sealed-session construct + its APPEND-ONLY
        // access ledger, are organizationId-scoped; the @Public host mark/seal surface + the
        // manifest serve path use the raw client scoping by the token org claim (the
        // 004/005/008/027/028/029 media split), registered for catalog completeness + the
        // request-scoped admin read plane (@RequirePermission('recording:read')).
        'RecordingPrivilegeInterval',
        'PrivilegeIntervalEvent',
        'SealedSession',
        'SealedSessionAccessEvent',
        // Feature 031 — tele-therapy crisis safety. The MUTABLE per-(meeting, subject) safety
        // context (idempotent upsert) + the APPEND-ONLY crisis-event evidence ledger are
        // organizationId-scoped; the @Public capture surface + the escalation service use the raw
        // client scoping by the token org claim (the 004/005/.../030 media split), registered for
        // catalog completeness + the request-scoped admin safety-register read.
        'PatientSafetyContext',
        'CrisisEvent',
        // Feature 032 — enterprise SSO + SCIM. The domain-bound SSO connection + its group→role
        // mappings + the SCIM-provisioned users + the APPEND-ONLY per-login evidence ledger are all
        // organizationId-scoped; the @Public SSO-login (/auth/sso/*) + SCIM (/scim/v2/*) surfaces use
        // the raw client scoping by the resolved-connection's org (the 019 machine-auth public-path
        // split), but all four are registered for catalog completeness + the request-scoped admin
        // config plane (@RequirePermission('integration:read'/'integration:manage')).
        'SsoConnection',
        'SsoGroupRoleMapping',
        'ScimUser',
        'SsoLoginEvent',
        // Feature 033 — AI consent & transcription. The MUTABLE transcription session + summary
        // and the APPEND-ONLY transcription-event evidence ledger are organizationId-scoped; the
        // @Public session surface + the retention sweeper use the raw client scoping by the token/
        // claimed org (the 004/005/.../031 media + sweeper split), registered for catalog
        // completeness + the request-scoped admin read plane (@RequirePermission('consent:read')).
        'AiTranscriptionSession',
        'AiTranscriptionEvent',
        'AiSummary',
        // Feature 034 — public booking + client payment COLLECTION. The MUTABLE bookable page +
        // availability slots + bookings + waitlist + the SEPARATE client→practitioner payment
        // ledger are organizationId-scoped (request-scoped admin plane — @RequirePermission(
        // 'booking:read'|'booking:manage'); HOST own-scope). The @Public booking surface + the
        // singleton webhook service use the raw client scoping by the path slug / mapped payment
        // (the public-path split). ProcessedBookingWebhookEvent is the SEPARATE collection-webhook
        // ledger written via the raw client on the public webhook path — EXCLUDED (the billing
        // ProcessedWebhookEvent precedent).
        'BookablePage',
        'AvailabilitySlot',
        'Booking',
        'WaitlistEntry',
        'BookingPayment',
        // Feature 035 — tele-therapy clinical documentation. The MUTABLE clinical record + the
        // APPEND-ONLY versioned note ledger + the APPEND-ONLY access-event ledger are
        // organizationId-scoped (the @OrgScoped admin plane — @RequirePermission('consent:read'|
        // 'consent:manage'); body read default-deny at the service layer). There is NO @Public
        // plane (clinical records are practitioner-authored); the retention sweeper uses the raw
        // global client scoping by orgId explicitly (the 008/033 sweeper precedent). Registered for
        // catalog completeness + the request-scoped admin reads/writes.
        'ClinicalRecord',
        'ClinicalNoteVersion',
        'ClinicalAccessEvent',
        // Feature 036 — tele-law matter / case management. The MUTABLE matter + its MUTABLE
        // polymorphic links + the gap-free per-(org,year) reference counter, and the APPEND-ONLY
        // exhibit-introduction ledger + the APPEND-ONLY §65B recording-certification ledger, are all
        // organizationId-scoped (the @OrgScoped admin plane — @RequirePermission('matter:read'|
        // 'matter:manage')). There is NO @Public plane; link targets are ownership-verified through
        // the tenant client; the bulk legal-hold reuses the 014 LegalHoldsService. Registered for
        // catalog completeness + forced tenant scoping on every request-scoped read/write.
        'Matter',
        'MatterSequence',
        'MatterLink',
        'Exhibit',
        'RecordingCertification',
        // Feature 037 — EDUCATION courses, cohorts & enrollment. The MUTABLE Course curriculum shell
        // + the MUTABLE Cohort run + its CohortSession links + the MUTABLE capacity-bounded Enrollment
        // roster + the APPEND-ONLY attendance-DERIVED CohortCompletion ledger are all organizationId-
        // scoped (the @OrgScoped admin plane — @RequirePermission('course:read'|'course:manage'); HOST
        // own-scope via Cohort.instructorAccountId). There is NO @Public plane; cohort sessions are 002
        // meetings minted via the singleton JoinLinksService; the completion derivation reads 013
        // attendance via the raw global client scoping by orgId (the 013 split). Registered for catalog
        // completeness + forced tenant scoping on every request-scoped read/write.
        'Course',
        'Cohort',
        'CohortSession',
        'Enrollment',
        'CohortCompletion',
        // Feature 038 — in-session engagement (polls/quizzes, Q&A, reactions). The MUTABLE Poll
        // lifecycle + its PollOption set + the MUTABLE QaQuestion + the MUTABLE ReactionWindow
        // aggregate, and the APPEND-ONLY PollVote + QaUpvote ledgers, are all organizationId-scoped
        // (the @OrgScoped staff read plane — @RequirePermission('engagement:manage')). The @Public
        // participant/host surfaces use the RAW global client scoping by the token's org claim (the
        // 004/005/027 media split). Registered for catalog completeness + forced tenant scoping.
        'Poll',
        'PollOption',
        'PollVote',
        'QaQuestion',
        'QaUpvote',
        'ReactionWindow',
        // Feature 039 — interop exports + data import. The MUTABLE export-job + import-job lifecycle
        // records and the APPEND-ONLY per-row import-outcome ledger are all organizationId-scoped via
        // the @OrgScoped admin plane (the import APPLY calls the existing identity flows in the same
        // request). Registered for catalog completeness + forced tenant scoping on every read/write.
        'InteropExportJob',
        'InteropImportJob',
        'InteropImportRow',
        // Feature 040 — monetization depth (multi-currency + usage metering + COGS + dunning +
        // coupons). The APPEND-ONLY MeteredUsage facts + the DERIVED per-org CogsDailyFact read-
        // model + the server-authoritative DunningSchedule + the APPEND-ONLY CouponRedemption
        // ledger are all organizationId-scoped (the @OrgScoped billing read plane —
        // @RequirePermission('billing:read'|'billing:manage')). The metering/COGS/dunning sweepers
        // run OUTSIDE any HTTP request via the raw global client scoping by orgId (the 018/015
        // sweeper precedent). Coupon + CostRate are platform-level catalogs (no organizationId) —
        // EXCLUDED (the Plan/AddOn precedent). Registered for catalog completeness + forced tenant
        // scoping on every request-scoped read/write.
        'MeteredUsage',
        'CogsDailyFact',
        'DunningSchedule',
        'CouponRedemption',
      ].sort(),
    );
  });

  it('injects organizationId into reads for every tenant-owned model', async () => {
    const memberships = await tenantA.membership.findMany();
    expect(memberships.length).toBeGreaterThan(0);
    expect(memberships.every((m) => m.organizationId === orgAId)).toBe(true);

    const invitations = await tenantA.invitation.findMany();
    expect(invitations.length).toBeGreaterThan(0);
    expect(invitations.every((i) => i.organizationId === orgAId)).toBe(true);

    const domains = await tenantA.organizationDomain.findMany();
    expect(domains.length).toBeGreaterThan(0);
    expect(domains.every((d) => d.organizationId === orgAId)).toBe(true);

    const auths = await tenantA.guestJoinAuthorization.findMany();
    expect(auths.length).toBeGreaterThan(0);
    expect(auths.every((a) => a.organizationId === orgAId)).toBe(true);

    const guests = await tenantA.guestIdentity.findMany();
    expect(guests.length).toBeGreaterThan(0);
    expect(guests.every((g) => g.organizationId === orgAId)).toBe(true);

    const events = await tenantA.auditEvent.findMany();
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((e) => e.organizationId === orgAId)).toBe(true);
  });

  it('scopes count/aggregate operations', async () => {
    const all = await prisma.invitation.count({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    expect(all).toBeGreaterThanOrEqual(2);
    const scoped = await tenantA.invitation.count();
    const orgAOnly = await prisma.invitation.count({
      where: { organizationId: orgAId },
    });
    expect(scoped).toBe(orgAOnly);
  });

  it('makes foreign rows invisible to unique lookups (404-shaped)', async () => {
    const foreign = await tenantA.invitation.findUnique({
      where: { id: inviteBId },
    });
    expect(foreign).toBeNull();

    const foreignMembership = await tenantA.membership.findUnique({
      where: { id: membershipBId },
    });
    expect(foreignMembership).toBeNull();
  });

  it('injects organizationId into writes', async () => {
    const created = await tenantA.guestJoinAuthorization.create({
      data: {
        meetingRef: `meet-a2-${run}`,
        createdByAccountId: accountAId,
        expiresAt: new Date(Date.now() + 3_600_000),
      } as never,
    });
    expect(created.organizationId).toBe(orgAId);

    const updated = await tenantA.guestJoinAuthorization.updateMany({
      where: { id: created.id },
      data: { meetingRef: `meet-a2b-${run}` },
    });
    expect(updated.count).toBe(1);
  });

  it('updateMany/deleteMany cannot touch foreign rows', async () => {
    const updated = await tenantA.guestJoinAuthorization.updateMany({
      where: { id: authBId },
      data: { meetingRef: 'should-not-apply' },
    });
    expect(updated.count).toBe(0);

    const deleted = await tenantA.invitation.deleteMany({
      where: { id: inviteBId },
    });
    expect(deleted.count).toBe(0);

    const untouched = await prisma.guestJoinAuthorization.findUnique({
      where: { id: authBId },
    });
    expect(untouched?.meetingRef).toBe(`meet-b-${run}`);
  });

  it('throws TenantIsolationError on explicit cross-org addressing', async () => {
    await expect(
      tenantA.invitation.findMany({ where: { organizationId: orgBId } }),
    ).rejects.toThrow(TenantIsolationError);

    await expect(
      tenantA.auditEvent.findMany({ where: { organizationId: orgBId } }),
    ).rejects.toThrow(TenantIsolationError);

    await expect(
      tenantA.guestIdentity.create({
        data: {
          organizationId: orgBId,
          joinAuthorizationId: authBId,
          meetingRef: `meet-b-${run}`,
          displayName: 'Sneaky',
        },
      }),
    ).rejects.toThrow(TenantIsolationError);

    await expect(
      tenantA.membership.updateMany({
        where: { id: membershipBId },
        data: { organizationId: orgBId } as never,
      }),
    ).rejects.toThrow(TenantIsolationError);
  });

  it('leaves account-owned models unaffected', async () => {
    const accountB = await tenantA.account.findUnique({
      where: { id: accountBId },
    });
    expect(accountB).not.toBeNull();
    expect(accountB?.email).toBe(`tenant-b-${run}@test.invalid`);

    // Sessions / verification tokens / terms are account-keyed, not org-keyed.
    const terms = await tenantA.termsAcceptance.findMany({
      where: { accountId: accountBId },
    });
    expect(Array.isArray(terms)).toBe(true);
  });
});

/**
 * T008 (feature 002) — tenant scoping for the six new meeting models. Two
 * orgs seeded; org A's tenant client must inject organizationId on
 * reads/writes and treat org B's rows as invisible / un-addressable.
 */
describe('createTenantClient — feature 002 meeting models', () => {
  const run2 = randomUUID().slice(0, 8);
  let prisma: PrismaClient;
  let tenantA: TenantClient;
  let orgAId: string;
  let orgBId: string;
  let acctAId: string;
  let acctBId: string;
  let meetingAId: string;
  let meetingBId: string;
  let occAId: string;
  let occBId: string;

  beforeAll(async () => {
    prisma = createPrismaClient();
    const acctA = await prisma.account.create({
      data: { email: `m2-a-${run2}@test.invalid`, displayName: 'A', passwordHash: 'x' },
    });
    const acctB = await prisma.account.create({
      data: { email: `m2-b-${run2}@test.invalid`, displayName: 'B', passwordHash: 'x' },
    });
    acctAId = acctA.id;
    acctBId = acctB.id;
    const orgA = await prisma.organization.create({
      data: { name: `M2 Org A ${run2}`, createdByAccountId: acctAId },
    });
    const orgB = await prisma.organization.create({
      data: { name: `M2 Org B ${run2}`, createdByAccountId: acctBId },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    for (const [orgId, acctId, ref] of [
      [orgAId, acctAId, 'A'],
      [orgBId, acctBId, 'B'],
    ] as const) {
      const meeting = await prisma.meeting.create({
        data: {
          organizationId: orgId,
          type: 'SCHEDULED',
          title: `Meeting ${ref}`,
          timezone: 'Asia/Kolkata',
          durationMinutes: 30,
          hostAccountId: acctId,
          createdByAccountId: acctId,
        },
      });
      const occ = await prisma.meetingOccurrence.create({
        data: {
          organizationId: orgId,
          meetingId: meeting.id,
          startsAt: new Date(Date.now() + 86_400_000),
          durationMinutes: 30,
          timezone: 'Asia/Kolkata',
          sequence: 0,
          originalStartsAt: new Date(Date.now() + 86_400_000),
        },
      });
      await prisma.joinLink.create({
        data: {
          organizationId: orgId,
          meetingId: meeting.id,
          occurrenceId: occ.id,
          role: 'PARTICIPANT',
          tokenHash: `th-${ref}-${run2}`,
          validFrom: new Date(),
          validUntil: new Date(Date.now() + 90_000_000),
          createdByAccountId: acctId,
        },
      });
      await prisma.reminderScheduleEntry.create({
        data: {
          organizationId: orgId,
          meetingId: meeting.id,
          occurrenceId: occ.id,
          offsetMinutes: 10,
          dueAt: new Date(Date.now() + 85_000_000),
        },
      });
      await prisma.meetingDelegation.create({
        data: {
          organizationId: orgId,
          hostAccountId: acctId,
          assistantAccountId: acctId,
          grantedByAccountId: acctId,
        },
      });
      if (ref === 'A') {
        meetingAId = meeting.id;
        occAId = occ.id;
      } else {
        meetingBId = meeting.id;
        occBId = occ.id;
      }
    }

    tenantA = createTenantClient(prisma, orgAId);
  });

  afterAll(async () => {
    await prisma.reminderScheduleEntry.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.joinLink.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.meetingOccurrence.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.meetingDelegation.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.meeting.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.organization.deleteMany({
      where: { id: { in: [orgAId, orgBId] } },
    });
    await prisma.account.deleteMany({
      where: { id: { in: [acctAId, acctBId] } },
    });
    await prisma.$disconnect();
  });

  it('injects organizationId on reads for each new model', async () => {
    expect((await tenantA.meeting.findMany()).every((r) => r.organizationId === orgAId)).toBe(true);
    expect(
      (await tenantA.meetingOccurrence.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect((await tenantA.joinLink.findMany()).every((r) => r.organizationId === orgAId)).toBe(
      true,
    );
    expect(
      (await tenantA.reminderScheduleEntry.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect(
      (await tenantA.meetingDelegation.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    // At least one row each.
    expect((await tenantA.meeting.findMany()).length).toBeGreaterThan(0);
  });

  it('makes foreign meeting/occurrence rows invisible (404-shaped)', async () => {
    expect(await tenantA.meeting.findUnique({ where: { id: meetingBId } })).toBeNull();
    expect(await tenantA.meetingOccurrence.findUnique({ where: { id: occBId } })).toBeNull();
    expect(meetingAId).not.toBe(meetingBId);
    expect(occAId).not.toBe(occBId);
  });

  it('throws TenantIsolationError on explicit cross-org addressing of a meeting', async () => {
    await expect(tenantA.meeting.findMany({ where: { organizationId: orgBId } })).rejects.toThrow(
      TenantIsolationError,
    );
    await expect(
      tenantA.joinLink.create({
        data: {
          organizationId: orgBId,
          meetingId: meetingBId,
          role: 'PARTICIPANT',
          tokenHash: `sneaky-${run2}`,
          validFrom: new Date(),
          validUntil: new Date(Date.now() + 1000),
          createdByAccountId: acctBId,
        },
      }),
    ).rejects.toThrow(TenantIsolationError);
  });
});

/**
 * T010 (feature 003) — tenant scoping for the five new lobby models. Two orgs
 * seeded; org A's tenant client must inject organizationId on reads/writes and
 * treat org B's rows as invisible / un-addressable (Article VII, FR-032).
 */
describe('createTenantClient — feature 003 lobby models', () => {
  const run3 = randomUUID().slice(0, 8);
  let prisma: PrismaClient;
  let tenantA: TenantClient;
  let orgAId: string;
  let orgBId: string;
  let acctAId: string;
  let acctBId: string;
  let roomAId: string;
  let roomBId: string;
  let arrivalBId: string;

  beforeAll(async () => {
    prisma = createPrismaClient();
    const acctA = await prisma.account.create({
      data: { email: `l3-a-${run3}@test.invalid`, displayName: 'A', passwordHash: 'x' },
    });
    const acctB = await prisma.account.create({
      data: { email: `l3-b-${run3}@test.invalid`, displayName: 'B', passwordHash: 'x' },
    });
    acctAId = acctA.id;
    acctBId = acctB.id;
    const orgA = await prisma.organization.create({
      data: { name: `L3 Org A ${run3}`, createdByAccountId: acctAId },
    });
    const orgB = await prisma.organization.create({
      data: { name: `L3 Org B ${run3}`, createdByAccountId: acctBId },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    for (const [orgId, acctId, ref] of [
      [orgAId, acctAId, 'A'],
      [orgBId, acctBId, 'B'],
    ] as const) {
      const meeting = await prisma.meeting.create({
        data: {
          organizationId: orgId,
          type: 'SCHEDULED',
          title: `L3 Meeting ${ref}`,
          timezone: 'Asia/Kolkata',
          durationMinutes: 30,
          hostAccountId: acctId,
          createdByAccountId: acctId,
        },
      });
      const room = await prisma.lobbyRoom.create({
        data: { organizationId: orgId, meetingId: meeting.id },
      });
      const arrival = await prisma.lobbyArrival.create({
        data: {
          organizationId: orgId,
          lobbyRoomId: room.id,
          meetingId: meeting.id,
          resolvedIdentityKey: `acct:${acctId}`,
          accountId: acctId,
          claimedDisplayName: `Person ${ref}`,
        },
      });
      await prisma.lobbyArrivalFlag.create({
        data: {
          organizationId: orgId,
          arrivalId: arrival.id,
          note: 'flag',
          createdByAccountId: acctId,
          createdByActorType: 'HOST',
        },
      });
      await prisma.autoAdmitRule.create({
        data: {
          organizationId: orgId,
          matchRole: 'ASSISTANT',
          outcome: 'ADMIT',
          createdByAccountId: acctId,
        },
      });
      await prisma.preScreeningGrant.create({
        data: {
          organizationId: orgId,
          meetingId: meeting.id,
          assistantAccountId: acctId,
          grantedByAccountId: acctId,
        },
      });
      if (ref === 'A') {
        roomAId = room.id;
      } else {
        roomBId = room.id;
        arrivalBId = arrival.id;
      }
    }

    tenantA = createTenantClient(prisma, orgAId);
  });

  afterAll(async () => {
    await prisma.lobbyArrivalFlag.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.preScreeningGrant.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.autoAdmitRule.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.lobbyArrival.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.lobbyRoom.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.meeting.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
    await prisma.account.deleteMany({ where: { id: { in: [acctAId, acctBId] } } });
    await prisma.$disconnect();
  });

  it('injects organizationId on reads for each new lobby model', async () => {
    expect((await tenantA.lobbyRoom.findMany()).every((r) => r.organizationId === orgAId)).toBe(
      true,
    );
    expect((await tenantA.lobbyArrival.findMany()).every((r) => r.organizationId === orgAId)).toBe(
      true,
    );
    expect(
      (await tenantA.lobbyArrivalFlag.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect((await tenantA.autoAdmitRule.findMany()).every((r) => r.organizationId === orgAId)).toBe(
      true,
    );
    expect(
      (await tenantA.preScreeningGrant.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect((await tenantA.lobbyRoom.findMany()).length).toBeGreaterThan(0);
  });

  it('makes foreign lobby rows invisible (404-shaped)', async () => {
    expect(await tenantA.lobbyRoom.findUnique({ where: { id: roomBId } })).toBeNull();
    expect(await tenantA.lobbyArrival.findUnique({ where: { id: arrivalBId } })).toBeNull();
    expect(roomAId).not.toBe(roomBId);
  });

  it('throws TenantIsolationError on explicit cross-org addressing of a lobby model', async () => {
    await expect(
      tenantA.lobbyArrival.findMany({ where: { organizationId: orgBId } }),
    ).rejects.toThrow(TenantIsolationError);
    await expect(
      tenantA.autoAdmitRule.create({
        data: {
          organizationId: orgBId,
          matchRole: 'HOST',
          outcome: 'ADMIT',
          createdByAccountId: acctBId,
        },
      }),
    ).rejects.toThrow(TenantIsolationError);
  });

  it('updateMany cannot touch foreign lobby rows', async () => {
    const updated = await tenantA.lobbyArrival.updateMany({
      where: { id: arrivalBId },
      data: { state: 'LEFT' },
    });
    expect(updated.count).toBe(0);
  });
});

/**
 * T009 (feature 004) — tenant scoping for the two new media models. Two orgs
 * seeded; org A's tenant client must inject organizationId on reads/writes and
 * treat org B's rows as invisible / un-addressable (Article VII, FR-029).
 */
describe('createTenantClient — feature 004 media models', () => {
  const run4 = randomUUID().slice(0, 8);
  let prisma: PrismaClient;
  let tenantA: TenantClient;
  let orgAId: string;
  let orgBId: string;
  let acctAId: string;
  let acctBId: string;
  let sessionAId: string;
  let sessionBId: string;
  let stateBId: string;

  beforeAll(async () => {
    prisma = createPrismaClient();
    const acctA = await prisma.account.create({
      data: { email: `m4-a-${run4}@test.invalid`, displayName: 'A', passwordHash: 'x' },
    });
    const acctB = await prisma.account.create({
      data: { email: `m4-b-${run4}@test.invalid`, displayName: 'B', passwordHash: 'x' },
    });
    acctAId = acctA.id;
    acctBId = acctB.id;
    const orgA = await prisma.organization.create({
      data: { name: `M4 Org A ${run4}`, createdByAccountId: acctAId },
    });
    const orgB = await prisma.organization.create({
      data: { name: `M4 Org B ${run4}`, createdByAccountId: acctBId },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    for (const [orgId, acctId, ref] of [
      [orgAId, acctAId, 'A'],
      [orgBId, acctBId, 'B'],
    ] as const) {
      const meeting = await prisma.meeting.create({
        data: {
          organizationId: orgId,
          type: 'SCHEDULED',
          title: `M4 Meeting ${ref}`,
          timezone: 'Asia/Kolkata',
          durationMinutes: 30,
          hostAccountId: acctId,
          createdByAccountId: acctId,
        },
      });
      const session = await prisma.mediaSession.create({
        data: {
          organizationId: orgId,
          meetingId: meeting.id,
          roomName: `org_${orgId}__mtg_${meeting.id}`,
        },
      });
      const state = await prisma.participantMediaState.create({
        data: {
          organizationId: orgId,
          mediaSessionId: session.id,
          resolvedIdentityKey: `acct:${acctId}`,
          accountId: acctId,
          displayName: `Person ${ref}`,
          participantRole: 'PARTICIPANT',
        },
      });
      if (ref === 'A') {
        sessionAId = session.id;
      } else {
        sessionBId = session.id;
        stateBId = state.id;
      }
    }

    tenantA = createTenantClient(prisma, orgAId);
  });

  afterAll(async () => {
    await prisma.participantMediaState.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.mediaSession.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.meeting.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
    await prisma.account.deleteMany({ where: { id: { in: [acctAId, acctBId] } } });
    await prisma.$disconnect();
  });

  it('injects organizationId on reads for each new media model', async () => {
    expect((await tenantA.mediaSession.findMany()).every((r) => r.organizationId === orgAId)).toBe(
      true,
    );
    expect(
      (await tenantA.participantMediaState.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect((await tenantA.mediaSession.findMany()).length).toBeGreaterThan(0);
  });

  it('makes foreign media rows invisible (404-shaped)', async () => {
    expect(await tenantA.mediaSession.findUnique({ where: { id: sessionBId } })).toBeNull();
    expect(await tenantA.participantMediaState.findUnique({ where: { id: stateBId } })).toBeNull();
    expect(sessionAId).not.toBe(sessionBId);
  });

  it('throws TenantIsolationError on explicit cross-org addressing of a media model', async () => {
    await expect(
      tenantA.participantMediaState.findMany({ where: { organizationId: orgBId } }),
    ).rejects.toThrow(TenantIsolationError);
    await expect(
      tenantA.mediaSession.create({
        data: {
          organizationId: orgBId,
          meetingId: sessionBId,
          roomName: `sneaky-${run4}`,
        },
      }),
    ).rejects.toThrow(TenantIsolationError);
  });

  it('updateMany cannot touch foreign media rows', async () => {
    const updated = await tenantA.participantMediaState.updateMany({
      where: { id: stateBId },
      data: { connectionState: 'DISCONNECTED' },
    });
    expect(updated.count).toBe(0);
  });
});

describe('createTenantClient — feature 005 screen-share models (T007)', () => {
  const run5 = randomUUID().slice(0, 8);
  let prisma: PrismaClient;
  let tenantA: TenantClient;
  let orgAId: string;
  let orgBId: string;
  let acctAId: string;
  let acctBId: string;
  let stateAId: string;
  let stateBId: string;
  let grantBId: string;
  let eventBId: string;

  beforeAll(async () => {
    prisma = createPrismaClient();
    const acctA = await prisma.account.create({
      data: { email: `s5-a-${run5}@test.invalid`, displayName: 'A', passwordHash: 'x' },
    });
    const acctB = await prisma.account.create({
      data: { email: `s5-b-${run5}@test.invalid`, displayName: 'B', passwordHash: 'x' },
    });
    acctAId = acctA.id;
    acctBId = acctB.id;
    const orgA = await prisma.organization.create({
      data: { name: `S5 Org A ${run5}`, createdByAccountId: acctAId },
    });
    const orgB = await prisma.organization.create({
      data: { name: `S5 Org B ${run5}`, createdByAccountId: acctBId },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    for (const [orgId, acctId, ref] of [
      [orgAId, acctAId, 'A'],
      [orgBId, acctBId, 'B'],
    ] as const) {
      const meeting = await prisma.meeting.create({
        data: {
          organizationId: orgId,
          type: 'SCHEDULED',
          title: `S5 Meeting ${ref}`,
          timezone: 'Asia/Kolkata',
          durationMinutes: 30,
          hostAccountId: acctId,
          createdByAccountId: acctId,
        },
      });
      const session = await prisma.mediaSession.create({
        data: {
          organizationId: orgId,
          meetingId: meeting.id,
          roomName: `s5_org_${orgId}__mtg_${meeting.id}`,
        },
      });
      const state = await prisma.screenShareState.create({
        data: { organizationId: orgId, mediaSessionId: session.id },
      });
      const grant = await prisma.screenShareGrant.create({
        data: {
          organizationId: orgId,
          screenShareStateId: state.id,
          resolvedIdentityKey: `acct:${acctId}`,
          grantedByAccountId: acctId,
        },
      });
      const event = await prisma.screenShareEvent.create({
        data: {
          organizationId: orgId,
          screenShareStateId: state.id,
          mediaSessionId: session.id,
          meetingId: meeting.id,
          eventType: 'STARTED',
          actorType: 'ACCOUNT',
          actorAccountId: acctId,
          contentType: 'SCREEN',
          correlationId: `seed-${ref}`,
        },
      });
      if (ref === 'A') {
        stateAId = state.id;
      } else {
        stateBId = state.id;
        grantBId = grant.id;
        eventBId = event.id;
      }
    }

    tenantA = createTenantClient(prisma, orgAId);
  });

  afterAll(async () => {
    await prisma.screenShareEvent.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.screenShareGrant.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.screenShareState.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.mediaSession.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.meeting.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
    await prisma.account.deleteMany({ where: { id: { in: [acctAId, acctBId] } } });
    await prisma.$disconnect();
  });

  it('injects organizationId on reads for each share model', async () => {
    expect(
      (await tenantA.screenShareState.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect(
      (await tenantA.screenShareGrant.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect(
      (await tenantA.screenShareEvent.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect((await tenantA.screenShareState.findMany()).length).toBeGreaterThan(0);
  });

  it('makes foreign share rows invisible (404-shaped)', async () => {
    expect(await tenantA.screenShareState.findUnique({ where: { id: stateBId } })).toBeNull();
    expect(await tenantA.screenShareGrant.findUnique({ where: { id: grantBId } })).toBeNull();
    expect(await tenantA.screenShareEvent.findUnique({ where: { id: eventBId } })).toBeNull();
    expect(stateAId).not.toBe(stateBId);
  });

  it('throws TenantIsolationError on explicit cross-org addressing of a share model', async () => {
    await expect(
      tenantA.screenShareEvent.findMany({ where: { organizationId: orgBId } }),
    ).rejects.toThrow(TenantIsolationError);
    await expect(
      tenantA.screenShareGrant.create({
        data: {
          organizationId: orgBId,
          screenShareStateId: stateBId,
          resolvedIdentityKey: `acct:sneaky-${run5}`,
          grantedByAccountId: acctBId,
        },
      }),
    ).rejects.toThrow(TenantIsolationError);
  });

  it('updateMany cannot touch foreign share rows', async () => {
    const updated = await tenantA.screenShareGrant.updateMany({
      where: { id: grantBId },
      data: { revokedAt: new Date() },
    });
    expect(updated.count).toBe(0);
  });
});

describe('createTenantClient — feature 006 chat models (T007)', () => {
  const run6 = randomUUID().slice(0, 8);
  let prisma: PrismaClient;
  let tenantA: TenantClient;
  let orgAId: string;
  let orgBId: string;
  let acctAId: string;
  let acctBId: string;
  let channelAId: string;
  let channelBId: string;
  let messageBId: string;
  let recipientBId: string;
  let modEventBId: string;

  beforeAll(async () => {
    prisma = createPrismaClient();
    const acctA = await prisma.account.create({
      data: { email: `c6-a-${run6}@test.invalid`, displayName: 'A', passwordHash: 'x' },
    });
    const acctB = await prisma.account.create({
      data: { email: `c6-b-${run6}@test.invalid`, displayName: 'B', passwordHash: 'x' },
    });
    acctAId = acctA.id;
    acctBId = acctB.id;
    const orgA = await prisma.organization.create({
      data: { name: `C6 Org A ${run6}`, createdByAccountId: acctAId },
    });
    const orgB = await prisma.organization.create({
      data: { name: `C6 Org B ${run6}`, createdByAccountId: acctBId },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    for (const [orgId, acctId, ref] of [
      [orgAId, acctAId, 'A'],
      [orgBId, acctBId, 'B'],
    ] as const) {
      const meeting = await prisma.meeting.create({
        data: {
          organizationId: orgId,
          type: 'SCHEDULED',
          title: `C6 Meeting ${ref}`,
          timezone: 'Asia/Kolkata',
          durationMinutes: 30,
          hostAccountId: acctId,
          createdByAccountId: acctId,
        },
      });
      const session = await prisma.mediaSession.create({
        data: {
          organizationId: orgId,
          meetingId: meeting.id,
          roomName: `c6_org_${orgId}__mtg_${meeting.id}`,
        },
      });
      const channel = await prisma.chatChannel.create({
        data: {
          organizationId: orgId,
          mediaSessionId: session.id,
          meetingId: meeting.id,
        },
      });
      await prisma.chatPolicy.create({
        data: { organizationId: orgId, chatChannelId: channel.id },
      });
      const message = await prisma.chatMessage.create({
        data: {
          organizationId: orgId,
          chatChannelId: channel.id,
          mediaSessionId: session.id,
          meetingId: meeting.id,
          scope: 'ROOM',
          authorType: 'ACCOUNT',
          authorAccountId: acctId,
          authorResolvedIdentityKey: `acct:${acctId}`,
          authorDisplayName: `Person ${ref}`,
          authorRole: 'HOST',
          body: `hello ${ref}`,
          correlationId: `c6-seed-${ref}`,
        },
      });
      const recipient = await prisma.chatMessageRecipient.create({
        data: {
          organizationId: orgId,
          chatMessageId: message.id,
          recipientResolvedIdentityKey: `acct:${acctId}`,
          recipientRole: 'HOST',
        },
      });
      const modEvent = await prisma.chatModerationEvent.create({
        data: {
          organizationId: orgId,
          chatChannelId: channel.id,
          mediaSessionId: session.id,
          meetingId: meeting.id,
          eventType: 'POLICY_CHANGED',
          actorType: 'ACCOUNT',
          actorAccountId: acctId,
          correlationId: `c6-mod-${ref}`,
        },
      });
      if (ref === 'A') {
        channelAId = channel.id;
      } else {
        channelBId = channel.id;
        messageBId = message.id;
        recipientBId = recipient.id;
        modEventBId = modEvent.id;
      }
    }

    tenantA = createTenantClient(prisma, orgAId);
  });

  afterAll(async () => {
    await prisma.chatModerationEvent.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.chatMessageRecipient.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.chatMessage.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.chatPolicy.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.chatChannel.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.mediaSession.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.meeting.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
    await prisma.account.deleteMany({ where: { id: { in: [acctAId, acctBId] } } });
    await prisma.$disconnect();
  });

  it('injects organizationId on reads for each chat model', async () => {
    expect((await tenantA.chatChannel.findMany()).every((r) => r.organizationId === orgAId)).toBe(
      true,
    );
    expect((await tenantA.chatPolicy.findMany()).every((r) => r.organizationId === orgAId)).toBe(
      true,
    );
    expect((await tenantA.chatMessage.findMany()).every((r) => r.organizationId === orgAId)).toBe(
      true,
    );
    expect(
      (await tenantA.chatMessageRecipient.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect(
      (await tenantA.chatModerationEvent.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect((await tenantA.chatChannel.findMany()).length).toBeGreaterThan(0);
  });

  it('makes foreign chat rows invisible (404-shaped)', async () => {
    expect(await tenantA.chatChannel.findUnique({ where: { id: channelBId } })).toBeNull();
    expect(await tenantA.chatMessage.findUnique({ where: { id: messageBId } })).toBeNull();
    expect(
      await tenantA.chatMessageRecipient.findUnique({ where: { id: recipientBId } }),
    ).toBeNull();
    expect(await tenantA.chatModerationEvent.findUnique({ where: { id: modEventBId } })).toBeNull();
    expect(channelAId).not.toBe(channelBId);
  });

  it('throws TenantIsolationError on explicit cross-org addressing of a chat model', async () => {
    await expect(
      tenantA.chatMessage.findMany({ where: { organizationId: orgBId } }),
    ).rejects.toThrow(TenantIsolationError);
    await expect(
      tenantA.chatMessageRecipient.create({
        data: {
          organizationId: orgBId,
          chatMessageId: messageBId,
          recipientResolvedIdentityKey: `acct:sneaky-${run6}`,
          recipientRole: 'PARTICIPANT',
        },
      }),
    ).rejects.toThrow(TenantIsolationError);
  });

  it('updateMany cannot touch foreign chat rows', async () => {
    const updated = await tenantA.chatMessage.updateMany({
      where: { id: messageBId },
      data: { body: null, state: 'TOMBSTONED' },
    });
    expect(updated.count).toBe(0);
  });
});

describe('createTenantClient — feature 007 breakout models (T007)', () => {
  const run7 = randomUUID().slice(0, 8);
  let prisma: PrismaClient;
  let tenantA: TenantClient;
  let orgAId: string;
  let orgBId: string;
  let acctAId: string;
  let acctBId: string;
  let sessionAId: string;
  let sessionBId: string;
  let roomBId: string;
  let membershipBId: string;
  let eventBId: string;

  beforeAll(async () => {
    prisma = createPrismaClient();
    const acctA = await prisma.account.create({
      data: { email: `c7-a-${run7}@test.invalid`, displayName: 'A', passwordHash: 'x' },
    });
    const acctB = await prisma.account.create({
      data: { email: `c7-b-${run7}@test.invalid`, displayName: 'B', passwordHash: 'x' },
    });
    acctAId = acctA.id;
    acctBId = acctB.id;
    const orgA = await prisma.organization.create({
      data: { name: `C7 Org A ${run7}`, createdByAccountId: acctAId },
    });
    const orgB = await prisma.organization.create({
      data: { name: `C7 Org B ${run7}`, createdByAccountId: acctBId },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    for (const [orgId, acctId, ref] of [
      [orgAId, acctAId, 'A'],
      [orgBId, acctBId, 'B'],
    ] as const) {
      const meeting = await prisma.meeting.create({
        data: {
          organizationId: orgId,
          type: 'SCHEDULED',
          title: `C7 Meeting ${ref}`,
          timezone: 'Asia/Kolkata',
          durationMinutes: 30,
          hostAccountId: acctId,
          createdByAccountId: acctId,
        },
      });
      const session = await prisma.mediaSession.create({
        data: {
          organizationId: orgId,
          meetingId: meeting.id,
          roomName: `c7_org_${orgId}__mtg_${meeting.id}`,
        },
      });
      const breakoutSession = await prisma.breakoutSession.create({
        data: {
          organizationId: orgId,
          mediaSessionId: session.id,
          meetingId: meeting.id,
          openedByAccountId: acctId,
        },
      });
      const room = await prisma.breakoutRoom.create({
        data: {
          organizationId: orgId,
          breakoutSessionId: breakoutSession.id,
          mediaSessionId: session.id,
          meetingId: meeting.id,
          name: `Group ${ref}`,
          roomName: `c7_org_${orgId}__brk_${ref}`,
          createdByAccountId: acctId,
          sequence: 0,
        },
      });
      const membership = await prisma.breakoutMembership.create({
        data: {
          organizationId: orgId,
          breakoutSessionId: breakoutSession.id,
          roomId: room.id,
          mediaSessionId: session.id,
          meetingId: meeting.id,
          resolvedIdentityKey: `acct:${acctId}`,
          accountId: acctId,
          displayName: `Person ${ref}`,
          assignedByAccountId: acctId,
        },
      });
      const event = await prisma.breakoutEvent.create({
        data: {
          organizationId: orgId,
          breakoutSessionId: breakoutSession.id,
          mediaSessionId: session.id,
          meetingId: meeting.id,
          eventType: 'OPENED',
          actorType: 'ACCOUNT',
          actorAccountId: acctId,
          correlationId: `c7-seed-${ref}`,
        },
      });
      if (ref === 'A') {
        sessionAId = breakoutSession.id;
      } else {
        sessionBId = breakoutSession.id;
        roomBId = room.id;
        membershipBId = membership.id;
        eventBId = event.id;
      }
    }

    tenantA = createTenantClient(prisma, orgAId);
  });

  afterAll(async () => {
    await prisma.breakoutEvent.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.breakoutMembership.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.breakoutRoom.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.breakoutSession.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.mediaSession.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.meeting.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
    await prisma.account.deleteMany({ where: { id: { in: [acctAId, acctBId] } } });
    await prisma.$disconnect();
  });

  it('injects organizationId on reads for each breakout model', async () => {
    expect(
      (await tenantA.breakoutSession.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect((await tenantA.breakoutRoom.findMany()).every((r) => r.organizationId === orgAId)).toBe(
      true,
    );
    expect(
      (await tenantA.breakoutMembership.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect((await tenantA.breakoutEvent.findMany()).every((r) => r.organizationId === orgAId)).toBe(
      true,
    );
    expect((await tenantA.breakoutSession.findMany()).length).toBeGreaterThan(0);
  });

  it('makes foreign breakout rows invisible (404-shaped)', async () => {
    expect(await tenantA.breakoutSession.findUnique({ where: { id: sessionBId } })).toBeNull();
    expect(await tenantA.breakoutRoom.findUnique({ where: { id: roomBId } })).toBeNull();
    expect(
      await tenantA.breakoutMembership.findUnique({ where: { id: membershipBId } }),
    ).toBeNull();
    expect(await tenantA.breakoutEvent.findUnique({ where: { id: eventBId } })).toBeNull();
    expect(sessionAId).not.toBe(sessionBId);
  });

  it('throws TenantIsolationError on explicit cross-org addressing of a breakout model', async () => {
    await expect(
      tenantA.breakoutMembership.findMany({ where: { organizationId: orgBId } }),
    ).rejects.toThrow(TenantIsolationError);
    await expect(
      tenantA.breakoutEvent.create({
        data: {
          organizationId: orgBId,
          breakoutSessionId: sessionBId,
          mediaSessionId: sessionBId,
          meetingId: `sneaky-${run7}`,
          eventType: 'ACTION_DENIED',
          actorType: 'ACCOUNT',
          actorAccountId: acctBId,
          correlationId: `c7-sneaky-${run7}`,
        },
      }),
    ).rejects.toThrow(TenantIsolationError);
  });

  it('updateMany cannot touch foreign breakout rows', async () => {
    const updated = await tenantA.breakoutMembership.updateMany({
      where: { id: membershipBId },
      data: { roomId: null },
    });
    expect(updated.count).toBe(0);
  });
});

describe('createTenantClient — feature 008 recording models (T007)', () => {
  const run8 = randomUUID().slice(0, 8);
  let prisma: PrismaClient;
  let tenantA: TenantClient;
  let orgAId: string;
  let orgBId: string;
  let acctAId: string;
  let acctBId: string;
  let recordingAId: string;
  let recordingBId: string;
  let grantBId: string;
  let accessEventBId: string;
  let lifecycleEventBId: string;

  beforeAll(async () => {
    prisma = createPrismaClient();
    const acctA = await prisma.account.create({
      data: { email: `c8-a-${run8}@test.invalid`, displayName: 'A', passwordHash: 'x' },
    });
    const acctB = await prisma.account.create({
      data: { email: `c8-b-${run8}@test.invalid`, displayName: 'B', passwordHash: 'x' },
    });
    acctAId = acctA.id;
    acctBId = acctB.id;
    const orgA = await prisma.organization.create({
      data: { name: `C8 Org A ${run8}`, createdByAccountId: acctAId },
    });
    const orgB = await prisma.organization.create({
      data: { name: `C8 Org B ${run8}`, createdByAccountId: acctBId },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    for (const [orgId, acctId, ref] of [
      [orgAId, acctAId, 'A'],
      [orgBId, acctBId, 'B'],
    ] as const) {
      const meeting = await prisma.meeting.create({
        data: {
          organizationId: orgId,
          type: 'SCHEDULED',
          title: `C8 Meeting ${ref}`,
          timezone: 'Asia/Kolkata',
          durationMinutes: 30,
          hostAccountId: acctId,
          createdByAccountId: acctId,
        },
      });
      const session = await prisma.mediaSession.create({
        data: {
          organizationId: orgId,
          meetingId: meeting.id,
          roomName: `c8_org_${orgId}__mtg_${meeting.id}`,
        },
      });
      const recording = await prisma.recording.create({
        data: {
          organizationId: orgId,
          mediaSessionId: session.id,
          meetingId: meeting.id,
          status: 'FINALIZED',
          startedByActorType: 'ACCOUNT',
          startedByAccountId: acctId,
          contentHash: `hash-${ref}`,
          correlationId: `c8-seed-${ref}`,
        },
      });
      const grant = await prisma.recordingAccessGrant.create({
        data: {
          organizationId: orgId,
          recordingId: recording.id,
          granteeActorType: 'ACCOUNT',
          granteeAccountId: acctId,
          granteeRole: 'ADMIN',
          capability: 'VIEW',
          tokenHash: `tokhash-${ref}-${run8}`,
          issuedByAccountId: acctId,
          expiresAt: new Date(Date.now() + 60_000),
          correlationId: `c8-grant-${ref}`,
        },
      });
      const accessEvent = await prisma.recordingAccessEvent.create({
        data: {
          organizationId: orgId,
          recordingId: recording.id,
          meetingId: meeting.id,
          eventType: 'URL_ISSUED',
          actorType: 'ACCOUNT',
          actorAccountId: acctId,
          capability: 'VIEW',
          correlationId: `c8-acc-${ref}`,
        },
      });
      const lifecycleEvent = await prisma.recordingLifecycleEvent.create({
        data: {
          organizationId: orgId,
          recordingId: recording.id,
          mediaSessionId: session.id,
          meetingId: meeting.id,
          eventType: 'FINALIZED',
          actorType: 'ACCOUNT',
          actorAccountId: acctId,
          contentHash: `hash-${ref}`,
          correlationId: `c8-life-${ref}`,
        },
      });
      if (ref === 'A') {
        recordingAId = recording.id;
      } else {
        recordingBId = recording.id;
        grantBId = grant.id;
        accessEventBId = accessEvent.id;
        lifecycleEventBId = lifecycleEvent.id;
      }
    }

    tenantA = createTenantClient(prisma, orgAId);
  });

  afterAll(async () => {
    // Recording event tables + Recording are append-only (feature 009 triggers);
    // bypass the BEFORE-DELETE trigger for test teardown only.
    await forceDeleteAppendOnly(prisma, 'RecordingLifecycleEvent', [orgAId, orgBId]);
    await forceDeleteAppendOnly(prisma, 'RecordingAccessEvent', [orgAId, orgBId]);
    await prisma.recordingAccessGrant.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await forceDeleteAppendOnly(prisma, 'Recording', [orgAId, orgBId]);
    await prisma.mediaSession.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.meeting.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
    await prisma.account.deleteMany({ where: { id: { in: [acctAId, acctBId] } } });
    await prisma.$disconnect();
  });

  it('injects organizationId on reads for each recording model', async () => {
    expect((await tenantA.recording.findMany()).every((r) => r.organizationId === orgAId)).toBe(
      true,
    );
    expect(
      (await tenantA.recordingAccessGrant.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect(
      (await tenantA.recordingAccessEvent.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect(
      (await tenantA.recordingLifecycleEvent.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect((await tenantA.recording.findMany()).length).toBeGreaterThan(0);
  });

  it('makes foreign recording rows invisible (404-shaped)', async () => {
    expect(await tenantA.recording.findUnique({ where: { id: recordingBId } })).toBeNull();
    expect(await tenantA.recordingAccessGrant.findUnique({ where: { id: grantBId } })).toBeNull();
    expect(
      await tenantA.recordingAccessEvent.findUnique({ where: { id: accessEventBId } }),
    ).toBeNull();
    expect(
      await tenantA.recordingLifecycleEvent.findUnique({ where: { id: lifecycleEventBId } }),
    ).toBeNull();
    expect(recordingAId).not.toBe(recordingBId);
  });

  it('throws TenantIsolationError on explicit cross-org addressing of a recording model', async () => {
    await expect(tenantA.recording.findMany({ where: { organizationId: orgBId } })).rejects.toThrow(
      TenantIsolationError,
    );
    await expect(
      tenantA.recordingAccessEvent.create({
        data: {
          organizationId: orgBId,
          recordingId: recordingBId,
          meetingId: `sneaky-${run8}`,
          eventType: 'ACCESS_DENIED',
          actorType: 'ACCOUNT',
          actorAccountId: acctBId,
          reason: 'not_permitted',
          correlationId: `c8-sneaky-${run8}`,
        },
      }),
    ).rejects.toThrow(TenantIsolationError);
  });

  it('updateMany cannot touch foreign recording rows', async () => {
    const updated = await tenantA.recording.updateMany({
      where: { id: recordingBId },
      data: { legalHold: true },
    });
    expect(updated.count).toBe(0);
  });
});

describe('createTenantClient — feature 010 file models (T007)', () => {
  const run10 = randomUUID().slice(0, 8);
  let prisma: PrismaClient;
  let tenantA: TenantClient;
  let orgAId: string;
  let orgBId: string;
  let acctAId: string;
  let acctBId: string;
  let fileAId: string;
  let fileBId: string;
  let versionBId: string;
  let grantBId: string;
  let authBId: string;
  let accessEventBId: string;

  beforeAll(async () => {
    prisma = createPrismaClient();
    const acctA = await prisma.account.create({
      data: { email: `c10-a-${run10}@test.invalid`, displayName: 'A', passwordHash: 'x' },
    });
    const acctB = await prisma.account.create({
      data: { email: `c10-b-${run10}@test.invalid`, displayName: 'B', passwordHash: 'x' },
    });
    acctAId = acctA.id;
    acctBId = acctB.id;
    const orgA = await prisma.organization.create({
      data: { name: `C10 Org A ${run10}`, createdByAccountId: acctAId },
    });
    const orgB = await prisma.organization.create({
      data: { name: `C10 Org B ${run10}`, createdByAccountId: acctBId },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    for (const [orgId, acctId, ref] of [
      [orgAId, acctAId, 'A'],
      [orgBId, acctBId, 'B'],
    ] as const) {
      const meeting = await prisma.meeting.create({
        data: {
          organizationId: orgId,
          type: 'SCHEDULED',
          title: `C10 Meeting ${ref}`,
          timezone: 'Asia/Kolkata',
          durationMinutes: 30,
          hostAccountId: acctId,
          createdByAccountId: acctId,
        },
      });
      const file = await prisma.file.create({
        data: {
          organizationId: orgId,
          meetingId: meeting.id,
          ownerActorType: 'ACCOUNT',
          ownerAccountId: acctId,
          displayName: `doc-${ref}.pdf`,
          declaredType: 'application/pdf',
          lifecycleState: 'ACTIVE',
          correlationId: `c10-file-${ref}`,
        },
      });
      const version = await prisma.fileVersion.create({
        data: {
          organizationId: orgId,
          fileId: file.id,
          versionSequence: 1,
          createdByActorType: 'ACCOUNT',
          createdByAccountId: acctId,
          declaredType: 'application/pdf',
          contentHash: `hash-${ref}`,
          scanStatus: 'PASSED',
          correlationId: `c10-ver-${ref}`,
        },
      });
      const grant = await prisma.fileAccessGrant.create({
        data: {
          organizationId: orgId,
          fileId: file.id,
          subjectType: 'USER',
          subjectAccountId: acctId,
          capability: 'VIEW',
          grantedByActorType: 'ACCOUNT',
          grantedByAccountId: acctId,
          correlationId: `c10-grant-${ref}`,
        },
      });
      const auth = await prisma.fileUploadAuthorization.create({
        data: {
          organizationId: orgId,
          meetingId: meeting.id,
          fileId: file.id,
          versionSequence: 1,
          requestedByActorType: 'ACCOUNT',
          requestedByAccountId: acctId,
          declaredType: 'application/pdf',
          tokenHash: `uptokhash-${ref}-${run10}`,
          expiresAt: new Date(Date.now() + 60_000),
          correlationId: `c10-auth-${ref}`,
        },
      });
      const accessEvent = await prisma.fileAccessEvent.create({
        data: {
          organizationId: orgId,
          fileId: file.id,
          fileVersionId: version.id,
          meetingId: meeting.id,
          eventType: 'UPLOADED',
          actorType: 'ACCOUNT',
          actorAccountId: acctId,
          correlationId: `c10-acc-${ref}`,
        },
      });
      if (ref === 'A') {
        fileAId = file.id;
      } else {
        fileBId = file.id;
        versionBId = version.id;
        grantBId = grant.id;
        authBId = auth.id;
        accessEventBId = accessEvent.id;
      }
    }

    tenantA = createTenantClient(prisma, orgAId);
  });

  afterAll(async () => {
    // FileAccessEvent + FileVersion (with a contentHash) are append-only (feature
    // 010 triggers); bypass the BEFORE-DELETE trigger for test teardown only.
    await forceDeleteAppendOnly(prisma, 'FileAccessEvent', [orgAId, orgBId]);
    await prisma.fileUploadAuthorization.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.fileAccessGrant.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await forceDeleteAppendOnly(prisma, 'FileVersion', [orgAId, orgBId]);
    await prisma.file.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.meeting.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
    await prisma.account.deleteMany({ where: { id: { in: [acctAId, acctBId] } } });
    await prisma.$disconnect();
  });

  it('injects organizationId on reads for each file model', async () => {
    expect((await tenantA.file.findMany()).every((r) => r.organizationId === orgAId)).toBe(true);
    expect((await tenantA.fileVersion.findMany()).every((r) => r.organizationId === orgAId)).toBe(
      true,
    );
    expect(
      (await tenantA.fileAccessGrant.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect(
      (await tenantA.fileUploadAuthorization.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect(
      (await tenantA.fileAccessEvent.findMany()).every((r) => r.organizationId === orgAId),
    ).toBe(true);
    expect((await tenantA.file.findMany()).length).toBeGreaterThan(0);
  });

  it('makes foreign file rows invisible (404-shaped)', async () => {
    expect(await tenantA.file.findUnique({ where: { id: fileBId } })).toBeNull();
    expect(await tenantA.fileVersion.findUnique({ where: { id: versionBId } })).toBeNull();
    expect(await tenantA.fileAccessGrant.findUnique({ where: { id: grantBId } })).toBeNull();
    expect(await tenantA.fileUploadAuthorization.findUnique({ where: { id: authBId } })).toBeNull();
    expect(await tenantA.fileAccessEvent.findUnique({ where: { id: accessEventBId } })).toBeNull();
    expect(fileAId).not.toBe(fileBId);
  });

  it('throws TenantIsolationError on explicit cross-org addressing of a file model', async () => {
    await expect(tenantA.file.findMany({ where: { organizationId: orgBId } })).rejects.toThrow(
      TenantIsolationError,
    );
    await expect(
      tenantA.fileAccessEvent.create({
        data: {
          organizationId: orgBId,
          fileId: fileBId,
          meetingId: `sneaky-${run10}`,
          eventType: 'ACCESS_DENIED',
          actorType: 'ACCOUNT',
          actorAccountId: acctBId,
          reason: 'not_permitted',
          correlationId: `c10-sneaky-${run10}`,
        },
      }),
    ).rejects.toThrow(TenantIsolationError);
  });

  it('updateMany cannot touch foreign file rows', async () => {
    const updated = await tenantA.file.updateMany({
      where: { id: fileBId },
      data: { legalHold: true },
    });
    expect(updated.count).toBe(0);
  });
});

/**
 * T006 (feature 011) — tenant scoping for the two new niche-template models. Two
 * orgs seeded; org A's tenant client must inject organizationId on reads/writes
 * for MeetingTemplate + MeetingRequiredStep and treat org B's rows as invisible /
 * un-addressable (Article VII).
 */
describe('createTenantClient — feature 011 niche-template models', () => {
  const run11 = randomUUID().slice(0, 8);
  let prisma: PrismaClient;
  let tenantA: TenantClient;
  let orgAId: string;
  let orgBId: string;
  let acctAId: string;
  let acctBId: string;
  let meetingBId: string;
  let templateBId: string;

  beforeAll(async () => {
    prisma = createPrismaClient();
    const acctA = await prisma.account.create({
      data: { email: `t11-a-${run11}@test.invalid`, displayName: 'A', passwordHash: 'x' },
    });
    const acctB = await prisma.account.create({
      data: { email: `t11-b-${run11}@test.invalid`, displayName: 'B', passwordHash: 'x' },
    });
    acctAId = acctA.id;
    acctBId = acctB.id;
    const orgA = await prisma.organization.create({
      data: { name: `T11 Org A ${run11}`, createdByAccountId: acctAId },
    });
    const orgB = await prisma.organization.create({
      data: { name: `T11 Org B ${run11}`, createdByAccountId: acctBId },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    for (const [orgId, acctId, ref] of [
      [orgAId, acctAId, 'A'],
      [orgBId, acctBId, 'B'],
    ] as const) {
      const meeting = await prisma.meeting.create({
        data: {
          organizationId: orgId,
          type: 'INSTANT',
          title: `T11 ${ref}`,
          timezone: 'Asia/Kolkata',
          durationMinutes: 30,
          hostAccountId: acctId,
          createdByAccountId: acctId,
        },
      });
      if (ref === 'B') meetingBId = meeting.id;

      const template = await prisma.meetingTemplate.create({
        data: {
          organizationId: orgId,
          vertical: 'THERAPY',
          name: `Tele-therapy ${ref}`,
          status: 'ACTIVE',
          config: {},
          createdByAccountId: acctId,
        },
      });
      if (ref === 'B') templateBId = template.id;

      await prisma.meetingRequiredStep.create({
        data: {
          organizationId: orgId,
          meetingId: meeting.id,
          stepType: 'CONSENT',
          status: 'PENDING',
          correlationId: `t11-${ref}-${run11}`,
        },
      });
    }

    tenantA = createTenantClient(prisma, orgAId);
  });

  afterAll(async () => {
    await prisma.meetingRequiredStep.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.meetingTemplate.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.meeting.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
    await prisma.account.deleteMany({ where: { id: { in: [acctAId, acctBId] } } });
    await prisma.$disconnect();
  });

  it('injects organizationId into reads for MeetingTemplate + MeetingRequiredStep', async () => {
    const templates = await tenantA.meetingTemplate.findMany();
    expect(templates.length).toBeGreaterThan(0);
    expect(templates.every((t) => t.organizationId === orgAId)).toBe(true);

    const steps = await tenantA.meetingRequiredStep.findMany();
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.every((s) => s.organizationId === orgAId)).toBe(true);
  });

  it('makes a foreign template invisible to a unique lookup (404-shaped)', async () => {
    const foreign = await tenantA.meetingTemplate.findUnique({
      where: { id: templateBId },
    });
    expect(foreign).toBeNull();
  });

  it('injects organizationId into a template write', async () => {
    const created = await tenantA.meetingTemplate.create({
      data: {
        vertical: 'EDUCATION',
        name: `Seminar ${run11}`,
        config: {},
        createdByAccountId: acctAId,
      } as never,
    });
    expect(created.organizationId).toBe(orgAId);
  });

  it('throws TenantIsolationError on explicit cross-org addressing', async () => {
    await expect(
      tenantA.meetingTemplate.findMany({ where: { organizationId: orgBId } }),
    ).rejects.toThrow(TenantIsolationError);

    await expect(
      tenantA.meetingRequiredStep.create({
        data: {
          organizationId: orgBId,
          meetingId: meetingBId,
          stepType: 'INTAKE',
          correlationId: 'sneaky',
        },
      }),
    ).rejects.toThrow(TenantIsolationError);
  });
});

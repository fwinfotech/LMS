import type { components, paths } from '@repo/conferencing-api-client';
import { HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createOpenApiHttp } from 'openapi-msw';

/**
 * T039 — the single contract-typed mock layer (Article XX): handlers are
 * typed from the generated OpenAPI schema via openapi-msw, so mocks cannot
 * drift from the contract. Error envelopes (not part of the success-typed
 * schema) go through `apiError` + `response.untyped`.
 */
export const http = createOpenApiHttp<paths>({
  baseUrl: 'http://localhost:3000',
});

export const server = setupServer();

/** Binding error envelope from contracts/README.md. */
export function apiError(
  statusCode: number,
  code: string,
  details?: Record<string, unknown>,
): Response {
  return HttpResponse.json(
    {
      statusCode,
      code,
      message: code,
      correlationId: 'test-correlation-id',
      ...(details !== undefined ? { details } : {}),
    },
    { status: statusCode },
  );
}

/** A contract-shaped PublicAccount for tests. */
export function testAccount(
  overrides: Partial<{
    id: string;
    email: string;
    displayName: string;
    emailVerified: boolean;
    mfaEnabled: boolean;
    createdAt: string;
  }> = {},
) {
  return {
    id: '7d8b54a0-0000-4000-8000-000000000001',
    email: 'user@example.test',
    displayName: 'Test User',
    emailVerified: true,
    mfaEnabled: false,
    createdAt: '2026-06-01T00:00:00.000Z',
    ...overrides,
  };
}

/** A contract-shaped MembershipViewDto for tests (feature 002 pickers). */
export function testMember(
  overrides: Partial<components['schemas']['MembershipViewDto']> = {},
): components['schemas']['MembershipViewDto'] {
  return {
    id: 'b6f054a0-0000-4000-8000-00000000000a',
    accountId: '7d8b54a0-0000-4000-8000-000000000002',
    displayName: 'Member One',
    email: 'member@firm.test',
    role: 'HOST',
    status: 'ACTIVE',
    mfaEnabled: false,
    createdAt: '2026-06-01T00:00:00.000Z',
    revokedAt: null,
    ...overrides,
  };
}

/** A contract-shaped DelegationDto for tests. */
export function testDelegation(
  overrides: Partial<components['schemas']['DelegationDto']> = {},
): components['schemas']['DelegationDto'] {
  return {
    id: 'c7a054a0-0000-4000-8000-000000000050',
    hostAccountId: '7d8b54a0-0000-4000-8000-000000000002',
    assistantAccountId: '7d8b54a0-0000-4000-8000-000000000003',
    grantedByAccountId: '7d8b54a0-0000-4000-8000-000000000001',
    createdAt: '2026-06-11T00:00:00.000Z',
    revokedAt: null,
    ...overrides,
  };
}

/** A contract-shaped MeetingSummaryDto for tests. */
export function testMeetingSummary(
  overrides: Partial<components['schemas']['MeetingSummaryDto']> = {},
): components['schemas']['MeetingSummaryDto'] {
  return {
    id: 'd1e054a0-0000-4000-8000-000000000010',
    type: 'SCHEDULED',
    status: 'SCHEDULED',
    title: 'Therapy session',
    timezone: 'Asia/Kolkata',
    durationMinutes: 30,
    hostAccountId: '7d8b54a0-0000-4000-8000-000000000002',
    nextOccurrenceStartsAt: '2026-06-20T10:30:00.000Z',
    createdAt: '2026-06-11T00:00:00.000Z',
    ...overrides,
  };
}

/** A contract-shaped AutoAdmitRuleDto for tests (feature 003). */
export function testAutoAdmitRule(
  overrides: Partial<components['schemas']['AutoAdmitRuleDto']> = {},
): components['schemas']['AutoAdmitRuleDto'] {
  return {
    id: 'd2c054a0-0000-4000-8000-000000000060',
    scope: 'ORG',
    meetingId: null,
    matchRole: 'ASSISTANT',
    matchInviteStatus: null,
    outcome: 'ADMIT',
    enabled: true,
    createdAt: '2026-06-11T00:00:00.000Z',
    ...overrides,
  };
}

/** A contract-shaped PreScreeningGrantDto for tests (feature 003). */
export function testPreScreeningGrant(
  overrides: Partial<components['schemas']['PreScreeningGrantDto']> = {},
): components['schemas']['PreScreeningGrantDto'] {
  return {
    id: 'd3d054a0-0000-4000-8000-000000000070',
    meetingId: 'd1e054a0-0000-4000-8000-000000000010',
    assistantAccountId: '7d8b54a0-0000-4000-8000-000000000003',
    grantedByAccountId: '7d8b54a0-0000-4000-8000-000000000001',
    createdAt: '2026-06-11T00:00:00.000Z',
    revokedAt: null,
    ...overrides,
  };
}

/** A contract-shaped AuditEventViewDto for tests (feature 009). */
export function testAuditEvent(
  overrides: Partial<components['schemas']['AuditEventViewDto']> = {},
): components['schemas']['AuditEventViewDto'] {
  return {
    id: 'e0e054a0-0000-4000-8000-0000000000e1',
    sequence: 42,
    action: 'recording.viewed',
    actor: {
      type: 'ACCOUNT',
      kind: 'member',
      accountId: '7d8b54a0-0000-4000-8000-000000000002',
      displayName: 'Owner One',
    },
    target: { type: 'Recording', id: 'rec-1' },
    oldValue: null,
    newValue: { capability: 'VIEW' },
    correlationId: 'corr-1',
    createdAt: '2026-06-12T10:00:00.000Z',
    ...overrides,
  };
}

/** A contract-shaped intact chain-verification result (feature 009). */
export function testVerificationResult(
  overrides: Partial<components['schemas']['AuditChainVerificationResultDto']> = {},
): components['schemas']['AuditChainVerificationResultDto'] {
  return {
    chainScope: 'ORGANIZATION',
    organizationId: 'c1d054a0-0000-4000-8000-00000000000b',
    intact: true,
    lastVerifiedSequence: 42,
    checkedAt: '2026-06-12T10:05:00.000Z',
    ...overrides,
  };
}

/** A contract-shaped evidence pack for tests (feature 009). */
export function testEvidencePack(
  overrides: Partial<components['schemas']['EvidencePackResponseDto']> = {},
): components['schemas']['EvidencePackResponseDto'] {
  return {
    generatedAt: '2026-06-12T10:30:00.000Z',
    organizationId: 'c1d054a0-0000-4000-8000-00000000000b',
    session: { sessionRef: 'sess-1', meetingRef: 'meet-1' },
    timeline: [testAuditEvent()],
    recording: {
      items: [
        {
          recordingId: 'rec-1',
          status: 'FINALIZED',
          startedBy: { type: 'ACCOUNT', kind: 'member', accountId: 'a1', displayName: 'Dr. Rao' },
          startedAt: '2026-06-12T10:00:00.000Z',
          stoppedAt: '2026-06-12T10:20:00.000Z',
          stopReason: 'HOST_STOPPED',
          contentHash: 'c'.repeat(64),
          integrityVerifiedAt: '2026-06-12T10:21:00.000Z',
          integrityMismatch: false,
          accessTrail: [
            {
              eventType: 'URL_ISSUED',
              actor: { type: 'ACCOUNT', kind: 'member' },
              capability: 'VIEW',
              createdAt: '2026-06-12T10:25:00.000Z',
            },
          ],
        },
      ],
    },
    fileAccess: [],
    consent: [],
    verification: testVerificationResult(),
    ...overrides,
  };
}

/** A contract-shaped OrgMeetingDefaultsDto for tests (feature 014, US1). */
export function testOrgDefaults(
  overrides: Partial<components['schemas']['OrgMeetingDefaultsDto']> = {},
): components['schemas']['OrgMeetingDefaultsDto'] {
  return {
    admissionPolicy: 'WAITING_ROOM',
    recordingDefault: false,
    layoutMode: 'DEFAULT',
    chatEnabled: true,
    screenSharePolicy: 'HOST_ONLY',
    reminderOffsetsMinutes: [10, 60],
    source: 'DEFAULT',
    updatedByAccountId: null,
    updatedAt: null,
    ...overrides,
  };
}

/** A contract-shaped RetentionItemDto for tests (feature 014, US4). */
export function testRetentionItem(
  overrides: Partial<components['schemas']['RetentionItemDto']> = {},
): components['schemas']['RetentionItemDto'] {
  return {
    dataClass: 'RECORDING',
    mode: 'DAYS',
    retentionDays: 30,
    source: 'DEFAULT',
    minDays: 1,
    maxDays: 3650,
    ...overrides,
  };
}

/** The five-class retention list for tests (feature 014, US4). */
export function testRetentionList(): components['schemas']['RetentionListDto'] {
  return {
    items: [
      testRetentionItem({ dataClass: 'CHAT', retentionDays: 90 }),
      testRetentionItem({ dataClass: 'RECORDING', retentionDays: 30 }),
      testRetentionItem({ dataClass: 'FILE', retentionDays: 90 }),
      testRetentionItem({ dataClass: 'ATTENDANCE', retentionDays: null, minDays: 30 }),
      testRetentionItem({
        dataClass: 'AUDIT_LOG',
        mode: 'RETAIN',
        retentionDays: null,
        minDays: 365,
        maxDays: null,
      }),
    ],
  };
}

/** A contract-shaped LegalHoldDto for tests (feature 014, US5). */
export function testLegalHold(
  overrides: Partial<components['schemas']['LegalHoldDto']> = {},
): components['schemas']['LegalHoldDto'] {
  return {
    id: 'f1a054a0-0000-4000-8000-0000000000f1',
    dataClass: 'RECORDING',
    scopeType: 'SESSION',
    scopeId: 'sess-1',
    status: 'ACTIVE',
    reason: 'Litigation hold',
    placedByAccountId: '7d8b54a0-0000-4000-8000-000000000001',
    placedAt: '2026-06-12T10:00:00.000Z',
    liftedByAccountId: null,
    liftedAt: null,
    ...overrides,
  };
}

/** A contract-shaped OperationalHealthDto for tests (feature 014, US3). */
export function testOperationalHealth(
  overrides: Partial<components['schemas']['OperationalHealthDto']> = {},
): components['schemas']['OperationalHealthDto'] {
  return {
    components: [
      { name: 'database', status: 'UP' },
      { name: 'scheduler', status: 'DEGRADED', detail: 'last tick 5m ago' },
    ],
    checkedAt: '2026-06-12T10:05:00.000Z',
    ...overrides,
  };
}

/** A contract-shaped SUPPORT-redacted SessionTimelineResponseDto (feature 014, US3). */
export function testDiagnosticsTimeline(
  overrides: Partial<components['schemas']['SessionTimelineResponseDto']> = {},
): components['schemas']['SessionTimelineResponseDto'] {
  return {
    session: { sessionRef: 'sess-1', meetingRef: 'meet-1' },
    items: [
      testAuditEvent({
        action: 'session.participant_admitted',
        newValue: { participantId: 'p1' },
      }),
      // A chat message with its body REDACTED (the forced SUPPORT profile).
      testAuditEvent({
        id: 'e0e054a0-0000-4000-8000-0000000000e2',
        sequence: 43,
        action: 'chat.message_sent',
        newValue: null,
      }),
    ],
    nextCursor: null,
    ...overrides,
  };
}

/** A contract-shaped DashboardDto for tests (feature 014, US2). */
export function testDashboard(
  overrides: Partial<components['schemas']['DashboardDto']> = {},
): components['schemas']['DashboardDto'] {
  return {
    counts: {
      members: 12,
      upcomingMeetings: 3,
      activeMeetings: 1,
      recordings: 8,
      openComplianceItems: 1,
    },
    recentActivity: [testAuditEvent()],
    health: { score: 86, band: 'GOOD' },
    checklistSummary: { pass: 5, attention: 1 },
    ...overrides,
  };
}

/** A contract-shaped ComplianceDto for tests (feature 014, US6). */
export function testCompliance(
  overrides: Partial<components['schemas']['ComplianceDto']> = {},
): components['schemas']['ComplianceDto'] {
  return {
    health: {
      score: 86,
      band: 'GOOD',
      contributors: [
        { key: 'checklist', weight: 0.7, value: 0.83 },
        { key: 'operationalHealth', weight: 0.3, value: 1 },
      ],
    },
    checklist: {
      items: [
        {
          id: 'retention.configured',
          status: 'PASS',
          explanationKey: 'compliance.retention.ok',
          remediationSection: '/settings/retention',
        },
        {
          id: 'mfa.privileged.enforced',
          status: 'ATTENTION',
          explanationKey: 'compliance.mfa.gap',
          remediationSection: '/members',
        },
      ],
      summary: { pass: 1, attention: 1 },
    },
    ...overrides,
  };
}

/** A contract-shaped SessionRosterDto for tests (feature 004). */
export function testSessionRoster(
  overrides: Partial<components['schemas']['SessionRosterDto']> = {},
): components['schemas']['SessionRosterDto'] {
  return {
    meetingId: 'd1e054a0-0000-4000-8000-000000000010',
    mode: 'CONSULTATION',
    roster: [
      {
        participantId: 'p1a054a0-0000-4000-8000-000000000060',
        displayName: 'Asha Client',
        role: 'PARTICIPANT',
        connectionState: 'CONNECTED',
        micMuted: false,
        cameraOn: true,
        listenOnly: false,
        qualityLevel: 'GOOD',
      },
    ],
    connectedCount: 1,
    ...overrides,
  };
}

/** Contract-shaped billing fixtures (feature 015, US1/US4/US6/US7). */
export function testSubscriptionView(
  overrides: Partial<components['schemas']['SubscriptionViewDto']> = {},
): components['schemas']['SubscriptionViewDto'] {
  return {
    planKey: 'therapy_pro',
    status: 'TRIALING',
    seats: 5,
    seatAllowance: 7,
    activeMembers: 4,
    trialEndsAt: '2026-06-27T00:00:00.000Z',
    currentPeriodStart: null,
    currentPeriodEnd: null,
    pastDueSince: null,
    hasPaymentMethod: true,
    paymentMethodHint: { brand: 'visa', last4: '4242' },
    ...overrides,
  };
}

export function testSeatsView(
  overrides: Partial<components['schemas']['SeatsViewDto']> = {},
): components['schemas']['SeatsViewDto'] {
  return {
    baseSeats: 5,
    seatAllowance: 7,
    activeMembers: 4,
    grants: [],
    ...overrides,
  };
}

export function testAddOnsList(
  overrides: Partial<components['schemas']['AddOnsListDto']> = {},
): components['schemas']['AddOnsListDto'] {
  return {
    items: [
      {
        key: 'compliance_pack',
        name: 'billing.addon.compliance.name',
        priceMinor: 49900,
        status: 'DISABLED',
        features: ['compliance_pack', 'legal_hold'],
      },
    ],
    ...overrides,
  };
}

export function testInvoiceList(
  overrides: Partial<components['schemas']['InvoiceListDto']> = {},
): components['schemas']['InvoiceListDto'] {
  return {
    items: [
      {
        id: 'a1f054a0-0000-4000-8000-000000000099',
        invoiceNumber: 'INV-2026-000123',
        status: 'ISSUED',
        periodStart: '2026-06-01T00:00:00.000Z',
        periodEnd: '2026-06-30T23:59:59.999Z',
        currency: 'INR',
        subtotalMinor: 499500,
        taxRatePercent: 18,
        taxAmountMinor: 89910,
        totalMinor: 589410,
        gstin: null,
        placeOfSupply: null,
        isInterState: false,
        cgstMinor: 44955,
        sgstMinor: 44955,
        igstMinor: 0,
        supplierGstin: null,
        supplierStateCode: null,
        placeOfSupplyStateCode: null,
        financialYear: 'FY2026-27',
        issuedAt: '2026-06-01T00:05:00.000Z',
      },
    ],
    nextCursor: null,
    ...overrides,
  };
}

export function testEntitlementsView(
  overrides: Partial<components['schemas']['EntitlementsViewDto']> = {},
): components['schemas']['EntitlementsViewDto'] {
  return {
    status: 'TRIALING',
    seatAllowance: 7,
    limits: {
      maxDurationMinutes: null,
      maxConcurrentActiveMeetings: 10,
      maxRoomParticipants: 50,
      maxMediaParticipants: 50,
      fileMaxSizeBytes: 104857600,
      fileAllowedMimeTypes: null,
      maxSeats: 100,
    },
    features: ['recording', 'attendance_certificates'],
    ...overrides,
  };
}

export function testPlanCatalog(
  overrides: Partial<components['schemas']['PlanCatalogDto']> = {},
): components['schemas']['PlanCatalogDto'] {
  return {
    currency: 'INR',
    plans: [
      {
        key: 'therapy_pro',
        name: 'billing.plan.therapyPro.name',
        description: null,
        vertical: 'therapy',
        interval: 'MONTH',
        perSeatPriceMinor: 99900,
        flatPriceMinor: 0,
        baseSeats: 5,
        entitlements: { limits: {}, features: ['recording'] },
      },
    ],
    addOns: [
      {
        key: 'compliance_pack',
        name: 'billing.addon.compliance.name',
        description: null,
        priceMinor: 49900,
        entitlements: { limits: {}, features: ['compliance_pack'] },
      },
    ],
    ...overrides,
  };
}

/** A contract-shaped BrandingSettingsDto for tests (feature 017). */
export function testBrandingSettings(
  overrides: Partial<components['schemas']['BrandingSettingsDto']> = {},
): components['schemas']['BrandingSettingsDto'] {
  return {
    source: 'DEFAULT',
    logo: null,
    palette: { primary: '#1f5fbf', accent: '#1f5fbf', surface: '#ffffff' },
    roomNamePattern: null,
    emailBranding: {
      brandName: '',
      footerText: '',
      logoPlacement: 'left',
      useThemeColors: false,
    },
    joinPageConfig: { headline: '', subtext: '', showLogo: true },
    starterTheme: 'NONE',
    whiteLabel: false,
    effectiveWhiteLabel: false,
    appliedTheme: {
      tokens: {
        primary: '#1f5fbf',
        onPrimary: '#ffffff',
        surface: '#ffffff',
        onSurface: '#1a1a1a',
        accent: '#1f5fbf',
        onAccent: '#ffffff',
        focus: '#1f5fbf',
      },
      adjustments: [],
    },
    version: 1,
    updatedByAccountId: null,
    updatedAt: null,
    ...overrides,
  };
}

/** A contract-shaped AnalyticsReportDto for tests (feature 018). */
export function testAnalyticsReport(
  overrides: Partial<components['schemas']['AnalyticsReportDto']> = {},
): components['schemas']['AnalyticsReportDto'] {
  return {
    asOf: '2026-06-14T09:40:00.000Z',
    freshnessWindowSeconds: 900,
    timezone: 'Asia/Kolkata',
    range: { from: '2026-05-15', to: '2026-06-14' },
    scope: 'org',
    series: [
      {
        metricKey: 'meeting.held',
        dimension: '_all',
        points: [
          { date: '2026-06-13', value: 12 },
          { date: '2026-06-14', value: 8 },
        ],
      },
      {
        metricKey: 'noShow.rate',
        dimension: '_all',
        points: [{ date: '2026-06-13', suppressed: true }],
      },
    ],
    totals: [
      { metricKey: 'meeting.held', value: 20 },
      { metricKey: 'noShow.rate', suppressed: true },
    ],
    ...overrides,
  };
}

/** A contract-shaped empty AnalyticsReportDto for tests (empty-range state). */
export function testEmptyAnalyticsReport(): components['schemas']['AnalyticsReportDto'] {
  return testAnalyticsReport({ series: [], totals: [] });
}

/** A contract-shaped BrandingPreviewResultDto for tests (feature 017). */
export function testBrandingPreview(
  overrides: Partial<components['schemas']['BrandingPreviewResultDto']> = {},
): components['schemas']['BrandingPreviewResultDto'] {
  return {
    appliedTheme: {
      tokens: {
        primary: '#1f5fbf',
        onPrimary: '#ffffff',
        surface: '#ffffff',
        onSurface: '#1a1a1a',
        accent: '#1f5fbf',
        onAccent: '#ffffff',
        focus: '#1f5fbf',
      },
      adjustments: [],
    },
    safe: true,
    unsafeToken: null,
    ...overrides,
  };
}

/* ───────────────────────── Feature 019 — integrations ─────────────────────────
 * Contract-driven mocks (Article XX) for the credentials/webhooks/calendar surfaces:
 * the once-shown `secret` (issue/rotate) + `signingSecret` (webhook register), a
 * RETRYING + a FAILED delivery row with attempt counts + last response code, and the
 * event-catalog list. Pages render + test ahead of / independent of the live API. */

/** A contract-shaped machine-credential list item (never the secret). */
export function testCredentialItem(
  overrides: Partial<components['schemas']['CredentialItemDto']> = {},
): components['schemas']['CredentialItemDto'] {
  return {
    id: 'a9c054a0-0000-4000-8000-000000000201',
    keyId: 'vmk_live_001',
    kind: 'API_KEY',
    label: 'CRM sync key',
    mappedRole: 'HOST',
    permissionSubset: ['meeting:create', 'meeting:read'],
    status: 'ACTIVE',
    lastUsedAt: '2026-06-13T09:00:00.000Z',
    expiresAt: null,
    createdAt: '2026-06-12T08:00:00.000Z',
    ...overrides,
  };
}

/** A contract-shaped issued credential WITH the once-shown plaintext secret. */
export function testIssuedCredential(
  overrides: Partial<components['schemas']['IssuedCredentialDto']> = {},
): components['schemas']['IssuedCredentialDto'] {
  return {
    id: 'a9c054a0-0000-4000-8000-000000000201',
    keyId: 'vmk_live_001',
    kind: 'API_KEY',
    label: 'CRM sync key',
    mappedRole: 'HOST',
    permissionSubset: ['meeting:create', 'meeting:read'],
    status: 'ACTIVE',
    secret: 'vmk_live_001.s3cr3t-shown-once-aBcDeFgH',
    expiresAt: null,
    createdAt: '2026-06-12T08:00:00.000Z',
    ...overrides,
  };
}

/** A contract-shaped webhook subscription list item (never the secret). */
export function testWebhookSubscription(
  overrides: Partial<components['schemas']['WebhookSubscriptionItemDto']> = {},
): components['schemas']['WebhookSubscriptionItemDto'] {
  return {
    id: 'b1c054a0-0000-4000-8000-000000000301',
    url: 'https://hooks.example.test/videomeet',
    eventTypes: ['meeting.created', 'recording.ready'],
    status: 'ENABLED',
    createdAt: '2026-06-12T08:10:00.000Z',
    ...overrides,
  };
}

/** A contract-shaped issued subscription WITH the once-shown signing secret. */
export function testIssuedWebhookSubscription(
  overrides: Partial<components['schemas']['IssuedWebhookSubscriptionDto']> = {},
): components['schemas']['IssuedWebhookSubscriptionDto'] {
  return {
    id: 'b1c054a0-0000-4000-8000-000000000301',
    url: 'https://hooks.example.test/videomeet',
    eventTypes: ['meeting.created', 'recording.ready'],
    status: 'ENABLED',
    signingSecret: 'whsec_shown-once-1234567890abcdef',
    createdAt: '2026-06-12T08:10:00.000Z',
    ...overrides,
  };
}

/** The subscribable event-type catalog (the multiselect source of truth). */
export function testEventCatalog(): components['schemas']['EventCatalogDto'] {
  return {
    eventTypes: [
      'meeting.created',
      'meeting.updated',
      'meeting.cancelled',
      'session.started',
      'session.ended',
      'recording.ready',
      'consent.accepted',
    ],
  };
}

/** A contract-shaped webhook delivery row (status/attempt/lastResponseCode). */
export function testWebhookDelivery(
  overrides: Partial<components['schemas']['WebhookDeliveryItemDto']> = {},
): components['schemas']['WebhookDeliveryItemDto'] {
  return {
    id: 'c2c054a0-0000-4000-8000-000000000401',
    subscriptionId: 'b1c054a0-0000-4000-8000-000000000301',
    eventType: 'meeting.created',
    idempotencyKey: 'idem-401',
    status: 'DELIVERED',
    attempt: 1,
    lastResponseCode: 200,
    deliveredAt: '2026-06-13T09:01:00.000Z',
    failedAt: null,
    replayOfDeliveryId: null,
    createdAt: '2026-06-13T09:00:30.000Z',
    ...overrides,
  };
}

/** A contract-shaped delivery detail (with per-attempt log + minimum payload). */
export function testWebhookDeliveryDetail(
  overrides: Partial<components['schemas']['WebhookDeliveryDetailDto']> = {},
): components['schemas']['WebhookDeliveryDetailDto'] {
  return {
    ...testWebhookDelivery(),
    payload: {
      id: 'c2c054a0-0000-4000-8000-000000000401',
      type: 'meeting.created',
      occurredAt: '2026-06-13T09:00:00.000Z',
    },
    attempts: [
      {
        attemptNumber: 1,
        responseCode: 200,
        outcome: 'SUCCESS',
        occurredAt: '2026-06-13T09:01:00.000Z',
      },
    ],
    ...overrides,
  };
}

/** A contract-shaped calendar connection. */
export function testCalendarConnection(
  overrides: Partial<components['schemas']['CalendarConnectionDto']> = {},
): components['schemas']['CalendarConnectionDto'] {
  return {
    id: 'd3c054a0-0000-4000-8000-000000000501',
    provider: 'GOOGLE',
    status: 'CONNECTED',
    accountLabel: 'practice@firm.test',
    createdAt: '2026-06-12T08:20:00.000Z',
    ...overrides,
  };
}

/**
 * The default contract-shaped happy-path handlers for the three integration surfaces.
 * Tests `server.use(...integrationHandlers())` then override individual ops as needed.
 * Includes the once-shown secret/signingSecret, a RETRYING + a FAILED delivery row
 * (with attempt counts + last response code), and the event-catalog list.
 */
export function integrationHandlers() {
  return [
    // ── Credentials ──────────────────────────────────────────────────────────
    http.get('/orgs/{orgId}/integrations/credentials', ({ response }) =>
      response(200).json({ items: [testCredentialItem()], nextCursor: null }),
    ),
    http.post('/orgs/{orgId}/integrations/credentials', ({ response }) =>
      response(201).json(testIssuedCredential()),
    ),
    http.post('/orgs/{orgId}/integrations/credentials/{id}/rotate', ({ response }) =>
      response(200).json(
        testIssuedCredential({
          keyId: 'vmk_live_002',
          secret: 'vmk_live_002.r0t4t3d-shown-once-XyZ',
        }),
      ),
    ),
    http.post('/orgs/{orgId}/integrations/credentials/{id}/revoke', ({ response }) =>
      response(200).json(testCredentialItem({ status: 'REVOKED', lastUsedAt: null })),
    ),
    http.patch('/orgs/{orgId}/integrations/credentials/{id}/scope', ({ response }) =>
      response(200).json(testCredentialItem({ permissionSubset: ['meeting:read'] })),
    ),
    // ── Webhooks ─────────────────────────────────────────────────────────────
    http.get('/orgs/{orgId}/integrations/webhooks/event-catalog', ({ response }) =>
      response(200).json(testEventCatalog()),
    ),
    http.get('/orgs/{orgId}/integrations/webhooks', ({ response }) =>
      response(200).json({ items: [testWebhookSubscription()], nextCursor: null }),
    ),
    http.post('/orgs/{orgId}/integrations/webhooks', ({ response }) =>
      response(201).json(testIssuedWebhookSubscription()),
    ),
    http.patch('/orgs/{orgId}/integrations/webhooks/{id}', ({ response }) =>
      response(200).json(testWebhookSubscription({ status: 'DISABLED' })),
    ),
    http.delete('/orgs/{orgId}/integrations/webhooks/{id}', ({ response }) =>
      response(204).empty(),
    ),
    http.get('/orgs/{orgId}/integrations/webhooks/deliveries', ({ response }) =>
      response(200).json({
        items: [
          testWebhookDelivery(),
          testWebhookDelivery({
            id: 'c2c054a0-0000-4000-8000-000000000402',
            eventType: 'recording.ready',
            idempotencyKey: 'idem-402',
            status: 'RETRYING',
            attempt: 2,
            lastResponseCode: 503,
            deliveredAt: null,
          }),
          testWebhookDelivery({
            id: 'c2c054a0-0000-4000-8000-000000000403',
            eventType: 'session.ended',
            idempotencyKey: 'idem-403',
            status: 'FAILED',
            attempt: 6,
            lastResponseCode: 500,
            deliveredAt: null,
            failedAt: '2026-06-13T09:30:00.000Z',
          }),
        ],
        nextCursor: null,
      }),
    ),
    http.get('/orgs/{orgId}/integrations/webhooks/deliveries/{id}', ({ response }) =>
      response(200).json(testWebhookDeliveryDetail()),
    ),
    http.post('/orgs/{orgId}/integrations/webhooks/deliveries/{id}/replay', ({ response }) =>
      response(202).json({
        deliveryId: 'c2c054a0-0000-4000-8000-000000000404',
        replayOfDeliveryId: 'c2c054a0-0000-4000-8000-000000000403',
        status: 'PENDING',
      }),
    ),
    // ── Calendar ─────────────────────────────────────────────────────────────
    http.get('/orgs/{orgId}/integrations/calendar', ({ response }) =>
      response(200).json({ items: [testCalendarConnection()] }),
    ),
    http.post('/orgs/{orgId}/integrations/calendar/connect', ({ response }) =>
      response(201).json(testCalendarConnection()),
    ),
    http.post('/orgs/{orgId}/integrations/calendar/{id}/disconnect', ({ response }) =>
      response(200).json(testCalendarConnection({ status: 'DISCONNECTED' })),
    ),
  ];
}

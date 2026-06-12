import { HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createOpenApiHttp } from 'openapi-msw';
import type { components, paths } from '@repo/api-client';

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
            { eventType: 'URL_ISSUED', actor: { type: 'ACCOUNT', kind: 'member' }, capability: 'VIEW', createdAt: '2026-06-12T10:25:00.000Z' },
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

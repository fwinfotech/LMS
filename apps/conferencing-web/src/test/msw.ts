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

/** A contract-shaped PublicBrandingDto for tests (feature 017). */
export function testPublicBranding(
  overrides: Partial<components['schemas']['PublicBrandingDto']> = {},
): components['schemas']['PublicBrandingDto'] {
  return {
    organizationName: 'Acme Clinic',
    logoUrl: null,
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
    },
    joinPageConfig: { showLogo: true },
    roomNameLabel: 'Acme Clinic',
    whiteLabel: false,
    ...overrides,
  };
}

/**
 * The DEFAULT public-branding resolve handler — registered on the server so the
 * branded join page AND the themed in-call chrome (which both call
 * `/branding/join/resolve` on mount, feature 017) always get the safe-default
 * branding unless a test overrides it. It survives `server.resetHandlers()`
 * (it is part of the server's initial handler set), so the existing 002–013
 * session/join tests do not see an unhandled-request error.
 */
export function defaultBrandingResolveHandler() {
  return http.post('/branding/join/resolve', ({ response }) =>
    response(200).json(testPublicBranding()),
  );
}

export const server = setupServer(defaultBrandingResolveHandler());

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

/** A contract-shaped MeetingDto for tests (feature 002). */
export function testMeeting(
  overrides: Partial<components['schemas']['MeetingDto']> = {},
): components['schemas']['MeetingDto'] {
  return {
    id: 'd1e054a0-0000-4000-8000-000000000010',
    organizationId: 'c1d054a0-0000-4000-8000-00000000000b',
    type: 'SCHEDULED',
    status: 'SCHEDULED',
    title: 'Therapy session',
    timezone: 'Asia/Kolkata',
    durationMinutes: 30,
    hostAccountId: '7d8b54a0-0000-4000-8000-000000000001',
    createdByAccountId: '7d8b54a0-0000-4000-8000-000000000001',
    admissionPolicy: 'WAITING_ROOM',
    recordingDefault: false,
    layoutMode: 'GALLERY',
    templateId: null,
    requiredSteps: [],
    recurrence: null,
    createdAt: '2026-06-11T00:00:00.000Z',
    updatedAt: '2026-06-11T00:00:00.000Z',
    startedAt: null,
    endedAt: null,
    cancelledAt: null,
    ...overrides,
  };
}

/** A contract-shaped OccurrenceDto for tests. */
export function testOccurrence(
  overrides: Partial<components['schemas']['OccurrenceDto']> = {},
): components['schemas']['OccurrenceDto'] {
  return {
    id: 'e1f054a0-0000-4000-8000-000000000020',
    meetingId: 'd1e054a0-0000-4000-8000-000000000010',
    startsAt: '2026-06-20T10:30:00.000Z',
    durationMinutes: 30,
    timezone: 'Asia/Kolkata',
    status: 'SCHEDULED',
    sequence: 0,
    isOverride: false,
    originalStartsAt: null,
    ...overrides,
  };
}

/** A contract-shaped JoinLinkDto for tests. */
export function testJoinLink(
  overrides: Partial<components['schemas']['JoinLinkDto']> = {},
): components['schemas']['JoinLinkDto'] {
  return {
    id: 'f1a054a0-0000-4000-8000-000000000030',
    role: 'PARTICIPANT',
    meetingId: 'd1e054a0-0000-4000-8000-000000000010',
    occurrenceId: null,
    url: 'http://localhost:5173/join/participant-token',
    validFrom: '2026-06-20T10:15:00.000Z',
    validUntil: '2026-06-20T11:15:00.000Z',
    revokedAt: null,
    ...overrides,
  };
}

/** A contract-shaped ArrivalViewDto (host/assistant queue row) for tests. */
export function testArrivalView(
  overrides: Partial<components['schemas']['ArrivalViewDto']> = {},
): components['schemas']['ArrivalViewDto'] {
  return {
    id: 'a2b054a0-0000-4000-8000-000000000040',
    claimedDisplayName: 'Asha Client',
    reasonForVisit: 'Follow-up appointment',
    inviteStatus: 'UNKNOWN',
    arrivedAt: '2026-06-20T10:30:00.000Z',
    waitingMs: 120000,
    state: 'WAITING',
    flags: [],
    decision: null,
    ...overrides,
  };
}

/** A contract-shaped ArrivalSelfDto (participant own status) for tests. */
export function testArrivalSelf(
  overrides: Partial<components['schemas']['ArrivalSelfDto']> = {},
): components['schemas']['ArrivalSelfDto'] {
  return {
    id: 'a2b054a0-0000-4000-8000-000000000040',
    state: 'WAITING',
    inviteStatus: 'UNKNOWN',
    reasonForVisit: 'Follow-up appointment',
    arrivedAt: '2026-06-20T10:30:00.000Z',
    admittedAt: null,
    readmission: false,
    positionInQueue: 1,
    mediaHandoff: null,
    ...overrides,
  };
}

/** A contract-shaped RoomStateDto for tests. */
export function testRoomState(
  overrides: Partial<components['schemas']['RoomStateDto']> = {},
): components['schemas']['RoomStateDto'] {
  return {
    meetingId: 'd1e054a0-0000-4000-8000-000000000010',
    admissionPolicy: 'WAITING_ROOM',
    locked: false,
    lockedAt: null,
    lockedByAccountId: null,
    hostPresent: true,
    waitingCount: 1,
    admittedCount: 0,
    capacity: null,
    ...overrides,
  };
}

/** A contract-shaped MediaTokenResponseDto for tests (feature 004). */
export function testMediaToken(
  overrides: Partial<components['schemas']['MediaTokenResponseDto']> = {},
): components['schemas']['MediaTokenResponseDto'] {
  return {
    mediaToken: 'fake.media.token',
    roomName: 'org_x__mtg_d1e054a0',
    serverUrl: null, // dev/test — media plane unavailable
    participantRole: 'PARTICIPANT',
    capabilities: { canPublish: true, canSubscribe: true, canPublishData: true },
    expiresAt: '2026-06-20T11:00:00.000Z',
    mediaSessionId: 'b1c054a0-0000-4000-8000-000000000050',
    mode: 'CONSULTATION',
    ...overrides,
  };
}

/** A contract-shaped RosterEntryDto for tests (feature 004). */
export function testRosterEntry(
  overrides: Partial<components['schemas']['RosterEntryDto']> = {},
): components['schemas']['RosterEntryDto'] {
  return {
    participantId: 'p1a054a0-0000-4000-8000-000000000060',
    displayName: 'Asha Client',
    role: 'PARTICIPANT',
    connectionState: 'CONNECTED',
    micMuted: true,
    cameraOn: false,
    listenOnly: false,
    qualityLevel: 'GOOD',
    ...overrides,
  };
}

/** A contract-shaped SessionRoomDto for tests (feature 004). */
export function testSessionRoom(
  overrides: Partial<components['schemas']['SessionRoomDto']> = {},
): components['schemas']['SessionRoomDto'] {
  return {
    meetingId: 'd1e054a0-0000-4000-8000-000000000010',
    mediaSessionId: 'b1c054a0-0000-4000-8000-000000000050',
    mode: 'CONSULTATION',
    recordingActive: false,
    selfRole: 'PARTICIPANT',
    roster: [testRosterEntry()],
    capacity: null,
    connectedCount: 1,
    ...overrides,
  };
}

/** A contract-shaped RoomModeDto for tests (feature 004). */
export function testRoomMode(
  overrides: Partial<components['schemas']['RoomModeDto']> = {},
): components['schemas']['RoomModeDto'] {
  return {
    meetingId: 'd1e054a0-0000-4000-8000-000000000010',
    mode: 'CLASS',
    previousMode: 'CONSULTATION',
    changedByActor: 'host:abc',
    changedAt: '2026-06-20T10:45:00.000Z',
    correlationId: 'test-correlation-id',
    ...overrides,
  };
}

const PRESENTER_ID = 'p1a054a0-0000-4000-8000-000000000060';

/** A contract-shaped ActiveShareDto for tests (feature 005). */
export function testActiveShare(
  overrides: Partial<components['schemas']['ActiveShareDto']> = {},
): components['schemas']['ActiveShareDto'] {
  return {
    shareEventId: 'a5e054a0-0000-4000-8000-000000000070',
    presenterParticipantId: PRESENTER_ID,
    presenterDisplayName: 'Asha Client',
    contentType: 'SCREEN',
    startedAt: '2026-06-20T10:50:00.000Z',
    ...overrides,
  };
}

/** A contract-shaped ShareStateDto for tests (feature 005). */
export function testShareState(
  overrides: Partial<components['schemas']['ShareStateDto']> = {},
): components['schemas']['ShareStateDto'] {
  return {
    meetingId: 'd1e054a0-0000-4000-8000-000000000010',
    mediaSessionId: 'b1c054a0-0000-4000-8000-000000000050',
    permissionMode: 'HOST_ONLY',
    maxConcurrentShares: 1,
    canShare: false,
    activeShare: null,
    spotlightParticipantId: null,
    recordingActive: false,
    pendingRequests: [],
    ...overrides,
  };
}

/** A contract-shaped StartShareResponseDto for tests (feature 005). */
export function testStartShareResponse(
  overrides: Partial<components['schemas']['StartShareResponseDto']> = {},
): components['schemas']['StartShareResponseDto'] {
  return {
    shareEventId: 'a5e054a0-0000-4000-8000-000000000070',
    presenterParticipantId: PRESENTER_ID,
    contentType: 'SCREEN',
    startedAt: '2026-06-20T10:50:00.000Z',
    mediaToken: 'fake.augmented.share.token',
    serverUrl: null, // dev/test — media plane unavailable
    replacedShareEventId: null,
    ...overrides,
  };
}

/** A contract-shaped ShareRequestDto for tests (feature 005). */
export function testShareRequest(
  overrides: Partial<components['schemas']['ShareRequestDto']> = {},
): components['schemas']['ShareRequestDto'] {
  return {
    shareEventId: 'a5e054a0-0000-4000-8000-000000000071',
    requesterParticipantId: PRESENTER_ID,
    requestState: 'PENDING',
    requestedAt: '2026-06-20T10:48:00.000Z',
    ...overrides,
  };
}

/** A contract-shaped PendingShareRequestDto for tests (feature 005). */
export function testPendingRequest(
  overrides: Partial<components['schemas']['PendingShareRequestDto']> = {},
): components['schemas']['PendingShareRequestDto'] {
  return {
    shareEventId: 'a5e054a0-0000-4000-8000-000000000071',
    requesterParticipantId: PRESENTER_ID,
    requesterDisplayName: 'Asha Client',
    requestedAt: '2026-06-20T10:48:00.000Z',
    ...overrides,
  };
}

/** A contract-shaped SpotlightDto for tests (feature 005). */
export function testSpotlight(
  overrides: Partial<components['schemas']['SpotlightDto']> = {},
): components['schemas']['SpotlightDto'] {
  return {
    meetingId: 'd1e054a0-0000-4000-8000-000000000010',
    spotlightParticipantId: PRESENTER_ID,
    previousParticipantId: null,
    changedByActor: 'host:abc',
    changedAt: '2026-06-20T10:51:00.000Z',
    correlationId: 'test-correlation-id',
    ...overrides,
  };
}

/** A contract-shaped SharePolicyDto for tests (feature 005). */
export function testSharePolicy(
  overrides: Partial<components['schemas']['SharePolicyDto']> = {},
): components['schemas']['SharePolicyDto'] {
  return {
    meetingId: 'd1e054a0-0000-4000-8000-000000000010',
    permissionMode: 'ALL_PARTICIPANTS',
    previousPermissionMode: 'HOST_ONLY',
    changedByActor: 'host:abc',
    changedAt: '2026-06-20T10:52:00.000Z',
    correlationId: 'test-correlation-id',
    ...overrides,
  };
}

/** A contract-shaped SharePermissionGrantDto for tests (feature 005). */
export function testSharePermissionGrant(
  overrides: Partial<components['schemas']['SharePermissionGrantDto']> = {},
): components['schemas']['SharePermissionGrantDto'] {
  return {
    meetingId: 'd1e054a0-0000-4000-8000-000000000010',
    participantId: PRESENTER_ID,
    resolvedIdentityKey: 'guest:asha',
    grantedByActor: 'host:abc',
    grantedAt: '2026-06-20T10:53:00.000Z',
    revokedAt: null,
    correlationId: 'test-correlation-id',
    ...overrides,
  };
}

const BREAKOUT_MEETING = 'd1e054a0-0000-4000-8000-000000000010';
const BREAKOUT_SESSION = 'bk1054a0-0000-4000-8000-000000000080';
const BREAKOUT_ROOM_A = 'rm1054a0-0000-4000-8000-000000000081';
const BREAKOUT_ROOM_B = 'rm2054a0-0000-4000-8000-000000000082';

/** A contract-shaped InheritedPolicyDto for tests (feature 007). */
export function testInheritedPolicy(
  overrides: Partial<components['schemas']['InheritedPolicyDto']> = {},
): components['schemas']['InheritedPolicyDto'] {
  return {
    recordingActive: false,
    consentRequired: false,
    sharePermissionMode: 'HOST_ONLY',
    ...overrides,
  };
}

/** A contract-shaped BreakoutRoomDto for tests (feature 007). */
export function testBreakoutRoom(
  overrides: Partial<components['schemas']['BreakoutRoomDto']> = {},
): components['schemas']['BreakoutRoomDto'] {
  return {
    id: BREAKOUT_ROOM_A,
    name: 'Group A',
    status: 'OPEN',
    sequence: 0,
    memberCount: 0,
    ...overrides,
  };
}

/** A contract-shaped BreakoutStateDto for tests (feature 007). */
export function testBreakoutState(
  overrides: Partial<components['schemas']['BreakoutStateDto']> = {},
): components['schemas']['BreakoutStateDto'] {
  return {
    meetingId: BREAKOUT_MEETING,
    breakoutSessionId: null,
    status: 'CLOSED',
    openedAt: null,
    rooms: [],
    timer: null,
    inheritedPolicy: testInheritedPolicy(),
    ...overrides,
  };
}

/** An OPEN BreakoutStateDto with two rooms + a host membership map (feature 007). */
export function testOpenBreakoutState(
  overrides: Partial<components['schemas']['BreakoutStateDto']> = {},
): components['schemas']['BreakoutStateDto'] {
  return {
    meetingId: BREAKOUT_MEETING,
    breakoutSessionId: BREAKOUT_SESSION,
    status: 'OPEN',
    openedAt: '2026-06-20T10:30:00.000Z',
    rooms: [
      testBreakoutRoom({ id: BREAKOUT_ROOM_A, name: 'Group A', sequence: 0, memberCount: 1 }),
      testBreakoutRoom({ id: BREAKOUT_ROOM_B, name: 'Group B', sequence: 1, memberCount: 0 }),
    ],
    timer: null,
    inheritedPolicy: testInheritedPolicy(),
    memberships: [
      {
        participantId: 'p1a054a0-0000-4000-8000-000000000060',
        roomId: BREAKOUT_ROOM_A,
        role: 'MEMBER',
        displayName: 'Asha Client',
      },
    ],
    ...overrides,
  };
}

/** A contract-shaped BreakoutTimerDto for tests (feature 007). */
export function testBreakoutTimer(
  overrides: Partial<components['schemas']['BreakoutTimerDto']> = {},
): components['schemas']['BreakoutTimerDto'] {
  return {
    endsAt: '2026-06-20T10:35:00.000Z',
    remainingSec: 120,
    closingWarningAt: '2026-06-20T10:34:00.000Z',
    warningEmitted: false,
    setByActor: 'acct:host',
    ...overrides,
  };
}

/** A contract-shaped MyBreakoutPlacementDto for tests (feature 007). */
export function testMyPlacement(
  overrides: Partial<components['schemas']['MyBreakoutPlacementDto']> = {},
): components['schemas']['MyBreakoutPlacementDto'] {
  return {
    meetingId: BREAKOUT_MEETING,
    breakoutSessionId: null,
    roomId: null,
    roomName: null,
    role: 'MEMBER',
    mediaToken: null,
    serverUrl: null,
    expiresAt: null,
    roomMembers: [],
    timer: null,
    chatScope: { available: false, channelKey: null },
    ...overrides,
  };
}

export const breakoutIds = {
  meeting: BREAKOUT_MEETING,
  session: BREAKOUT_SESSION,
  roomA: BREAKOUT_ROOM_A,
  roomB: BREAKOUT_ROOM_B,
} as const;

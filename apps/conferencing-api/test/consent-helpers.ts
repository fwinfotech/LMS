import type { Harness, TestOrg } from './helpers.js';
import { api } from './helpers.js';
import {
  beginArrival,
  createWaitingRoomMeeting,
  hostSession,
  participantSession,
} from './lobby-helpers.js';
import type { CreatedMeeting } from './meetings-helpers.js';

/** The seed policy key the tele-therapy meeting links to (template consentNoticeKey). */
export const THERAPY_CONSENT_KEY = 'therapy.telehealth_consent';

/** Author a consent policy (+ v1) via the admin plane. Returns the detail body. */
export async function createConsentPolicy(
  h: Harness,
  org: TestOrg,
  token: string,
  options: {
    key?: string;
    vertical?: 'LEGAL' | 'THERAPY' | 'EDUCATION' | 'FITNESS';
    audienceRole?: string | null;
    name?: string;
    version?: number;
    effectiveFrom?: string;
    bodyByLocale?: Record<string, string>;
  } = {},
) {
  const body: Record<string, unknown> = {
    key: options.key ?? THERAPY_CONSENT_KEY,
    vertical: options.vertical ?? 'THERAPY',
    name: options.name ?? 'Telehealth Session Consent',
    description: 'Consent to a tele-therapy session.',
    version: {
      version: options.version ?? 1,
      effectiveFrom: options.effectiveFrom ?? '2026-01-01T00:00:00.000Z',
      bodyI18nKey: 'consent.therapy.telehealth.body',
      bodyByLocale: options.bodyByLocale ?? {
        en: 'Telehealth consent body',
        hi: 'टेलीहेल्थ सहमति',
      },
      acknowledgmentLabelI18nKey: 'consent.therapy.telehealth.ack',
    },
  };
  if (options.audienceRole !== undefined) {
    body['audienceRole'] = options.audienceRole;
  }
  return api(h, 'POST', `/orgs/${org.orgId}/consent-policies`, { token, body });
}

/** Publish a new version of a policy via the admin plane. */
export async function publishConsentVersion(
  h: Harness,
  org: TestOrg,
  token: string,
  policyId: string,
  options: { version: number; effectiveFrom: string; bodyByLocale?: Record<string, string> },
) {
  return api(h, 'POST', `/orgs/${org.orgId}/consent-policies/${policyId}/versions`, {
    token,
    body: {
      version: options.version,
      effectiveFrom: options.effectiveFrom,
      bodyI18nKey: `consent.therapy.telehealth.body.v${options.version}`,
      bodyByLocale: options.bodyByLocale ?? {
        en: `v${options.version}`,
        hi: `संस्करण ${options.version}`,
      },
      acknowledgmentLabelI18nKey: 'consent.therapy.telehealth.ack',
    },
  });
}

/**
 * Create a meeting that REQUIRES consent for the given policy key: an OPEN-policy meeting
 * (auto-admit) whose appliedTemplateConfig links recording.consentNoticeKey to the policy
 * key AND declares a CONSENT required step. Mirrors how the org links a template to a policy.
 */
export async function createConsentGatedMeeting(
  h: Harness,
  org: TestOrg,
  ownerToken: string,
  consentKey = THERAPY_CONSENT_KEY,
): Promise<CreatedMeeting> {
  const meeting = await createWaitingRoomMeeting(h, org, ownerToken, {
    admissionPolicy: 'OPEN',
  });
  await h.prisma.meeting.update({
    where: { id: meeting.id },
    data: {
      requiredSteps: ['CONSENT'],
      appliedTemplateConfig: {
        recording: { consentNoticeKey: consentKey },
        vertical: 'THERAPY',
      },
    },
  });
  // Also create the CONSENT MeetingRequiredStep row (the 011 enforcement state).
  await h.prisma.meetingRequiredStep.create({
    data: {
      organizationId: org.orgId,
      meetingId: meeting.id,
      stepType: 'CONSENT',
      status: 'PENDING',
      correlationId: 'consent-seed',
    },
  });
  return meeting;
}

/** Admit a participant to a (consent-gated) meeting → returns the guest_session token. */
export async function admittedConsentParticipant(
  h: Harness,
  meeting: CreatedMeeting,
  displayName = 'Therapy Client',
): Promise<string> {
  const sessionToken = await participantSession(h, meeting, displayName);
  const arrival = await beginArrival(h, sessionToken);
  if (arrival.status !== 201) {
    throw new Error(`begin arrival failed: ${arrival.status} ${JSON.stringify(arrival.body)}`);
  }
  return sessionToken;
}

/** An admitted host session token for a meeting. */
export async function admittedConsentHost(h: Harness, meeting: CreatedMeeting): Promise<string> {
  const hostToken = await hostSession(h, meeting);
  await beginArrival(h, hostToken);
  return hostToken;
}

// --- consent REST helpers ----------------------------------------------------

export async function getRequiredConsent(h: Harness, sessionToken: string, meetingId: string) {
  return api(h, 'GET', `/session/${meetingId}/consent/required`, { token: sessionToken });
}

export async function acceptConsent(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  policyVersionId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/consent/accept`, {
    body: { sessionToken, policyVersionId },
  });
}

export async function declineConsent(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  policyVersionId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/consent/decline`, {
    body: { sessionToken, policyVersionId },
  });
}

export async function withdrawConsent(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  policyId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/consent/withdraw`, {
    body: { sessionToken, policyId },
  });
}

export async function mintMediaToken(h: Harness, sessionToken: string) {
  return api(h, 'POST', '/session/media-token', { body: { sessionToken } });
}

export { beginArrival, createWaitingRoomMeeting, hostSession, participantSession };
export type { CreatedMeeting };

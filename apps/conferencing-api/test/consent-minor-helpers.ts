import type { Harness, TestOrg } from './helpers.js';
import { api } from './helpers.js';

/**
 * Feature 023 — admin ceremony + provenance helpers extending consent-helpers.ts. Drives the
 * three consent:manage endpoints (declare age / start ceremony / verify) and an accept that
 * carries acknowledgment provenance.
 */

/** Declare (upsert) a subject's age band via the admin plane. */
export async function declareSubjectAge(
  h: Harness,
  org: TestOrg,
  token: string,
  options: {
    subjectType: 'ACCOUNT' | 'GUEST';
    subjectAccountId?: string;
    subjectGuestId?: string;
    ageBand: 'UNDER_13' | 'AGE_13_17' | 'ADULT' | 'UNKNOWN';
    dateOfBirth?: string;
  },
) {
  const body: Record<string, unknown> = {
    subjectType: options.subjectType,
    ageBand: options.ageBand,
  };
  if (options.subjectAccountId !== undefined) body['subjectAccountId'] = options.subjectAccountId;
  if (options.subjectGuestId !== undefined) body['subjectGuestId'] = options.subjectGuestId;
  if (options.dateOfBirth !== undefined) body['dateOfBirth'] = options.dateOfBirth;
  return api(h, 'POST', `/orgs/${org.orgId}/consent-subject-age`, { token, body });
}

/** Start a guardian-consent ceremony (PENDING, version-pinned) for a policy. */
export async function startGuardianVerification(
  h: Harness,
  org: TestOrg,
  token: string,
  policyId: string,
  options: {
    subjectType: 'ACCOUNT' | 'GUEST';
    subjectAccountId?: string;
    subjectGuestId?: string;
    guardianActorType?: 'ACCOUNT' | 'GUEST' | 'SYSTEM';
    guardianAccountId?: string;
    guardianGuestId?: string;
    guardianRelationship?: string;
    method?: string;
  },
) {
  const body: Record<string, unknown> = {
    subjectType: options.subjectType,
    guardianActorType: options.guardianActorType ?? 'ACCOUNT',
  };
  if (options.subjectAccountId !== undefined) body['subjectAccountId'] = options.subjectAccountId;
  if (options.subjectGuestId !== undefined) body['subjectGuestId'] = options.subjectGuestId;
  if (options.guardianAccountId !== undefined)
    body['guardianAccountId'] = options.guardianAccountId;
  if (options.guardianGuestId !== undefined) body['guardianGuestId'] = options.guardianGuestId;
  if (options.guardianRelationship !== undefined)
    body['guardianRelationship'] = options.guardianRelationship;
  if (options.method !== undefined) body['method'] = options.method;
  return api(h, 'POST', `/orgs/${org.orgId}/consent-policies/${policyId}/guardian-verifications`, {
    token,
    body,
  });
}

/** Complete a guardian ceremony (PENDING → VERIFIED|REJECTED). */
export async function completeGuardianVerification(
  h: Harness,
  org: TestOrg,
  token: string,
  verificationId: string,
  status: 'VERIFIED' | 'REJECTED',
  method?: string,
) {
  const body: Record<string, unknown> = { status };
  if (method !== undefined) body['method'] = method;
  return api(h, 'POST', `/orgs/${org.orgId}/guardian-verifications/${verificationId}/verify`, {
    token,
    body,
  });
}

/** Accept a notice WITH acknowledgment provenance (presentedLocale + text + method). */
export async function acceptConsentWithProvenance(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  policyVersionId: string,
  provenance: {
    presentedLocale?: string;
    acknowledgmentText?: string;
    acknowledgmentMethod?: string;
  },
) {
  const body: Record<string, unknown> = { sessionToken, policyVersionId };
  if (provenance.presentedLocale !== undefined)
    body['presentedLocale'] = provenance.presentedLocale;
  if (provenance.acknowledgmentText !== undefined)
    body['acknowledgmentText'] = provenance.acknowledgmentText;
  if (provenance.acknowledgmentMethod !== undefined)
    body['acknowledgmentMethod'] = provenance.acknowledgmentMethod;
  return api(h, 'POST', `/session/${meetingId}/consent/accept`, { body });
}

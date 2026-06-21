import { api, type Harness, type TestOrg } from './helpers.js';

/**
 * Feature 028 — REST helpers for the meeting-access-hardening surfaces (US1/US2/US4).
 * The admin plane is @OrgScoped (/orgs/:orgId/meetings/:meetingId/access); the @Public
 * in-call host-grant surface is /session/:meetingId/host (the 002 session token in the body).
 */

// --- US1: passcode -----------------------------------------------------------

export async function setPasscode(
  h: Harness,
  org: TestOrg,
  token: string,
  meetingId: string,
  passcode: string,
) {
  return api(h, 'POST', `/orgs/${org.orgId}/meetings/${meetingId}/access/passcode`, {
    token,
    body: { passcode },
  });
}

export async function revokePasscode(
  h: Harness,
  org: TestOrg,
  token: string,
  meetingId: string,
) {
  return api(h, 'DELETE', `/orgs/${org.orgId}/meetings/${meetingId}/access/passcode`, {
    token,
  });
}

// --- US2: link binding -------------------------------------------------------

export async function createBinding(
  h: Harness,
  org: TestOrg,
  token: string,
  meetingId: string,
  body: {
    label: string;
    role: 'HOST' | 'PARTICIPANT';
    occurrenceId?: string;
    withPasscode?: boolean;
    reproofRequired?: boolean;
  },
) {
  return api(h, 'POST', `/orgs/${org.orgId}/meetings/${meetingId}/access/invitees`, {
    token,
    body,
  });
}

export async function listInvitees(
  h: Harness,
  org: TestOrg,
  token: string,
  meetingId: string,
) {
  return api(h, 'GET', `/orgs/${org.orgId}/meetings/${meetingId}/access/invitees`, {
    token,
  });
}

export async function revokeInvitee(
  h: Harness,
  org: TestOrg,
  token: string,
  meetingId: string,
  inviteeId: string,
) {
  return api(
    h,
    'DELETE',
    `/orgs/${org.orgId}/meetings/${meetingId}/access/invitees/${inviteeId}`,
    { token },
  );
}

/** Extract the raw join token from a bound-link URL. */
export function tokenFromUrl(url: string): string {
  const u = new URL(url);
  const token = u.searchParams.get('token');
  if (token === null) throw new Error(`no token in url: ${url}`);
  return token;
}

// --- US4: co-host / host transfer (the @Public in-call surface) --------------

export async function promoteCoHost(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  granteeResolvedIdentityKey: string,
) {
  return api(h, 'POST', `/session/${meetingId}/host/promote`, {
    body: { sessionToken, granteeResolvedIdentityKey },
  });
}

export async function transferPrimaryHost(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  granteeResolvedIdentityKey: string,
) {
  return api(h, 'POST', `/session/${meetingId}/host/transfer`, {
    body: { sessionToken, granteeResolvedIdentityKey },
  });
}

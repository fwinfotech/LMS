import type { OrgRole } from '@repo/shared';
import {
  addMember,
  api,
  type ApiResponse,
  type Harness,
  type TestMember,
  type TestOrg,
} from './helpers.js';

export interface CreatedMeeting {
  id: string;
  occurrences: { id: string; startsAt: string; status: string; sequence: number }[];
  joinLinks: {
    id: string;
    role: 'HOST' | 'PARTICIPANT';
    occurrenceId: string | null;
    url?: string;
  }[];
  status: string;
}

/** Create a meeting through the HTTP API; returns 201 body or throws. */
export async function createMeeting(
  h: Harness,
  org: TestOrg,
  token: string,
  body: Record<string, unknown>,
): Promise<CreatedMeeting> {
  const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
    token,
    body,
  });
  if (res.status !== 201) {
    throw new Error(
      `createMeeting failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  const meeting = res.body['meeting'] as { id: string; status: string };
  return {
    id: meeting.id,
    status: meeting.status,
    occurrences: res.body['occurrences'] as CreatedMeeting['occurrences'],
    joinLinks: res.body['joinLinks'] as CreatedMeeting['joinLinks'],
  };
}

/** Extract the raw join token from a returned join-link URL. */
export function tokenFromUrl(url: string): string {
  const u = new URL(url);
  const token = u.searchParams.get('token');
  if (token === null) throw new Error(`no token in url: ${url}`);
  return token;
}

export function participantLink(m: CreatedMeeting, occurrenceId?: string) {
  const link = m.joinLinks.find(
    (l) =>
      l.role === 'PARTICIPANT' &&
      (occurrenceId === undefined || l.occurrenceId === occurrenceId),
  );
  if (link === undefined || link.url === undefined) {
    throw new Error('no participant link with url');
  }
  return link;
}

export function hostLink(m: CreatedMeeting, occurrenceId?: string) {
  const link = m.joinLinks.find(
    (l) =>
      l.role === 'HOST' &&
      (occurrenceId === undefined || l.occurrenceId === occurrenceId),
  );
  if (link === undefined || link.url === undefined) {
    throw new Error('no host link with url');
  }
  return link;
}

/** A future ISO instant `minutesFromNow` minutes ahead. */
export function futureIso(minutesFromNow: number): string {
  return new Date(Date.now() + minutesFromNow * 60_000).toISOString();
}

export async function addHost(
  h: Harness,
  org: TestOrg,
  displayName = 'Practitioner',
): Promise<TestMember> {
  return addMember(h, org, 'HOST' as OrgRole, { displayName });
}

export type PublicJoinResponse = ApiResponse;

export async function resolveJoin(
  h: Harness,
  token: string,
): Promise<ApiResponse> {
  return api(h, 'POST', '/join/resolve', { body: { token } });
}

export async function participantJoin(
  h: Harness,
  token: string,
  displayName: string,
): Promise<ApiResponse> {
  return api(h, 'POST', '/join/participant', { body: { token, displayName } });
}

export async function hostJoin(h: Harness, token: string): Promise<ApiResponse> {
  return api(h, 'POST', '/join/host', { body: { token } });
}

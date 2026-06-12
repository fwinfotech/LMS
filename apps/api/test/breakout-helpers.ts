import { api, type Harness } from './helpers.js';

/**
 * Feature 007 breakout REST helpers (the 004/005/006 media-helpers pattern). All
 * breakout surfaces are PUBLIC token-in-handler. The session token is sent in the
 * body for POST/PUT/PATCH/DELETE and as a Bearer for GET reads.
 */

export async function openBreakouts(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  rooms: { name: string }[],
  timer?: { durationSec: number },
) {
  return api(h, 'POST', `/session/${meetingId}/breakouts`, {
    body: { sessionToken, rooms, ...(timer !== undefined ? { timer } : {}) },
  });
}

export async function getBreakoutState(
  h: Harness,
  sessionToken: string,
  meetingId: string,
) {
  return api(h, 'GET', `/session/${meetingId}/breakouts`, { token: sessionToken });
}

export async function createBreakoutRoom(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  name: string,
) {
  return api(h, 'POST', `/session/${meetingId}/breakouts/rooms`, {
    body: { sessionToken, name },
  });
}

export async function assignToBreakout(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  participantId: string,
  roomId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/breakouts/assign`, {
    body: { sessionToken, participantId, roomId },
  });
}

export async function moveBreakout(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  participantId: string,
  roomId: string | null,
) {
  return api(h, 'POST', `/session/${meetingId}/breakouts/move`, {
    body: { sessionToken, participantId, roomId },
  });
}

export async function observeBreakout(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  roomId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/breakouts/observe`, {
    body: { sessionToken, roomId },
  });
}

export async function getMyPlacement(
  h: Harness,
  sessionToken: string,
  meetingId: string,
) {
  return api(h, 'GET', `/session/${meetingId}/breakouts/me`, { token: sessionToken });
}

export async function autoAssignBreakouts(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  body:
    | { strategy: 'EVEN' }
    | { groups: { roomId: string; participantIds: string[] }[] }
    | Record<string, unknown>,
) {
  return api(h, 'POST', `/session/${meetingId}/breakouts/auto-assign`, {
    body: { sessionToken, ...body },
  });
}

export async function returnAllBreakouts(
  h: Harness,
  sessionToken: string,
  meetingId: string,
) {
  return api(h, 'DELETE', `/session/${meetingId}/breakouts`, {
    body: { sessionToken },
  });
}

export async function setBreakoutTimer(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  durationSec: number,
) {
  return api(h, 'PUT', `/session/${meetingId}/breakouts/timer`, {
    body: { sessionToken, durationSec },
  });
}

export async function extendBreakoutTimer(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  extendBySec: number,
) {
  return api(h, 'PATCH', `/session/${meetingId}/breakouts/timer`, {
    body: { sessionToken, extendBySec },
  });
}

export async function clearBreakoutTimer(
  h: Harness,
  sessionToken: string,
  meetingId: string,
) {
  return api(h, 'DELETE', `/session/${meetingId}/breakouts/timer`, {
    body: { sessionToken },
  });
}

/** Find the breakout room id by name from a state body (host or participant read). */
export function roomIdByName(
  state: Record<string, unknown>,
  name: string,
): string {
  const rooms = (state['rooms'] as { id: string; name: string }[]) ?? [];
  const room = rooms.find((r) => r.name === name);
  if (room === undefined) throw new Error(`room "${name}" not found in state`);
  return room.id;
}

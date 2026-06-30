/**
 * Live-session view models + defensive mappers (slice 213) and the pure conferencing token-bridge
 * helper. The learner SessionView never carries host-only fields; `joinUrl` is present only when the
 * session is open. Entering the WebRTC room is the conferencing fold's job (Meetings tab).
 */
export interface LiveSessionView {
  id: string;
  courseId: string;
  title: string;
  description: string | null;
  startAt: string;
  expectedDurationMinutes: number;
  state: string;
  joinState: string;
  opensAt: string | null;
  recordingEnabled: boolean;
  joinUrl: string | null;
}

export interface JoinCoordinate {
  joinUrl: string | null;
  recordingNotice: boolean;
}

/** Props passed to the conferencing MeetingsFold — the LMS token bridges the session when present. */
export interface MeetingsFoldProps {
  lmsAccessToken?: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function unwrap(body: unknown): unknown {
  if (isRecord(body) && 'data' in body) return body['data'];
  return body;
}
function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}
function strOrNull(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}
function intOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function toSession(r: Record<string, unknown>): LiveSessionView {
  return {
    id: str(r['id']),
    courseId: str(r['courseId']),
    title: str(r['title']),
    description: strOrNull(r['description']),
    startAt: str(r['startAt']),
    expectedDurationMinutes: intOr(r['expectedDurationMinutes'], 0),
    state: str(r['state']),
    joinState: str(r['joinState']),
    opensAt: strOrNull(r['opensAt']),
    recordingEnabled: r['recordingEnabled'] === true,
    joinUrl: strOrNull(r['joinUrl']),
  };
}

export function mapLiveSessions(body: unknown): LiveSessionView[] {
  const d = unwrap(body);
  const arr = Array.isArray(d) ? d : isRecord(d) && Array.isArray(d['items']) ? d['items'] : [];
  return arr
    .filter(isRecord)
    .map(toSession)
    .filter((sv) => sv.id.length > 0);
}

export function mapLiveSession(body: unknown): LiveSessionView | null {
  const d = unwrap(body);
  if (!isRecord(d)) return null;
  const view = toSession(d);
  return view.id.length > 0 ? view : null;
}

export function mapJoinCoordinate(body: unknown): JoinCoordinate {
  const d = unwrap(body);
  const r = isRecord(d) ? d : {};
  return { joinUrl: strOrNull(r['joinUrl']), recordingNotice: r['recordingNotice'] === true };
}

/**
 * Builds the MeetingsFold props from the current LMS token: the conferencing session is bridged with the
 * unified token when signed in, and omitted (fold shows its own login) when not.
 */
export function meetingsFoldProps(token: string | null): MeetingsFoldProps {
  return token !== null && token.length > 0 ? { lmsAccessToken: token } : {};
}

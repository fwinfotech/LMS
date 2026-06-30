import { MeetingsFold } from 'conferencing-mobile-foldin';
import type { ReactNode } from 'react';

import { meetingsFoldProps } from '../lib/data/live-sessions';
import { getLmsAccessToken } from '../lib/lms-principal';

/**
 * Meetings tab (slice 213): the folded VideoMeet surface, bridged to the LMS principal via the tested
 * `meetingsFoldProps` (TOKEN-BRIDGE invariant). With an LMS token the conferencing session is seeded
 * (opens on the meeting list); without it the fold shows its own login.
 */
export function MeetingsTab(): ReactNode {
  return <MeetingsFold {...meetingsFoldProps(getLmsAccessToken())} />;
}

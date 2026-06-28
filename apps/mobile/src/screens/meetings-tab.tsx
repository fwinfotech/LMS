import { MeetingsFold } from 'conferencing-mobile-foldin';
import type { ReactNode } from 'react';

import { getLmsAccessToken } from '../lib/lms-principal';

/**
 * Meetings tab: the folded VideoMeet surface, bridged to the LMS principal when one is available. With
 * an LMS token the conferencing session is seeded (the tab opens on the meeting list); without — the
 * current state, since apps/mobile has no LMS sign-in yet — it shows VideoMeet's Login.
 */
export function MeetingsTab(): ReactNode {
  const token = getLmsAccessToken();
  return <MeetingsFold {...(token !== null ? { lmsAccessToken: token } : {})} />;
}

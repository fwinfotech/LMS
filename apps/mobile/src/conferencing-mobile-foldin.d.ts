/**
 * Ambient shim for the conferencing-mobile fold-in barrel (mobile fold M3 + auth bridge). apps/mobile
 * imports the real module via a Metro resolveRequest alias to apps/conferencing-mobile/src/foldin.tsx;
 * this declaration is all apps/mobile's tsc sees, so the sibling RN screen source is never compiled
 * under apps/mobile's (slightly different) tsconfig.
 */
declare module 'conferencing-mobile-foldin' {
  import type { ReactNode } from 'react';

  /** The VideoMeet mobile surface (its providers + navigator), mounted in the Meetings tab. With an LMS
   *  access token it bridges into the conferencing session (opens the meeting list); without, it shows
   *  VideoMeet's Login. */
  export function MeetingsFold(props?: { lmsAccessToken?: string }): ReactNode;

  /** Seed the conferencing session from an LMS access token (GET /me via the backend LMS bridge). */
  export function bridgeFromLmsToken(lmsAccessToken: string): Promise<boolean>;
}

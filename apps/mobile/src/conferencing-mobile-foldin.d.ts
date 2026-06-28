/**
 * Ambient shim for the conferencing-mobile fold-in barrel (mobile fold M3). apps/mobile imports the real
 * component via a Metro resolveRequest alias to apps/conferencing-mobile/src/foldin.tsx; this declaration
 * is all apps/mobile's tsc sees, so the sibling RN screen source is never compiled under apps/mobile's
 * (slightly different) tsconfig.
 */
declare module 'conferencing-mobile-foldin' {
  import type { ReactNode } from 'react';

  /** The VideoMeet mobile surface (its providers + navigator), mounted in the Meetings tab. */
  export function MeetingsFold(): ReactNode;
}

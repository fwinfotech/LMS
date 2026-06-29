/**
 * Ambient type shim for the conferencing fold-in barrel (D1). apps/web imports the real module via a
 * Vite/Vitest alias to `apps/conferencing-web/src/foldin.tsx`; this declaration is the ONLY thing
 * apps/web's tsc sees, so the sibling's source is never type-checked under apps/web's stricter config.
 */
declare module 'conferencing-foldin' {
  import type { ReactNode } from 'react';

  export function ConferencingI18nProvider(props: { children: ReactNode }): ReactNode;
  export function bridgeSignIn(accessToken: string): Promise<boolean>;
  export function bridgeSignOut(): void;
  export function bridgedAccessToken(): string | null;
  export function setConferencingApiBaseUrl(url: string): void;
}

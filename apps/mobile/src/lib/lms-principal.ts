/**
 * LMS principal seam for the unified mobile shell (mobile auth bridge). Returns the current LMS access
 * token, which the Meetings tab bridges into the conferencing session (so it opens authenticated on the
 * meeting list) and which a future Workspace runtime will use the same way.
 *
 * apps/mobile does not yet have its own LMS sign-in flow — until it does this returns null, and the
 * Meetings tab shows VideoMeet's own Login. To exercise the bridge against a running backend, inject a
 * token via the LMS_DEV_TOKEN env (Metro inlines process.env at bundle time). The real source is the LMS
 * mobile auth flow (the next increment), which will replace this dev seam.
 */
export function getLmsAccessToken(): string | null {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env;
  const token = env?.['LMS_DEV_TOKEN'];
  return typeof token === 'string' && token !== '' ? token : null;
}

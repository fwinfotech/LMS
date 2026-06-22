import type { Request } from 'express';

/**
 * M4 fold guard-scoping helper. VideoMeet's auth/permission/machine-auth/rate-limit
 * guards are registered as global APP_GUARDs in the merged apps/api process, but they
 * carry VideoMeet-specific authz that must NOT run on Lumen routes. Every conferencing
 * controller is mounted under the `conferencing/` path segment (the M4 route-collision
 * fix), so a global guard can cheaply skip any request that is not a conferencing route.
 *
 * Lumen applies URI versioning with `defaultVersion: '1'`, so conferencing routes resolve
 * under `/v1/conferencing/...`; tests and internal calls may also hit `/conferencing/...`.
 * Both forms are recognised. Matching is done on the URL path so it works in the guard
 * layer (before route params are bound).
 */
const CONFERENCING_SEGMENT = '/conferencing';

export function isConferencingRoute(req: Pick<Request, 'path' | 'url'>): boolean {
  const raw = req.path ?? req.url ?? '';
  // Strip query string if present (url may carry it; path does not).
  const path = raw.split('?')[0] ?? '';
  // Match `/conferencing/...`, `/conferencing`, or any version-prefixed form
  // like `/v1/conferencing/...` (Lumen's defaultVersion applies the /vN segment).
  if (path === CONFERENCING_SEGMENT || path.startsWith(`${CONFERENCING_SEGMENT}/`)) {
    return true;
  }
  // Version-prefixed: /v<digits>/conferencing...
  return /^\/v\d+\/conferencing(\/|$)/.test(path);
}

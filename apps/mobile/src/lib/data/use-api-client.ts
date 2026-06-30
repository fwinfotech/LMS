import type { ApiClient } from '@repo/api-client';
import { useMemo } from 'react';

import { createAuthBridge } from '../../auth/auth-bridge';
import { useAuth } from '../../auth/AuthProvider';
import { buildApiClient } from '../api/lms-client';

/**
 * The typed LMS client bound to the live session (slice 205). Requests carry the bearer + org id and
 * auto-refresh on 401 via the auth bridge. Memoized on the auth callbacks (stable for a session).
 */
export function useApiClient(): ApiClient {
  const { getAccessToken, refresh } = useAuth();
  return useMemo(
    () => buildApiClient(createAuthBridge({ getAccessToken, refresh })),
    [getAccessToken, refresh],
  );
}

import {
  type CompletionSender,
  type IndexFetcher,
  makeCompletionSender,
  makeIndexFetcher,
  type TokenProvider,
} from '../api';
import { getApiOrigin } from './lms-client';

/**
 * The offline fetchers (032/050) wired to the configured host and the LIVE access token. This replaces
 * the `() => null` token provider that previously starved authenticated offline-index / completion
 * requests of their bearer (the critical wiring gap). The App injects `getAccessToken` from auth.
 */
export function wiredIndexFetcher(getToken: TokenProvider): IndexFetcher {
  return makeIndexFetcher(getApiOrigin(), getToken);
}

export function wiredCompletionSender(getToken: TokenProvider): CompletionSender {
  return makeCompletionSender(getApiOrigin(), getToken);
}

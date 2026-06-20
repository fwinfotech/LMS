import { completionKey, type PendingCompletion } from '../offline/sync';
import type { DownloadIndexView } from './offline/types';

/** Returns the current bearer token, or null when signed out. */
export type TokenProvider = () => string | null;

/**
 * Builds the offline-index fetcher (050). GETs a lesson's download index (the set of downloadable items,
 * each with a fresh short-lived 013 signed link) from the new `offline-index` route. The response envelope
 * is `{ data }`; the items' `expiresAt` stay ISO strings and are parsed in the pure core (`planIndex`).
 */
export type IndexFetcher = (courseId: string, lessonId: string) => Promise<DownloadIndexView>;

export const makeIndexFetcher =
  (baseUrl: string, getToken: TokenProvider): IndexFetcher =>
  async (courseId, lessonId) => {
    const token = getToken();
    const res = await fetch(`${baseUrl}/v1/courses/${courseId}/lessons/${lessonId}/offline-index`, {
      method: 'GET',
      headers: {
        'content-type': 'application/json',
        ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
      },
    });
    if (!res.ok) throw new Error(`offline-index ${res.status}`);
    const body = (await res.json()) as { data?: DownloadIndexView } & DownloadIndexView;
    // Tolerate both an enveloped `{ data }` and a bare body.
    return body.data ?? body;
  };

/**
 * Builds the offline replay sender (032). POSTs a lesson completion with the completion key as the
 * Idempotency-Key header, so a retried sync — or a request the server already recorded — settles to a
 * single completion (resolves true on 2xx and on the idempotent 409/conflict the server returns).
 */
export const makeCompletionSender =
  (baseUrl: string, getToken: TokenProvider) =>
  async (item: PendingCompletion): Promise<boolean> => {
    const token = getToken();
    const res = await fetch(
      `${baseUrl}/v1/courses/${item.courseId}/lessons/${item.lessonId}/complete`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'Idempotency-Key': completionKey(item),
          ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
        },
      },
    );
    return res.ok || res.status === 409; // 409 = already completed → treat as synced (idempotent)
  };

export type CompletionSender = ReturnType<typeof makeCompletionSender>;

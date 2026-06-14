import { completionKey, type PendingCompletion } from '../offline/sync';

/** Returns the current bearer token, or null when signed out. */
export type TokenProvider = () => string | null;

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

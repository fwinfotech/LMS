/**
 * Offline progress capture & sync (032, Art. XVI/XIX). A learner can complete lessons offline; the
 * captured events queue locally and replay on reconnect with no loss and no duplication.
 *
 * Idempotency strategy: a completion is keyed by `${courseId}:${lessonId}`. Completing a lesson is
 * inherently idempotent (016 enforces a unique completion per learner+lesson), so the queue dedupes
 * locally on that key and the server dedupes again on replay — a double-tap or a retried sync can never
 * produce two completions. The key doubles as the Idempotency-Key on the replayed request.
 */
export interface PendingCompletion {
  readonly courseId: string;
  readonly lessonId: string;
  readonly capturedAt: number; // epoch ms, supplied by the caller (pure core, no ambient clock)
}

export const completionKey = (c: { courseId: string; lessonId: string }): string =>
  `${c.courseId}:${c.lessonId}`;

/** Collapse duplicates by completion key, keeping the earliest capture (first time the learner finished). */
export const dedupe = (queue: readonly PendingCompletion[]): PendingCompletion[] => {
  const byKey = new Map<string, PendingCompletion>();
  for (const item of queue) {
    const key = completionKey(item);
    const existing = byKey.get(key);
    if (existing === undefined || item.capturedAt < existing.capturedAt) byKey.set(key, item);
  }
  return [...byKey.values()].sort((a, b) => a.capturedAt - b.capturedAt);
};

/** Add a captured completion to the queue (idempotent — re-adding the same lesson is a no-op). */
export const enqueue = (
  queue: readonly PendingCompletion[],
  item: PendingCompletion,
): PendingCompletion[] => dedupe([...queue, item]);

export interface ReplayOutcome {
  readonly remaining: PendingCompletion[];
  readonly synced: number;
}

/**
 * Replay the queue against `send`. Each item that the server accepts (or that it already had — `send`
 * resolves true for an idempotent success) is dropped; items whose send fails are KEPT for the next
 * attempt, so a flaky connection never loses progress. Safe to run repeatedly.
 */
export const replay = async (
  queue: readonly PendingCompletion[],
  send: (item: PendingCompletion) => Promise<boolean>,
): Promise<ReplayOutcome> => {
  const pending = dedupe(queue);
  const remaining: PendingCompletion[] = [];
  let synced = 0;
  for (const item of pending) {
    let ok = false;
    try {
      ok = await send(item);
    } catch {
      ok = false;
    }
    if (ok) synced++;
    else remaining.push(item);
  }
  return { remaining, synced };
};

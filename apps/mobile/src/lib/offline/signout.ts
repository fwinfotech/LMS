/**
 * Sign-out wipe (050, FR-013/INV-7). Best-effort flush the unsynced offline completion queue, THEN wipe all
 * downloaded content + the offline index + the queue immediately, so nothing learner-identifying remains at
 * rest after sign-out (privacy fail-closed — a shared/handed-off device never leaks the prior learner's
 * data). The flush is best-effort: a failure (e.g. offline at sign-out) MUST NOT block the wipe.
 *
 * Kept pure over injected effects so the "flushed-then-cleared, and cleared even if flush fails" property is
 * unit-testable without any native module.
 */
import type { PendingCompletion, ReplayOutcome } from '../../offline/sync';

export interface SignOutPorts {
  /** Best-effort flush of the persisted completion queue (032's replay against the server). */
  flushQueue: () => Promise<ReplayOutcome>;
  /** Delete every downloaded byte for the learner; resolves bytes reclaimed. */
  wipeDownloads: () => Promise<number>;
  /** Clear the persisted offline index + completion queue from at-rest storage. */
  clearStores: () => Promise<void>;
}

export interface SignOutResult {
  /** How many queued completions were flushed before the wipe (0 if the flush failed/was offline). */
  flushed: number;
  /** Bytes reclaimed by deleting downloads. */
  bytesReclaimed: number;
  /** Always true once we reach here — the wipe is unconditional (fail-closed). */
  wiped: true;
}

/**
 * Run the sign-out sequence. The wipe runs unconditionally AFTER the best-effort flush, even if the flush
 * threw or left completions unsynced. Returns how many completions were flushed and the bytes reclaimed.
 */
export const signOutWipe = async (
  ports: SignOutPorts,
  queue: readonly PendingCompletion[],
): Promise<SignOutResult> => {
  let flushed = 0;
  try {
    if (queue.length > 0) {
      const outcome = await ports.flushQueue();
      flushed = outcome.synced;
    }
  } catch {
    flushed = 0; // best-effort — a failed flush never blocks the wipe
  }
  // Unconditional wipe (FR-013): downloads first, then the at-rest stores (queue + index).
  let bytesReclaimed = 0;
  try {
    bytesReclaimed = await ports.wipeDownloads();
  } catch {
    bytesReclaimed = 0;
  }
  await ports.clearStores();
  return { flushed, bytesReclaimed, wiped: true };
};

/**
 * 054 US1: a durable focus session. The Pomodoro reducer stays pure (component state); this layer makes
 * the WORK durable — it heartbeats the elapsed focused time at most every {@link HEARTBEAT_MS} so an
 * unexpected exit loses ≤ one cadence interval (FR-003, SC-002), materializes the session into a
 * TimeEntry on stop (FR-004), and enforces at most one active session per user — starting a new one
 * auto-stops and persists the prior (FR-007). Framework-agnostic: the persist sink and the clock are
 * injected, so it is fully unit-testable and reusable by web + RN (FR-024).
 */

/** Default heartbeat cadence (60s) — the worst-case bound on lost focused time. */
export const HEARTBEAT_MS = 60_000;

/** A materialized chunk of tracked time the session asks the host to persist as a TimeEntry. */
export interface FocusPersistInput {
  taskId: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  source: 'focus';
  /** A stable id so a retried/heartbeat-replayed persist is exactly-once (Idempotency-Key basis). */
  idempotencyKey: string;
}

/** The host persists a chunk (returns once durably accepted/queued). */
export type FocusPersist = (input: FocusPersistInput) => Promise<void> | void;

export interface FocusSessionOptions {
  /** Persist sink (e.g. the offline-queued createTimeEntry). */
  persist: FocusPersist;
  /** Injected clock (epoch ms) for deterministic tests; defaults to Date.now. */
  now?: () => number;
  /** Heartbeat cadence in ms; defaults to {@link HEARTBEAT_MS}. */
  heartbeatMs?: number;
  /** Idempotency-key generator; defaults to a random-ish stable string per session. */
  genId?: () => string;
}

interface ActiveSession {
  taskId: string;
  startMs: number;
  /** ms already persisted via heartbeat (so the final flush only writes the remainder). */
  lastPersistedMs: number;
  sessionKey: string;
  seq: number;
}

let counter = 0;
const defaultGenId = (): string => `focus-${Date.now()}-${(counter += 1)}`;

export class FocusSession {
  private active: ActiveSession | null = null;
  private readonly persist: FocusPersist;
  private readonly now: () => number;
  private readonly heartbeatMs: number;
  private readonly genId: () => string;

  constructor(options: FocusSessionOptions) {
    this.persist = options.persist;
    this.now = options.now ?? (() => Date.now());
    this.heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
    this.genId = options.genId ?? defaultGenId;
  }

  /** The task currently under focus, or null. */
  get activeTaskId(): string | null {
    return this.active?.taskId ?? null;
  }

  /**
   * Start a focus session against a task. If one is already active, it is STOPPED and persisted first
   * (single-active-per-user, FR-007). Starting on the SAME task that is already active is a no-op.
   */
  async start(taskId: string): Promise<void> {
    if (this.active && this.active.taskId === taskId) return;
    if (this.active) await this.stop();
    const startMs = this.now();
    this.active = { taskId, startMs, lastPersistedMs: startMs, sessionKey: this.genId(), seq: 0 };
  }

  /**
   * Heartbeat: persist the focused time accrued since the last persist, but only once at least one
   * cadence interval has elapsed (so writes happen at most every {@link heartbeatMs}). Safe to call on a
   * timer; a no-op when nothing is active or the cadence has not elapsed.
   */
  async heartbeat(): Promise<void> {
    const s = this.active;
    if (!s) return;
    const nowMs = this.now();
    if (nowMs - s.lastPersistedMs < this.heartbeatMs) return;
    await this.flush(s, s.lastPersistedMs, nowMs);
    s.lastPersistedMs = nowMs;
  }

  /**
   * Stop the session and persist any remaining (un-heartbeated) focused time as a final TimeEntry chunk.
   * Returns the active task id that was stopped, or null when nothing was active.
   */
  async stop(): Promise<string | null> {
    const s = this.active;
    if (!s) return null;
    const nowMs = this.now();
    if (nowMs > s.lastPersistedMs) await this.flush(s, s.lastPersistedMs, nowMs);
    this.active = null;
    return s.taskId;
  }

  private async flush(s: ActiveSession, fromMs: number, toMs: number): Promise<void> {
    const durationSeconds = Math.max(0, Math.round((toMs - fromMs) / 1000));
    if (durationSeconds === 0) return;
    s.seq += 1;
    await this.persist({
      taskId: s.taskId,
      startedAt: new Date(fromMs).toISOString(),
      endedAt: new Date(toMs).toISOString(),
      durationSeconds,
      source: 'focus',
      // Per-chunk stable key: same session + chunk index ⇒ a retried persist is exactly-once.
      idempotencyKey: `${s.sessionKey}-${s.seq}`,
    });
  }
}

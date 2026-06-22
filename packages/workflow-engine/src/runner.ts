import { ForbiddenError, QuotaExceededError } from '@repo/novaflow-shared-kernel';

/**
 * NovaFlow workflow sandbox — PRD §8.3 "Sandbox quotas & safety".
 *
 * Enforces the safety quotas for code steps:
 *   - wall-clock timeout (async runaway containment)
 *   - max external calls per run
 *   - deny-by-default egress allow-list
 *   - runaway kill + quarantine
 *   - structured run logs
 *   - determinism (clock + I/O are injected, never read ambiently)
 *
 * HONESTY / KNOWN LIMITATION (follow-up): true VM/CPU isolation requires an
 * out-of-process / isolated runtime such as isolate-vm or Deno isolates. That
 * is a deliberate follow-up and is NOT implemented here.
 *
 * Because this runner executes the step in-process on the same JS event loop,
 * it CANNOT preempt a *synchronous* infinite loop (e.g. `while (true) {}`): a
 * synchronous loop blocks the event loop, so the Promise.race timeout below can
 * never fire. The wall-clock guard therefore applies to ASYNC steps — I/O-bound
 * runaways (e.g. an `await` that never resolves) — which is exactly what the
 * tests exercise.
 *
 * 060 RESOLUTION OF THAT LIMITATION (plan Complexity Tracking): the CPU-bound
 * kill switch the comment above called a follow-up now exists as
 * {@link ./sandbox-host | WorkerSandboxHost} — a `worker_threads` host that runs
 * code OFF the API event loop, so a synchronous runaway is killed by
 * `worker.terminate()` on a host-thread timer (SC-015). This in-process
 * `WorkflowRunner` is retained for TRUSTED first-party workflow steps that hand
 * the caller a live JS closure (a closure cannot cross the worker boundary). All
 * THIRD-PARTY / untrusted code in 060 — connectors, marketplace packages, and
 * webhook payload templating — runs through the worker-isolated `SandboxHost`
 * instead, never through this in-process path (Art. VII: isolate before exposing).
 */

export interface Quotas {
  wallClockMs: number;
  maxExternalCalls: number;
}

/** Deny-by-default egress: only hosts listed here may be reached. */
export interface EgressPolicy {
  allowedDomains: readonly string[];
}

export interface StepContext {
  fetchExternal(url: string): Promise<unknown>;
  log(message: string): void;
}

export interface RunLog {
  steps: string[];
  externalCalls: number;
  durationMs: number;
  status: 'ok' | 'quarantined' | 'error';
  error?: string;
}

export interface RunResult<T> {
  output?: T;
  log: RunLog;
  quarantined: boolean;
}

export interface RunnerDeps {
  now?: () => number;
  fetcher?: (url: string) => Promise<unknown>;
  sleep?: (ms: number) => Promise<void>;
}

const defaultNow = (): number => performance.now();
const defaultFetcher = async (): Promise<unknown> => {
  throw new Error('no fetcher');
};
const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export class WorkflowRunner {
  private readonly now: () => number;
  private readonly fetcher: (url: string) => Promise<unknown>;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(deps?: RunnerDeps) {
    // Clock is injected so tests are deterministic; default is performance.now().
    this.now = deps?.now ?? defaultNow;
    this.fetcher = deps?.fetcher ?? defaultFetcher;
    this.sleep = deps?.sleep ?? defaultSleep;
  }

  async run<T>(
    step: (ctx: StepContext) => Promise<T>,
    quotas: Quotas,
    egress: EgressPolicy,
  ): Promise<RunResult<T>> {
    // Per-run isolated state: each run() is independent, with no shared
    // counters or logs across runs (tenant isolation).
    const steps: string[] = [];
    let externalCalls = 0;

    const ctx: StepContext = {
      fetchExternal: async (url: string): Promise<unknown> => {
        if (externalCalls >= quotas.maxExternalCalls) {
          throw new QuotaExceededError(
            `external call quota exceeded (max ${quotas.maxExternalCalls})`,
          );
        }

        let host: string;
        try {
          host = new URL(url).host;
        } catch {
          throw new ForbiddenError(`invalid egress URL: ${url}`);
        }

        if (!egress.allowedDomains.includes(host)) {
          steps.push(`blocked egress: ${host}`);
          throw new ForbiddenError(`egress not allowed for host: ${host}`);
        }

        externalCalls += 1;
        return await this.fetcher(url);
      },
      log: (message: string): void => {
        steps.push(message);
      },
    };

    const start = this.now();

    try {
      // Wall-clock guard for ASYNC runaways. The injected sleep drives the
      // timeout so tests are deterministic. NOTE: this cannot interrupt a
      // synchronous infinite loop (see file-level comment).
      const output = await Promise.race<T>([
        step(ctx),
        this.sleep(quotas.wallClockMs).then<T>(() => {
          throw new QuotaExceededError('wall-clock limit exceeded');
        }),
      ]);

      const durationMs = this.now() - start;
      return {
        output,
        log: { steps, externalCalls, durationMs, status: 'ok' },
        quarantined: false,
      };
    } catch (err) {
      const durationMs = this.now() - start;

      // A wall-clock breach is a runaway → quarantine the run (no output).
      if (
        err instanceof QuotaExceededError &&
        err.message === 'wall-clock limit exceeded'
      ) {
        return {
          log: {
            steps,
            externalCalls,
            durationMs,
            status: 'quarantined',
            error: err.message,
          },
          quarantined: true,
        };
      }

      // Any other failure (egress ForbiddenError, external-call quota, or an
      // error thrown by the step itself) is caught and surfaced in the
      // structured log rather than rethrown.
      const message = err instanceof Error ? err.message : String(err);
      return {
        log: {
          steps,
          externalCalls,
          durationMs,
          status: 'error',
          error: message,
        },
        quarantined: false,
      };
    }
  }
}

/**
 * Fixed-window rate limiter (used for maxRunsPerMin). The clock is injected so
 * behaviour is fully deterministic in tests. Returns false while the count
 * within the current window is at/over the limit; the window resets once
 * `now()` advances past `windowStart + windowMs`.
 */
export class RateLimiter {
  private readonly maxPerWindow: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private windowStart: number;
  private count: number;

  constructor(maxPerWindow: number, windowMs: number, now: () => number) {
    this.maxPerWindow = maxPerWindow;
    this.windowMs = windowMs;
    this.now = now;
    this.windowStart = now();
    this.count = 0;
  }

  tryAcquire(): boolean {
    const t = this.now();
    if (t - this.windowStart >= this.windowMs) {
      // Window elapsed — start a fresh window anchored at the current time.
      this.windowStart = t;
      this.count = 0;
    }
    if (this.count >= this.maxPerWindow) {
      return false;
    }
    this.count += 1;
    return true;
  }
}

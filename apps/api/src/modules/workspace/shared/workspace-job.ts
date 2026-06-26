/**
 * Background-job scaffolding for the ported NovaFlow workspace domain (Task 6 cutover). The original
 * Fastify sync-server ran four housekeeping loops (presence sweep, attachment reaper, retention sweep,
 * notification delivery) on unref'd setInterval timers. In the consolidated NestJS app they become
 * env-guarded self-scheduling providers — the same pattern the conferencing ChatRetentionSweeper uses,
 * minus a hard dependency on ScheduleModule (which the workspace integration harness does not load).
 *
 * Each sweeper exposes a directly-invocable `runOnce()` so tests drive it deterministically; the interval
 * only starts when WORKSPACE_JOBS_ENABLED=1, so a default api process (and every test) never auto-sweeps.
 * All four jobs are multi-replica safe by their own design (claim-keyed delivery, idempotent soft-deletes,
 * hold-aware tombstoning), so enabling them on more than one replica is safe.
 */
export const workspaceJobsEnabled = (): boolean => process.env.WORKSPACE_JOBS_ENABLED === '1';

/**
 * Start an unref'd interval that runs `run` every `intervalMs`, but only when workspace jobs are enabled.
 * A swallowed rejection keeps a transient failure from killing the loop (each run is independently retried
 * next tick). Returns the timer (or undefined when disabled) so the provider can clear it on destroy.
 */
export function startWorkspaceJob(run: () => Promise<unknown>, intervalMs: number): NodeJS.Timeout | undefined {
  if (!workspaceJobsEnabled()) return undefined;
  const timer = setInterval(() => {
    void run().catch(() => undefined);
  }, intervalMs);
  timer.unref?.();
  return timer;
}

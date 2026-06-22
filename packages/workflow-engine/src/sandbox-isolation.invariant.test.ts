import { describe, expect, it } from 'vitest';

import { WorkerSandboxHost } from './sandbox-host';

/**
 * INVARIANT: sandbox-isolation / event-loop-non-starvation (060 SC-015, Art. VII).
 *
 * A SYNCHRONOUS CPU runaway inside the sandbox is killed within its wall-clock quota AND does NOT
 * block the host event loop: the host stays responsive (its own timers keep firing) while the runaway
 * spins. This is the property the in-process runner could NOT provide (a sync loop blocks the loop, so
 * a Promise.race timeout never fires). Running off the event loop on a worker thread is what makes the
 * structural guarantee hold.
 */
describe('INVARIANT sandbox-isolation / event-loop-non-starvation (SC-015)', () => {
  it('kills a synchronous CPU runaway within its quota', async () => {
    const host = new WorkerSandboxHost();
    const start = Date.now();
    const result = await host.run({
      code: 'while (true) {}', // a synchronous infinite loop — uninterruptible in-process
      quotas: { wallClockMs: 300, maxExternalCalls: 0 },
      egress: { allowedDomains: [] },
    });
    const elapsed = Date.now() - start;
    expect(result.quarantined).toBe(true);
    expect(result.status).toBe('quarantined');
    // Killed close to its quota, not allowed to run unbounded.
    expect(elapsed).toBeLessThan(3000);
  });

  it('the HOST event loop stays responsive while a sync runaway spins (non-starvation)', async () => {
    const host = new WorkerSandboxHost();

    // A host-thread heartbeat: if the host event loop were blocked, these ticks would not advance
    // while the worker spins. Because the runaway is on a separate thread, the host keeps ticking.
    let ticks = 0;
    const beat = setInterval(() => {
      ticks += 1;
    }, 20);
    beat.unref?.();

    const result = await host.run({
      code: 'while (true) {}',
      quotas: { wallClockMs: 250, maxExternalCalls: 0 },
      egress: { allowedDomains: [] },
    });
    clearInterval(beat);

    expect(result.quarantined).toBe(true);
    // The host loop advanced its heartbeat several times during the ~250ms the worker was spinning,
    // proving the runaway never starved the API event loop.
    expect(ticks).toBeGreaterThanOrEqual(3);
  });

  it('an ordinary sandboxed computation returns its output', async () => {
    const host = new WorkerSandboxHost();
    const result = await host.run({
      code: 'return input.a + input.b;',
      input: { a: 2, b: 3 },
      quotas: { wallClockMs: 1000, maxExternalCalls: 0 },
      egress: { allowedDomains: [] },
    });
    expect(result.status).toBe('ok');
    expect(result.output).toBe(5);
  });
});

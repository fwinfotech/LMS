import { describe, expect, it } from 'vitest';

import type { EgressPolicy, Quotas, StepContext } from './runner';
import { RateLimiter, WorkflowRunner } from './runner';

const noEgress: EgressPolicy = { allowedDomains: [] };

describe('WorkflowRunner.run', () => {
  it('runs a successful step: status ok, output and steps captured', async () => {
    let t = 1000;
    const runner = new WorkflowRunner({ now: () => t });

    const quotas: Quotas = { wallClockMs: 10_000, maxExternalCalls: 0 };
    const result = await runner.run<number>(
      async (ctx: StepContext) => {
        ctx.log('start');
        t += 5; // advance injected clock to produce a measurable duration
        ctx.log('done');
        return 42;
      },
      quotas,
      noEgress,
    );

    expect(result.log.status).toBe('ok');
    expect(result.output).toBe(42);
    expect(result.quarantined).toBe(false);
    expect(result.log.steps).toEqual(['start', 'done']);
    expect(result.log.durationMs).toBe(5);
    expect(result.log.externalCalls).toBe(0);
  });

  it('enforces maxExternalCalls: second call errors and fetcher runs once', async () => {
    let fetcherCalls = 0;
    const runner = new WorkflowRunner({
      now: () => 0,
      fetcher: async () => {
        fetcherCalls += 1;
        return {};
      },
    });

    const quotas: Quotas = { wallClockMs: 10_000, maxExternalCalls: 1 };
    const egress: EgressPolicy = { allowedDomains: ['api.github.com'] };

    const result = await runner.run<unknown>(
      async (ctx: StepContext) => {
        await ctx.fetchExternal('https://api.github.com/a');
        await ctx.fetchExternal('https://api.github.com/b');
        return 'unreachable';
      },
      quotas,
      egress,
    );

    expect(result.log.status).toBe('error');
    expect(result.log.error).toContain('external call');
    expect(result.output).toBeUndefined();
    expect(fetcherCalls).toBe(1);
    expect(result.log.externalCalls).toBe(1);
  });
});

describe('RateLimiter', () => {
  it('blocks the 3rd acquire in a window, then recovers after the window', () => {
    let t = 0;
    const limiter = new RateLimiter(2, 1000, () => t);

    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false); // 3rd within the same window

    t += 1000; // advance past the window
    expect(limiter.tryAcquire()).toBe(true);
  });
});

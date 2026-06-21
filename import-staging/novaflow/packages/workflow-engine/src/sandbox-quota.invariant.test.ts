import { describe, expect, it } from 'vitest';

import type { EgressPolicy, Quotas, StepContext } from './runner';
import { WorkflowRunner } from './runner';

describe('SANDBOX-QUOTA: runaway + egress are contained', () => {
  it('RUNAWAY: an async step that never resolves is quarantined by the wall-clock guard', async () => {
    // Inject sleep so the wall-clock timeout fires immediately and
    // deterministically, while the step never resolves.
    const runner = new WorkflowRunner({
      now: () => 0,
      sleep: (_ms: number) => Promise.resolve(),
    });

    const quotas: Quotas = { wallClockMs: 50, maxExternalCalls: 0 };
    const egress: EgressPolicy = { allowedDomains: [] };

    const result = await runner.run<never>(
      // ctx-independent long work that never settles
      async () => new Promise<never>(() => {}),
      quotas,
      egress,
    );

    expect(result.quarantined).toBe(true);
    expect(result.log.status).toBe('quarantined');
    expect(result.output).toBeUndefined();
    expect(result.log.error).toBe('wall-clock limit exceeded');
  });

  it('EGRESS DENY-BY-DEFAULT: a non-allow-listed host is blocked and the fetcher is never called', async () => {
    let fetcherCalls = 0;
    const runner = new WorkflowRunner({
      now: () => 0,
      fetcher: async () => {
        fetcherCalls += 1;
        return {};
      },
    });

    const quotas: Quotas = { wallClockMs: 10_000, maxExternalCalls: 5 };
    const egress: EgressPolicy = { allowedDomains: ['api.github.com'] };

    const result = await runner.run<unknown>(
      async (ctx: StepContext) =>
        ctx.fetchExternal('https://evil.example.com/x'),
      quotas,
      egress,
    );

    expect(result.log.status).toBe('error');
    expect(result.log.error).toContain('egress');
    expect(
      result.log.steps.some((s) => s.startsWith('blocked egress')),
    ).toBe(true);
    expect(fetcherCalls).toBe(0);
  });

  it('ALLOWED EGRESS: an allow-listed host reaches the fetcher exactly once', async () => {
    let fetcherCalls = 0;
    const runner = new WorkflowRunner({
      now: () => 0,
      fetcher: async () => {
        fetcherCalls += 1;
        return { ok: true };
      },
    });

    const quotas: Quotas = { wallClockMs: 10_000, maxExternalCalls: 5 };
    const egress: EgressPolicy = { allowedDomains: ['api.github.com'] };

    const result = await runner.run<unknown>(
      async (ctx: StepContext) =>
        ctx.fetchExternal('https://api.github.com/x'),
      quotas,
      egress,
    );

    expect(result.log.status).toBe('ok');
    expect(fetcherCalls).toBe(1);
    expect(result.log.externalCalls).toBe(1);
  });

  it('TENANT ISOLATION: exhausting one run does not affect another run', async () => {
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

    // First run exhausts its single allowed call, then errors on the second.
    const first = await runner.run<unknown>(
      async (ctx: StepContext) => {
        await ctx.fetchExternal('https://api.github.com/a');
        await ctx.fetchExternal('https://api.github.com/b');
        return 'unreachable';
      },
      quotas,
      egress,
    );
    expect(first.log.status).toBe('error');
    expect(first.log.externalCalls).toBe(1);

    // Second, independent run still has its own fresh quota of 1.
    const second = await runner.run<unknown>(
      async (ctx: StepContext) => ctx.fetchExternal('https://api.github.com/c'),
      quotas,
      egress,
    );
    expect(second.log.status).toBe('ok');
    expect(second.log.externalCalls).toBe(1);

    // 1 (first run, before quota hit) + 1 (second run) = 2 total fetcher calls.
    expect(fetcherCalls).toBe(2);
  });
});

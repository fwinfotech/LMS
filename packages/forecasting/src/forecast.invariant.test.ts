import { ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { monteCarloCompletion } from './forecast';

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SAMPLES = [1, 2, 3, 4, 5, 2, 3, 4, 1, 3] as const;

describe('FORECAST: explainable, monotonic, reproducible', () => {
  it('is reproducible with a seeded rng', () => {
    const first = monteCarloCompletion({
      backlog: 50,
      throughputSamples: SAMPLES,
      random: mulberry32(42),
    });
    const second = monteCarloCompletion({
      backlog: 50,
      throughputSamples: SAMPLES,
      random: mulberry32(42),
    });

    expect(first.p50).toBe(second.p50);
    expect(first.p85).toBe(second.p85);
  });

  it('reports p85 at or beyond p50', () => {
    const forecast = monteCarloCompletion({
      backlog: 50,
      throughputSamples: SAMPLES,
      random: mulberry32(42),
    });
    expect(forecast.p85).toBeGreaterThanOrEqual(forecast.p50);
  });

  it('is monotonic in backlog size', () => {
    const small = monteCarloCompletion({
      backlog: 10,
      throughputSamples: SAMPLES,
      random: mulberry32(42),
    });
    const large = monteCarloCompletion({
      backlog: 100,
      throughputSamples: SAMPLES,
      random: mulberry32(42),
    });
    expect(large.p50).toBeGreaterThanOrEqual(small.p50);
  });

  it('throws when fewer than 10 samples are provided', () => {
    expect(() =>
      monteCarloCompletion({
        backlog: 10,
        throughputSamples: [1, 2, 3],
        random: mulberry32(42),
      }),
    ).toThrow(ValidationFailedError);
  });

  it('throws when no sample is positive', () => {
    expect(() =>
      monteCarloCompletion({
        backlog: 10,
        throughputSamples: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        random: mulberry32(42),
      }),
    ).toThrow(ValidationFailedError);
  });
});

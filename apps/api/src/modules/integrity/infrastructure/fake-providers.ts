import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import type {
  OriginalityProviderPort,
  OriginalityScoreInput,
  OriginalityScoreResult,
  ProctoringProviderPort,
  ProctoringStartInput,
} from '../domain/ports';

/**
 * Default in-process proctoring provider (Art. XII). The real vendor adapter is DEFERRED — it would
 * reuse 028's outbound-HTTP + scoped-credential pattern. The fake issues an opaque session handle and
 * returns no signals (a clean attempt); webhook-driven signals arrive via `recordAttemptSignals`.
 */
@Injectable()
export class FakeProctoringProvider implements ProctoringProviderPort {
  async startSession(_input: ProctoringStartInput): Promise<{ sessionRef: string }> {
    return { sessionRef: `proctor-${randomUUID()}` };
  }

  async fetchSignals(
    _tenantId: string,
    _sessionRef: string,
  ): Promise<{ type: string; detail?: string }[]> {
    return [];
  }
}

/**
 * Default in-process originality provider (Art. XII). Deterministic for tests: similarity is a stable
 * hash of the content into [0,100]. A content marker `__FORCE_INCOMPLETE__` (or empty file content
 * the harness can't fetch) returns `state: 'incomplete'` so the fail-closed path is exercisable without
 * a network. The real vendor adapter is DEFERRED.
 */
@Injectable()
export class FakeOriginalityProvider implements OriginalityProviderPort {
  async score(input: OriginalityScoreInput): Promise<OriginalityScoreResult> {
    if (input.content.includes('__FORCE_INCOMPLETE__')) {
      return { similarityPct: null, matchedSources: [], state: 'incomplete' };
    }
    const pct = stableHashPct(input.content);
    return {
      similarityPct: pct,
      matchedSources: [{ source: 'external_public', score: pct }],
      state: 'complete',
    };
  }
}

/** Stable 0–100 hash of a string — deterministic, network-free pseudo-similarity for the fake. */
const stableHashPct = (s: string): number => {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0;
  }
  return h % 101;
};

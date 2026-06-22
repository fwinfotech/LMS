import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * UNIT (FR-008/SC-003): the no-style-literals ESLint rule finds ZERO raw hex colors in component style
 * props across apps/web/src. Components must read color values from design tokens (t.* / var(--nf-…)).
 * Runs ESLint programmatically against the web sources and asserts no `novaflow/no-style-literals`
 * violations remain.
 */
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../..');

describe('no-style-literals (token discipline)', () => {
  it('reports zero raw hex colors in apps/web/src style props', () => {
    let out: string;
    try {
      out = execFileSync('pnpm', ['exec', 'eslint', 'apps/web/src', '--format', 'json'], {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      // ESLint exits non-zero when ANY rule reports; the JSON report is still on stdout.
      out = String((e as { stdout?: Buffer | string }).stdout ?? '');
    }
    const results = JSON.parse(out) as Array<{
      filePath: string;
      messages: Array<{ ruleId: string | null; message: string; line: number }>;
    }>;
    const violations = results.flatMap((r) =>
      r.messages
        .filter((m) => m.ruleId === 'novaflow/no-style-literals')
        .map((m) => `${r.filePath}:${m.line} ${m.message}`),
    );
    expect(violations).toEqual([]);
  });
});

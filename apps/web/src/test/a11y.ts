import axe, { type RunOptions, type Result } from 'axe-core';

/**
 * 041 (US1, FR-001) — the accessibility gate matcher. A thin, vitest-native
 * wrapper over axe-core (NOT jest-axe — we keep the matcher in our control and
 * avoid a jest dependency, Article XX). It runs the WCAG 2.2 AA *structural*
 * ruleset over a rendered container and throws, listing each failing rule id +
 * the offending node target, on any violation. A clean surface returns silently.
 *
 * jsdom has no layout engine, so it cannot compute color contrast — the
 * `color-contrast` rule is disabled here and real-browser contrast is a flagged
 * follow-up (Playwright + axe). Everything else (labels, alt text, roles,
 * names, landmark/heading structure, aria validity) is computable in jsdom and
 * IS enforced.
 */
const WCAG_AA_STRUCTURAL_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
] as const;

const RUN_OPTIONS: RunOptions = {
  runOnly: { type: 'tag', values: [...WCAG_AA_STRUCTURAL_TAGS] },
  // jsdom cannot compute contrast (no layout engine) — disable it here; real
  // contrast is a real-browser follow-up.
  rules: { 'color-contrast': { enabled: false } },
  resultTypes: ['violations'],
};

function formatViolation(v: Result): string {
  const nodes = v.nodes
    .map((n) => {
      const target = n.target.map((t) => (Array.isArray(t) ? t.join(' > ') : t)).join(', ');
      return `      → ${target}`;
    })
    .join('\n');
  return `  • [${v.id}] ${v.help} (${v.helpUrl})\n${nodes}`;
}

/**
 * Throws if axe-core reports any WCAG 2.2 AA structural violation for `container`.
 * Await the settled DOM (e.g. `await screen.findBy…`) BEFORE calling this so axe
 * scans the resolved surface, not a loading skeleton.
 */
export async function expectNoA11yViolations(container: Element): Promise<void> {
  const results = await axe.run(container, RUN_OPTIONS);
  if (results.violations.length === 0) return;
  const summary = results.violations.map(formatViolation).join('\n');
  throw new Error(
    `Accessibility violations (${results.violations.length}):\n${summary}`,
  );
}

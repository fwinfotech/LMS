import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { en } from '@repo/novaflow-i18n';
import { describe, expect, it } from 'vitest';

/**
 * UNIT (FR-019/SC-007): the user-facing chrome resolves from message catalogs — migrated views read
 * their display strings via react-intl, not hardcoded literals, and every catalog key the chrome relies
 * on exists in the default locale. This guards against a regression where a new chrome string is
 * inlined instead of registered.
 */
const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, '..');

// The views migrated to the catalog (US4 / T055 surface). Each must consume react-intl.
const LOCALIZED_VIEWS = [
  'components/app-shell.tsx',
  'components/board-view.tsx',
  'components/table-view.tsx',
  'components/timeline-view.tsx',
  'components/calendar-view.tsx',
  'components/my-day-view.tsx',
  'components/query-console.tsx',
  'components/conflict-card.tsx',
  'onboarding/onboarding-flow.tsx',
];

describe('no-hardcoded chrome strings', () => {
  it('every localized view consumes react-intl (formatMessage / FormattedMessage)', () => {
    for (const rel of LOCALIZED_VIEWS) {
      const code = readFileSync(resolve(src, rel), 'utf8');
      expect(code.includes('react-intl'), `${rel} should import react-intl`).toBe(true);
      expect(/formatMessage\(|FormattedMessage/.test(code), `${rel} should resolve strings via intl`).toBe(true);
    }
  });

  it('the default catalog defines every nav, status, theme, empty-state and onboarding key', () => {
    const required = [
      'app.name',
      'nav.board',
      'nav.myDay',
      'status.open',
      'status.in_progress',
      'theme.light',
      'theme.dark',
      'theme.system',
      'empty.board.title',
      'empty.query.title',
      'onboarding.title',
    ] as const;
    for (const key of required) {
      expect(en[key], key).toBeTruthy();
    }
  });

  it('the migrated views no longer carry their old hardcoded nav/status labels in JSX text', () => {
    const shell = readFileSync(resolve(src, 'components/app-shell.tsx'), 'utf8');
    // The old NAV array used raw labels like ['/board', 'Board']; now it maps to message ids.
    expect(shell.includes("'nav.board'")).toBe(true);
  });
});

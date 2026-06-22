// @vitest-environment jsdom
import { messagesFor } from '@repo/novaflow-i18n';
import { render } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { describe, expect, it } from 'vitest';

import { Grid, Page, Stack } from '../ui';

/**
 * UNIT (FR-011/SC-005): primary content reflows without horizontal overflow from 320px to ≥1280px and
 * the layout primitives never pin a fixed pixel width. jsdom has no layout engine, so this asserts the
 * structural guarantees (max-width/overflow constraints + fluid grid) that prevent horizontal overflow;
 * the actual reflow is exercised in the quickstart manual check.
 */
function styleOf(el: HTMLElement) {
  return el.style;
}

describe('responsive layout primitives', () => {
  it('Page never exceeds the viewport and clips horizontal overflow', () => {
    const { container } = render(
      <IntlProvider locale="en" messages={messagesFor('en')}>
        <Page data-testid="page">content</Page>
      </IntlProvider>,
    );
    const page = container.querySelector('[data-testid="page"]') as HTMLElement;
    const s = styleOf(page);
    expect(s.maxWidth).toBe('100%');
    expect(s.overflowX).toBe('hidden');
    // no fixed pixel width pinned
    expect(s.width).toBe('100%');
  });

  it('Grid uses a fluid auto-fill that collapses to one column on narrow viewports', () => {
    const { container } = render(<Grid data-testid="grid" min="16rem">x</Grid>);
    const grid = container.querySelector('[data-testid="grid"]') as HTMLElement;
    // minmax(min(16rem, 100%), 1fr) means a column never forces overflow below 16rem.
    expect(grid.style.gridTemplateColumns).toContain('minmax(min(16rem, 100%), 1fr)');
  });

  it('Stack constrains its min-width so children can shrink (no overflow)', () => {
    const { container } = render(<Stack data-testid="stack">x</Stack>);
    const stack = container.querySelector('[data-testid="stack"]') as HTMLElement;
    // React 19 normalizes the numeric `minWidth: 0` to '0px' (NovaFlow's React rendered bare '0');
    // both are equivalent CSS and satisfy the shrink-to-zero intent.
    expect(stack.style.minWidth).toMatch(/^0(px)?$/);
  });
});

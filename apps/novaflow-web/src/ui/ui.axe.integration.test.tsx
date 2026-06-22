// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import { Button, Card, EmptyState, IconButton, Input, Stack, Text } from '.';

/**
 * INTEGRATION (axe) (FR-016/FR-017): an automated accessibility scan of the UI primitives reports zero
 * critical/serious violations.
 */
function criticalOrSerious(results: Awaited<ReturnType<typeof axe>>) {
  return (results.violations ?? []).filter((v) => v.impact === 'critical' || v.impact === 'serious');
}

describe('UI primitives a11y (axe)', () => {
  it('the primitive set has no critical/serious violations', async () => {
    const { container } = render(
      <main>
        <Stack gap={3}>
          <Text as="h1" size="xl">
            Heading
          </Text>
          <Button>Primary</Button>
          <IconButton label="Settings">⚙</IconButton>
          <label>
            Name
            <Input defaultValue="x" />
          </label>
          <Card>Card body</Card>
          <EmptyState kind="no-data" title="Nothing yet" body="Create something to begin." actionLabel="Create" onAction={() => {}} />
        </Stack>
      </main>,
    );
    // color-contrast cannot run under jsdom (no canvas); AA contrast is gated by the design-tokens
    // contrast unit test instead.
    const results = await axe(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(criticalOrSerious(results)).toEqual([]);
  });
});

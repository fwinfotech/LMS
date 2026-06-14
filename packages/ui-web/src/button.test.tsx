// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Button } from './button';

afterEach(cleanup);

describe('Button', () => {
  it('renders its label with the button role', () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' }).textContent).toBe('Save');
  });

  it('is disabled and aria-busy while loading', () => {
    render(<Button loading>Save</Button>);
    const btn = screen.getByRole('button');
    expect(btn.hasAttribute('disabled')).toBe(true);
    expect(btn.getAttribute('aria-busy')).toBe('true');
  });
});

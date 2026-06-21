// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock the suggest hook so the typeahead renders a deterministic suggestion list (no network).
const useSuggest = vi.fn();
vi.mock('../../lib/api-hooks', () => ({ useSuggest: (q: string) => useSuggest(q) }));
// Collapse the debounce so the test value reaches the (mocked) hook immediately.
vi.mock('../../lib/use-debounced', () => ({ useDebounced: <T,>(v: T) => v }));

import { Typeahead } from './Typeahead';

afterEach(cleanup);
beforeEach(() => {
  useSuggest.mockReset();
  useSuggest.mockReturnValue({ data: { suggestions: [] }, isFetching: false });
});

describe('Typeahead (047 FR-005)', () => {
  it('shows suggestions returned for the typed query', async () => {
    useSuggest.mockReturnValue({
      data: { suggestions: ['react basics', 'react native'] },
      isFetching: false,
    });
    render(<Typeahead value="rea" onChange={vi.fn()} onSubmit={vi.fn()} />);
    fireEvent.focus(screen.getByRole('combobox'));
    await waitFor(() => {
      expect(screen.getByText('react basics')).toBeTruthy();
      expect(screen.getByText('react native')).toBeTruthy();
    });
  });

  it('does not open the list below the 2-char minimum', () => {
    render(<Typeahead value="r" onChange={vi.fn()} onSubmit={vi.fn()} />);
    fireEvent.focus(screen.getByRole('combobox'));
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('picking a suggestion commits it via onChange + onSubmit', async () => {
    const onChange = vi.fn();
    const onSubmit = vi.fn();
    useSuggest.mockReturnValue({ data: { suggestions: ['react basics'] }, isFetching: false });
    render(<Typeahead value="rea" onChange={onChange} onSubmit={onSubmit} />);
    fireEvent.focus(screen.getByRole('combobox'));
    const option = await screen.findByText('react basics');
    fireEvent.mouseDown(option);
    expect(onChange).toHaveBeenCalledWith('react basics');
    expect(onSubmit).toHaveBeenCalledWith('react basics');
  });

  it('typing updates the controlled value', () => {
    const onChange = vi.fn();
    render(<Typeahead value="" onChange={onChange} onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'data' } });
    expect(onChange).toHaveBeenCalledWith('data');
  });

  it('Enter with no active suggestion submits the raw query', () => {
    const onSubmit = vi.fn();
    render(<Typeahead value="data eng" onChange={vi.fn()} onSubmit={onSubmit} />);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledWith('data eng');
  });
});

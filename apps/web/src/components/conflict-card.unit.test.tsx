// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ConflictCard, type ConflictCardData } from './conflict-card';

const open: ConflictCardData = {
  id: 'c1',
  nodeId: 'node-abcdef12',
  field: 'status',
  owner: 'alice',
  status: 'open',
  candidates: [
    { value: 'done', author: 'alice', device: 'mac', at: 't1' },
    { value: 'blocked', author: 'bob', device: 'ios', at: 't2' },
  ],
};

describe('ConflictCard', () => {
  it('renders the field and competing values', () => {
    render(<ConflictCard data={open} onResolve={() => {}} />);
    expect(screen.getByText('status')).toBeTruthy();
    expect(screen.getByText('"done"')).toBeTruthy();
    expect(screen.getByText('"blocked"')).toBeTruthy();
  });

  it('calls onResolve with the chosen candidate', () => {
    const onResolve = vi.fn();
    render(<ConflictCard data={open} onResolve={onResolve} />);
    const buttons = screen.getAllByText('Keep this');
    fireEvent.click(buttons[1]!); // pick bob's value
    expect(onResolve).toHaveBeenCalledWith('theirs', open.candidates[1]);
  });

  it('a resolved card shows no resolve buttons', () => {
    render(<ConflictCard data={{ ...open, status: 'resolved' }} onResolve={() => {}} />);
    expect(screen.queryByText('Keep this')).toBeNull();
    expect(screen.getByText('resolved')).toBeTruthy();
  });
});

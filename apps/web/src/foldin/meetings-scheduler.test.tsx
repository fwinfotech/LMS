// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('conferencing-screens', () => ({
  MeetingsListPage: () => <div>LIST</div>,
  MeetingCreatePage: () => <div>CREATE</div>,
  MeetingDetailPage: () => <div>DETAIL</div>,
}));

const { MeetingsScheduler } = await import('./meetings-scheduler');

const at = (path: string) => {
  window.history.pushState({}, '', path);
  return render(<MeetingsScheduler />);
};

afterEach(cleanup);

describe('MeetingsScheduler fold (D5) — list/create/detail under /meetings/meetings/*', () => {
  it('maps /meetings/meetings to the list', () => {
    at('/meetings/meetings');
    expect(screen.getByText('LIST')).toBeTruthy();
  });
  it('maps /meetings/meetings/create to the create form', () => {
    at('/meetings/meetings/create');
    expect(screen.getByText('CREATE')).toBeTruthy();
  });
  it('maps /meetings/meetings/:id to the detail page', () => {
    at('/meetings/meetings/m-123');
    expect(screen.getByText('DETAIL')).toBeTruthy();
  });
});

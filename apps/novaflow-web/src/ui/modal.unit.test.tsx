// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { Modal } from './modal';
import { Button } from './primitives';

/** UNIT (FR-015): focus moves into the modal on open, is trapped, and returns to the trigger on close. */
function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Button onClick={() => setOpen(true)}>Open</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Test dialog">
        <Button onClick={() => setOpen(false)}>First</Button>
        <Button onClick={() => setOpen(false)}>Last</Button>
      </Modal>
    </div>
  );
}

describe('Modal focus management', () => {
  it('moves focus into the dialog on open', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('Open'));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeTruthy();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('restores focus to the trigger on close', () => {
    render(<Harness />);
    const trigger = screen.getByText('Open');
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeTruthy();
    // Escape closes the modal.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('traps Tab within the dialog (wraps from last to first)', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('Open'));
    const buttons = screen.getAllByText(/First|Last/);
    const last = buttons.find((b) => b.textContent === 'Last')!;
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    const first = buttons.find((b) => b.textContent === 'First')!;
    expect(document.activeElement).toBe(first);
  });

  it('is labeled and modal for assistive technology', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('Open'));
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-label')).toBe('Test dialog');
  });
});

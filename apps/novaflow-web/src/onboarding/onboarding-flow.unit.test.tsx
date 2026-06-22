// @vitest-environment jsdom
import { messagesFor } from '@repo/novaflow-i18n';
import { fireEvent, render, screen } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { describe, expect, it, vi } from 'vitest';

import { OnboardingFlow } from './onboarding-flow';

/** UNIT (FR-025): the flow is keyboard-/SR-operable (focus-trapped, advance/skip/dismiss) and localized. */
function mount(onClose = vi.fn()) {
  render(
    <IntlProvider locale="en" messages={messagesFor('en')}>
      <OnboardingFlow open onClose={onClose} />
    </IntlProvider>,
  );
  return onClose;
}

describe('OnboardingFlow', () => {
  it('renders a labeled, modal dialog with localized chrome', () => {
    mount();
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByText('Welcome to NovaFlow')).toBeTruthy();
    expect(screen.getByText('Everything is a node')).toBeTruthy();
  });

  it('advances through steps and finishes via the localized actions', () => {
    const onClose = mount();
    fireEvent.click(screen.getByText('Next'));
    expect(screen.getByText('Drag to organize')).toBeTruthy();
    fireEvent.click(screen.getByText('Next'));
    expect(screen.getByText('Work your way')).toBeTruthy();
    // last step → Done closes
    fireEvent.click(screen.getByText('Done'));
    expect(onClose).toHaveBeenCalled();
  });

  it('is skippable / dismissible', () => {
    const onClose = mount();
    fireEvent.click(screen.getByText('Skip'));
    expect(onClose).toHaveBeenCalled();
  });

  it('moves focus into the dialog (keyboard-operable)', () => {
    mount();
    const dialog = screen.getByRole('dialog');
    expect(dialog.contains(document.activeElement)).toBe(true);
  });
});

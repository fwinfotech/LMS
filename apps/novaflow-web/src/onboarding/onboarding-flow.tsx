import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';

import { Button, Inline, Modal, Stack, t, Text } from '../ui';
import { useOnboarding } from './use-onboarding';

const STEPS = [
  { title: 'onboarding.step1.title', body: 'onboarding.step1.body' },
  { title: 'onboarding.step2.title', body: 'onboarding.step2.body' },
  { title: 'onboarding.step3.title', body: 'onboarding.step3.body' },
] as const;

/**
 * Keyboard- and screen-reader-operable, localized first-run flow (FR-025). Reuses the focus-trapping
 * Modal; advanceable / skippable / dismissible. Marking it complete persists `onboardingCompleted`.
 */
export function OnboardingFlow({ open, onClose }: { open: boolean; onClose: () => void }) {
  const intl = useIntl();
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (open) setStep(0);
  }, [open]);

  if (!open) return null;
  const current = STEPS[step]!;
  const last = step === STEPS.length - 1;

  return (
    <Modal open={open} onClose={onClose} title={intl.formatMessage({ id: 'onboarding.title' })}>
      <Stack gap={4}>
        <Text as="h2" size="lg" weight={700}>
          {intl.formatMessage({ id: 'onboarding.title' })}
        </Text>
        <Stack gap={2}>
          <Text as="h3" size="md" weight={600}>
            {intl.formatMessage({ id: current.title })}
          </Text>
          <Text tone="muted">{intl.formatMessage({ id: current.body })}</Text>
        </Stack>

        <Inline gap={1} aria-hidden style={{ justifyContent: 'center' }}>
          {STEPS.map((_, i) => (
            <span
              key={i}
              style={{
                width: t.space2,
                height: t.space2,
                borderRadius: t.radiusFull,
                background: i === step ? t.accent : t.border,
              }}
            />
          ))}
        </Inline>

        <Inline gap={2} style={{ justifyContent: 'space-between' }}>
          <Button variant="ghost" onClick={onClose}>
            {intl.formatMessage({ id: 'action.skip' })}
          </Button>
          <Inline gap={2}>
            {step > 0 && (
              <Button variant="secondary" onClick={() => setStep((s) => s - 1)}>
                {intl.formatMessage({ id: 'action.back' })}
              </Button>
            )}
            {last ? (
              <Button variant="primary" onClick={onClose}>
                {intl.formatMessage({ id: 'action.done' })}
              </Button>
            ) : (
              <Button variant="primary" onClick={() => setStep((s) => s + 1)}>
                {intl.formatMessage({ id: 'action.next' })}
              </Button>
            )}
          </Inline>
        </Inline>
      </Stack>
    </Modal>
  );
}

/**
 * Hosts the onboarding flow: auto-shows once per account (first run) and is re-openable from the help
 * affordance (`open` controlled by the shell). Either path marks completion so it never auto-reappears.
 */
export function OnboardingHost({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { shouldAutoShow, complete } = useOnboarding();
  const [autoShown, setAutoShown] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);

  // Auto-show exactly once when the account has not completed onboarding.
  useEffect(() => {
    if (shouldAutoShow && !autoShown) {
      setAutoShown(true);
      setAutoOpen(true);
    }
  }, [shouldAutoShow, autoShown]);

  const visible = open || autoOpen;
  const close = () => {
    complete();
    setAutoOpen(false);
    onOpenChange(false);
  };

  return <OnboardingFlow open={visible} onClose={close} />;
}

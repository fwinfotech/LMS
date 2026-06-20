import { useReducedMotion, VisuallyHidden } from '@repo/ui-web';
import { type ReactNode } from 'react';

/** A filled/empty star glyph row (read-only display). Decorative; the label carries the value. */
export const StarRow = ({ value, max = 5 }: { value: number; max?: number }): ReactNode => {
  const full = Math.round(value);
  return (
    <span aria-hidden="true" style={{ color: 'var(--warn)', letterSpacing: 1 }}>
      {Array.from({ length: max }, (_, i) => (i < full ? '★' : '☆')).join('')}
    </span>
  );
};

/**
 * Keyboard-operable 1..5 star input (radiogroup). Reduced-motion aware; each star is an accessible
 * radio with a visually-hidden label so screen readers announce the choice.
 */
export const StarInput = ({
  value,
  onChange,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  label: string;
}): ReactNode => {
  const reduced = useReducedMotion();
  return (
    <div role="radiogroup" aria-label={label} style={{ display: 'inline-flex', gap: 4 }}>
      {[1, 2, 3, 4, 5].map((star) => {
        const selected = star === value;
        const filled = star <= value;
        return (
          <button
            key={star}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(star)}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              fontSize: 22,
              lineHeight: 1,
              padding: 2,
              color: filled ? 'var(--warn)' : 'var(--muted)',
              transition: reduced ? 'none' : 'color .2s ease',
            }}
          >
            <span aria-hidden="true">{filled ? '★' : '☆'}</span>
            <VisuallyHidden>{`${star} star${star === 1 ? '' : 's'}`}</VisuallyHidden>
          </button>
        );
      })}
    </div>
  );
};

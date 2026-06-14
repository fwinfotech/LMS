import type { CSSProperties, ReactNode } from 'react';

export type BadgeTone = 'primary' | 'success' | 'warn' | 'danger';

const tones: Record<BadgeTone, CSSProperties> = {
  primary: { background: 'var(--primary-weak)', color: 'var(--primary)' },
  success: { background: 'var(--success-weak)', color: 'var(--success)' },
  warn: { background: 'var(--warn-weak)', color: 'var(--warn)' },
  danger: { background: 'var(--danger-weak)', color: 'var(--danger)' },
};

export const Badge = ({
  tone = 'primary',
  children,
}: {
  tone?: BadgeTone;
  children: ReactNode;
}): ReactNode => (
  <span
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      fontSize: 11,
      fontWeight: 700,
      padding: '3px 9px',
      borderRadius: 999,
      ...tones[tone],
    }}
  >
    {children}
  </span>
);

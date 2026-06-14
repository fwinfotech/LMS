import type { ReactNode } from 'react';

import { useReducedMotion } from './use-reduced-motion';

export interface StatTileProps {
  label: string;
  value: string;
  sub?: string;
  icon?: ReactNode;
}

export const StatTile = ({ label, value, sub, icon }: StatTileProps): ReactNode => {
  const reduced = useReducedMotion();
  return (
    <div
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 14,
        padding: 14,
        boxShadow: 'var(--shadow)',
        ...(reduced ? {} : { animation: 'riseIn .55s ease both' }),
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--muted)' }}>
        {icon}
        <span
          style={{
            fontSize: 11.5,
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '.05em',
          }}
        >
          {label}
        </span>
      </div>
      <div
        style={{
          fontFamily: 'var(--font-display)',
          fontSize: 25,
          fontWeight: 700,
          marginTop: 6,
          letterSpacing: '-.02em',
        }}
      >
        {value}
      </div>
      {sub !== undefined ? (
        <div style={{ fontSize: 11.5, color: 'var(--faint)', marginTop: 1 }}>{sub}</div>
      ) : null}
    </div>
  );
};

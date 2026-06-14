import type { ReactNode } from 'react';

import { useReducedMotion } from './use-reduced-motion';

export const ProgressBar = ({ value, label }: { value: number; label?: string }): ReactNode => {
  const reduced = useReducedMotion();
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(label !== undefined ? { 'aria-label': label } : {})}
      style={{ height: 8, borderRadius: 99, background: 'var(--inset)', overflow: 'hidden' }}
    >
      <div
        style={{
          height: '100%',
          width: `${pct}%`,
          borderRadius: 99,
          background: 'var(--primary)',
          transformOrigin: 'left',
          ...(reduced ? {} : { animation: 'growX .9s ease both' }),
        }}
      />
    </div>
  );
};

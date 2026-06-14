import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
}

const base: CSSProperties = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 16,
  padding: 16,
  boxShadow: 'var(--shadow)',
};

export const Card = ({ interactive = false, style, children, ...rest }: CardProps): ReactNode => (
  <div {...rest} style={{ ...base, ...(interactive ? { cursor: 'pointer' } : {}), ...style }}>
    {children}
  </div>
);

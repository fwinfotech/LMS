import type { CSSProperties, ReactNode } from 'react';

const style: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

/** Screen-reader-only content (Art. XVI). */
export const VisuallyHidden = ({ children }: { children: ReactNode }): ReactNode => (
  <span style={style}>{children}</span>
);

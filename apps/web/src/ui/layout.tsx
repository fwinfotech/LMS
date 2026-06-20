import type { CSSProperties, ReactNode } from 'react';

import { t } from './tokens';

/**
 * Token-driven, responsive layout primitives (FR-011). Flex/grid built on spacing tokens; fluid from
 * ≈320px with no fixed pixel widths, so primary content reflows to a single readable column on narrow
 * viewports and never overflows horizontally.
 */

const GAP = { 0: t.space0, 1: t.space1, 2: t.space2, 3: t.space3, 4: t.space4, 5: t.space5, 6: t.space6 } as const;
type Gap = keyof typeof GAP;

export function Stack({
  children,
  gap = 3,
  style,
  ...rest
}: { children?: ReactNode; gap?: Gap; style?: CSSProperties } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} style={{ display: 'flex', flexDirection: 'column', gap: GAP[gap], minWidth: 0, ...style }}>
      {children}
    </div>
  );
}

export function Inline({
  children,
  gap = 2,
  wrap = true,
  align = 'center',
  style,
  ...rest
}: {
  children?: ReactNode;
  gap?: Gap;
  wrap?: boolean;
  align?: CSSProperties['alignItems'];
  style?: CSSProperties;
} & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      style={{
        display: 'flex',
        flexDirection: 'row',
        gap: GAP[gap],
        alignItems: align,
        flexWrap: wrap ? 'wrap' : 'nowrap',
        minWidth: 0,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/**
 * A fluid responsive grid: auto-fills columns at a minimum readable width and collapses to one column
 * on narrow viewports (no horizontal overflow). `min` is a token-based minimum column width.
 */
export function Grid({
  children,
  min = '16rem',
  gap = 3,
  style,
  ...rest
}: { children?: ReactNode; min?: string; gap?: Gap; style?: CSSProperties } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(auto-fill, minmax(min(${min}, 100%), 1fr))`,
        gap: GAP[gap],
        minWidth: 0,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/** Page container: fluid width, padded, never overflows horizontally. */
export function Page({
  children,
  style,
  ...rest
}: { children?: ReactNode; style?: CSSProperties } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      style={{
        width: '100%',
        maxWidth: '100%',
        padding: t.space4,
        boxSizing: 'border-box',
        overflowX: 'hidden',
        minWidth: 0,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

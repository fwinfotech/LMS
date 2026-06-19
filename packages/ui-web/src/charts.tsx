import type { ReactNode } from 'react';

import { useReducedMotion } from './use-reduced-motion';

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

/** Multi-segment donut chart (SVG), with a legend. Matches the design's role-distribution donut. */
export const Donut = ({
  segments,
  size = 96,
}: {
  segments: DonutSegment[];
  size?: number;
}): ReactNode => {
  const reduced = useReducedMotion();
  const total = segments.reduce((sum, s) => sum + s.value, 0) || 1;
  const r = 15.9155; // circumference ≈ 100
  const C = 100;
  let offset = 0;
  const arcs = segments.map((s) => {
    const len = (s.value / total) * C;
    const arc = { ...s, len, dashoffset: -offset };
    offset += len;
    return arc;
  });

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
      <svg width={size} height={size} viewBox="0 0 36 36" style={{ flexShrink: 0 }}>
        <circle cx="18" cy="18" r={r} fill="none" stroke="var(--inset)" strokeWidth="4" />
        {arcs.map((a) => (
          <circle
            key={a.label}
            cx="18"
            cy="18"
            r={r}
            fill="none"
            stroke={a.color}
            strokeWidth="4"
            strokeDasharray={`${a.len} ${C - a.len}`}
            strokeDashoffset={a.dashoffset}
            transform="rotate(-90 18 18)"
            strokeLinecap="butt"
            {...(reduced ? {} : { style: { transition: 'stroke-dasharray .9s ease' } })}
          />
        ))}
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
        {segments.map((s) => (
          <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <span style={{ width: 9, height: 9, borderRadius: 3, background: s.color }} />
            {s.label}
            <b style={{ marginLeft: 'auto' }}>{Math.round((s.value / total) * 100)}%</b>
          </div>
        ))}
      </div>
    </div>
  );
};

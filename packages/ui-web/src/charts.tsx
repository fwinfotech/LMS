import type { ReactNode } from 'react';

import { useReducedMotion } from './use-reduced-motion';

/** Area+line sparkline from a numeric series (SVG). Matches the design's enrollment-trend chart. */
export const Sparkline = ({
  values,
  height = 120,
  color = 'var(--primary)',
}: {
  values: number[];
  height?: number;
  color?: string;
}): ReactNode => {
  if (values.length === 0) {
    return (
      <div
        style={{
          height,
          display: 'grid',
          placeItems: 'center',
          color: 'var(--faint)',
          fontSize: 12,
        }}
      >
        No data
      </div>
    );
  }
  const W = 320;
  const H = 110;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const step = values.length > 1 ? W / (values.length - 1) : 0;
  const pts = values.map((v, i) => [i * step, H - ((v - min) / span) * (H - 8) - 4] as const);
  const line = pts
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`)
    .join(' ');
  const area = `${line} L${W} ${H} L0 ${H} Z`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ width: '100%', height }}>
      <defs>
        <linearGradient id="spark" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.28" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#spark)" />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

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

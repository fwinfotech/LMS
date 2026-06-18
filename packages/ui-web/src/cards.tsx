import type { ReactNode } from 'react';

import { useReducedMotion } from './use-reduced-motion';

/**
 * Composite cards (034) from the design handoff (docs/design-spec.md): the gradient
 * "continue learning" hero, the course tile, and the list row used by deadlines/queues.
 */

/** Gradient hero (primary→accent) with a progress meter and a call-to-action. */
export const HeroCard = ({
  eyebrow,
  title,
  subtitle,
  progress,
  action,
}: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  progress?: number;
  action?: ReactNode;
}): ReactNode => {
  const reduced = useReducedMotion();
  const pct = progress === undefined ? undefined : Math.max(0, Math.min(100, progress));
  return (
    <div
      style={{
        position: 'relative',
        borderRadius: 18,
        overflow: 'hidden',
        padding: 20,
        background: 'linear-gradient(125deg,var(--primary),var(--accent))',
        color: '#fff',
        boxShadow: '0 22px 44px -20px var(--ring)',
        ...(reduced ? {} : { animation: 'popIn .6s ease both' }),
      }}
    >
      <div
        style={{
          position: 'absolute',
          right: -30,
          top: -30,
          width: 160,
          height: 160,
          borderRadius: '50%',
          background: 'rgba(255,255,255,.14)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          right: 30,
          bottom: -50,
          width: 120,
          height: 120,
          borderRadius: '50%',
          background: 'rgba(255,255,255,.10)',
        }}
      />
      <div style={{ position: 'relative' }}>
        <div
          style={{
            fontSize: 11.5,
            fontWeight: 700,
            letterSpacing: '.08em',
            textTransform: 'uppercase',
            opacity: 0.85,
          }}
        >
          {eyebrow}
        </div>
        <div style={{ fontSize: 20, fontWeight: 800, marginTop: 7, letterSpacing: '-.02em' }}>
          {title}
        </div>
        {subtitle !== undefined ? (
          <div style={{ fontSize: 13, opacity: 0.92, marginTop: 3 }}>{subtitle}</div>
        ) : null}
        {pct !== undefined ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 16 }}>
            <div
              style={{
                flex: 1,
                height: 8,
                borderRadius: 99,
                background: 'rgba(255,255,255,.28)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${pct}%`,
                  borderRadius: 99,
                  background: '#fff',
                  transformOrigin: 'left',
                  ...(reduced ? {} : { animation: 'growX 1s cubic-bezier(.2,.7,.2,1) both .25s' }),
                }}
              />
            </div>
            <span style={{ fontSize: 13, fontWeight: 700 }}>{pct}%</span>
          </div>
        ) : null}
        {action !== undefined ? <div style={{ marginTop: 16 }}>{action}</div> : null}
      </div>
    </div>
  );
};

/** Course tile: colored icon + code, title, instructor, and a thin progress bar. */
export const CourseCard = ({
  code,
  title,
  subtitle,
  progress,
  accent = 'var(--primary)',
  icon,
}: {
  code?: string;
  title: string;
  subtitle?: string;
  progress?: number;
  accent?: string;
  icon?: ReactNode;
}): ReactNode => {
  const reduced = useReducedMotion();
  const pct = progress === undefined ? undefined : Math.max(0, Math.min(100, progress));
  return (
    <div
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 14,
        padding: 14,
        boxShadow: 'var(--shadow)',
        height: '100%',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
        <div
          style={{
            width: 34,
            height: 34,
            borderRadius: 10,
            background: accent,
            display: 'grid',
            placeItems: 'center',
            color: '#fff',
            flexShrink: 0,
          }}
        >
          {icon}
        </div>
        {code !== undefined ? (
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--faint)' }}>
            {code}
          </div>
        ) : null}
      </div>
      <div style={{ fontSize: 14, fontWeight: 700, marginTop: 10, lineHeight: 1.25 }}>{title}</div>
      {subtitle !== undefined ? (
        <div style={{ fontSize: 11.5, color: 'var(--faint)', marginTop: 2 }}>{subtitle}</div>
      ) : null}
      {pct !== undefined ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 12 }}>
          <div
            style={{
              flex: 1,
              height: 6,
              borderRadius: 99,
              background: 'var(--inset)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                height: '100%',
                width: `${pct}%`,
                borderRadius: 99,
                background: accent,
                transformOrigin: 'left',
                ...(reduced ? {} : { animation: 'growX .9s ease both .3s' }),
              }}
            />
          </div>
          <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)' }}>{pct}%</span>
        </div>
      ) : null}
    </div>
  );
};

/** Compact list row with an accent bar — used by deadlines, grading queue, at-risk lists. */
export const ListRow = ({
  accent = 'var(--primary)',
  title,
  subtitle,
  trailing,
}: {
  accent?: string;
  title: string;
  subtitle?: string;
  trailing?: ReactNode;
}): ReactNode => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      gap: 11,
      padding: 9,
      borderRadius: 11,
      background: 'var(--surface-2)',
    }}
  >
    <div style={{ width: 6, height: 34, borderRadius: 99, background: accent, flexShrink: 0 }} />
    <div style={{ minWidth: 0, flex: 1 }}>
      <div
        style={{
          fontSize: 12.5,
          fontWeight: 700,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {title}
      </div>
      {subtitle !== undefined ? (
        <div style={{ fontSize: 11, color: 'var(--faint)' }}>{subtitle}</div>
      ) : null}
    </div>
    {trailing !== undefined ? (
      <div style={{ fontSize: 11, fontWeight: 700, color: accent, whiteSpace: 'nowrap' }}>
        {trailing}
      </div>
    ) : null}
  </div>
);

/** Card section heading with optional trailing action (e.g. "View all"). */
export const SectionHeading = ({
  title,
  action,
}: {
  title: string;
  action?: ReactNode;
}): ReactNode => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
    <div style={{ fontSize: 14, fontWeight: 800 }}>{title}</div>
    {action !== undefined ? (
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--primary)' }}>{action}</div>
    ) : null}
  </div>
);

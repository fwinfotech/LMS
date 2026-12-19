import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';

/**
 * App-shell primitives (034) — the sidebar + topbar frame from the design handoff
 * (animation-design-system; see docs/design-spec.md). Pure inline styles + CSS-var tokens.
 */

/** Brand lockup: gradient logo tile + wordmark + tier line, with an optional tenant pill. */
export const Brand = ({ tenant }: { tenant?: string }): ReactNode => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
    <div
      style={{
        width: 38,
        height: 38,
        borderRadius: 11,
        background: 'linear-gradient(140deg,var(--primary),var(--accent))',
        display: 'grid',
        placeItems: 'center',
        boxShadow: '0 8px 20px -6px var(--ring)',
        flexShrink: 0,
      }}
    >
      <div
        style={{
          width: 15,
          height: 15,
          borderRadius: '50%',
          background: 'var(--on-primary)',
          boxShadow: '0 0 0 3px color-mix(in srgb, var(--on-primary) 30%, transparent) inset',
          opacity: 0.95,
        }}
      />
    </div>
    <div style={{ lineHeight: 1.05 }}>
      <div
        style={{
          fontFamily: 'var(--font-display)',
          fontWeight: 700,
          fontSize: 19,
          letterSpacing: '-.02em',
        }}
      >
        Femto LMS
      </div>
      <div
        style={{
          fontSize: 10.5,
          fontWeight: 600,
          letterSpacing: '.14em',
          textTransform: 'uppercase',
          color: 'var(--faint)',
        }}
      >
        Learning Platform
      </div>
    </div>
    {tenant !== undefined && tenant.length > 0 ? (
      <>
        <div
          style={{ width: 1, height: 26, background: 'var(--border-strong)', margin: '0 4px' }}
        />
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 7,
            padding: '7px 12px',
            borderRadius: 999,
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            fontSize: 12.5,
            fontWeight: 600,
            color: 'var(--muted)',
            boxShadow: 'var(--shadow)',
          }}
        >
          <span
            style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--success)' }}
          />
          {tenant}
        </span>
      </>
    ) : null}
  </div>
);

/** Full-height shell: fixed sidebar + scrollable main column. */
export const AppLayout = ({
  sidebar,
  children,
}: {
  sidebar: ReactNode;
  children: ReactNode;
}): ReactNode => (
  <div
    style={{ display: 'flex', minHeight: '100vh', background: 'var(--bg)', color: 'var(--text)' }}
  >
    {sidebar}
    <main
      style={{ flex: 1, minWidth: 0, padding: '22px clamp(18px,4vw,32px)', overflow: 'hidden' }}
    >
      {children}
    </main>
  </div>
);

/** Left navigation rail (198px). `header` is the section eyebrow, `footer` the user chip. */
export const Sidebar = ({
  brand,
  header,
  footer,
  children,
}: {
  brand?: ReactNode;
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}): ReactNode => (
  <aside
    style={{
      width: 224,
      flexShrink: 0,
      borderRight: '1px solid var(--border)',
      padding: '18px 12px',
      display: 'flex',
      flexDirection: 'column',
      gap: 4,
      background: 'var(--surface)',
    }}
  >
    {brand !== undefined ? <div style={{ padding: '2px 6px 14px' }}>{brand}</div> : null}
    {header !== undefined ? (
      <div
        style={{
          padding: '4px 10px 12px',
          fontSize: 10.5,
          fontWeight: 700,
          letterSpacing: '.13em',
          textTransform: 'uppercase',
          color: 'var(--faint)',
        }}
      >
        {header}
      </div>
    ) : null}
    {children}
    {footer !== undefined ? <div style={{ marginTop: 'auto' }}>{footer}</div> : null}
  </aside>
);

/** A sidebar row. Presentational — wrap in a router link and pass `active`. */
export const SidebarNavItem = ({
  icon,
  label,
  active = false,
  badge,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  badge?: string | number;
}): ReactNode => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      padding: '9px 10px',
      borderRadius: 10,
      cursor: 'pointer',
      color: active ? 'var(--primary)' : 'var(--muted)',
      background: active ? 'var(--primary-weak)' : 'transparent',
      fontWeight: 600,
    }}
  >
    <span style={{ display: 'grid', placeItems: 'center', width: 18, height: 18 }}>{icon}</span>
    <span style={{ fontSize: 13.5, fontWeight: 600, whiteSpace: 'nowrap' }}>{label}</span>
    {badge !== undefined && badge !== '' ? (
      <span
        style={{
          marginLeft: 'auto',
          fontSize: 10.5,
          fontWeight: 700,
          padding: '1px 7px',
          borderRadius: 999,
          background: 'var(--primary)',
          color: 'var(--on-primary)',
        }}
      >
        {badge}
      </span>
    ) : null}
  </div>
);

/** User chip for the sidebar footer. */
export const UserChip = ({
  initials,
  name,
  sub,
  color = 'var(--primary)',
}: {
  initials: string;
  name: string;
  sub: string;
  color?: string;
}): ReactNode => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      padding: 10,
      borderRadius: 12,
      background: 'var(--surface-2)',
    }}
  >
    <div
      style={{
        width: 32,
        height: 32,
        borderRadius: 9,
        background: color,
        color: '#fff',
        display: 'grid',
        placeItems: 'center',
        fontWeight: 700,
        fontSize: 12.5,
        flexShrink: 0,
      }}
    >
      {initials}
    </div>
    <div style={{ lineHeight: 1.15, minWidth: 0 }}>
      <div
        style={{
          fontSize: 12.5,
          fontWeight: 700,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {name}
      </div>
      <div
        style={{
          fontSize: 10.5,
          color: 'var(--faint)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {sub}
      </div>
    </div>
  </div>
);

/** Page header row: eyebrow + title on the left, actions (search/notif/CTA) on the right. */
export const PageHeader = ({
  eyebrow,
  title,
  actions,
}: {
  eyebrow?: string;
  title: string;
  actions?: ReactNode;
}): ReactNode => (
  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, marginBottom: 18 }}>
    <div style={{ minWidth: 0 }}>
      {eyebrow !== undefined ? (
        <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--primary)', marginBottom: 3 }}>
          {eyebrow}
        </div>
      ) : null}
      <h1 style={{ margin: 0, fontSize: 24, fontWeight: 800, letterSpacing: '-.02em' }}>{title}</h1>
    </div>
    <div style={{ flex: 1 }} />
    {actions !== undefined ? (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>{actions}</div>
    ) : null}
  </div>
);

export interface IconButtonProps extends Omit<HTMLAttributes<HTMLButtonElement>, 'type'> {
  /** Show a notification dot in the top-right. */
  dot?: boolean;
}

/** 40×40 square icon button (matches the design's secondary controls). */
export const IconButton = ({
  dot = false,
  style,
  children,
  ...rest
}: IconButtonProps): ReactNode => (
  <button
    type="button"
    {...rest}
    style={{
      position: 'relative',
      width: 40,
      height: 40,
      borderRadius: 11,
      border: '1px solid var(--border)',
      background: 'var(--surface)',
      color: 'var(--muted)',
      display: 'grid',
      placeItems: 'center',
      cursor: 'pointer',
      ...style,
    }}
  >
    {children}
    {dot ? (
      <span
        style={{
          position: 'absolute',
          top: 9,
          right: 10,
          width: 7,
          height: 7,
          borderRadius: '50%',
          background: 'var(--danger)',
          border: '2px solid var(--surface)',
        }}
      />
    ) : null}
  </button>
);

const searchWrap: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '0 14px',
  height: 40,
  borderRadius: 11,
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  color: 'var(--faint)',
  fontSize: 12.5,
  minWidth: 180,
};

/** Search field used in page headers. Controlled when `value`/`onChange` are supplied. */
export const SearchField = ({
  placeholder = 'Search…',
  value,
  onValueChange,
}: {
  placeholder?: string;
  value?: string;
  onValueChange?: (v: string) => void;
}): ReactNode => (
  <label style={searchWrap}>
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3-3" />
    </svg>
    <input
      type="search"
      placeholder={placeholder}
      {...(value !== undefined ? { value } : {})}
      onChange={(e) => onValueChange?.(e.target.value)}
      style={{
        border: 'none',
        outline: 'none',
        background: 'transparent',
        color: 'var(--text)',
        fontSize: 12.5,
        fontFamily: 'var(--font-body)',
        width: '100%',
      }}
    />
  </label>
);

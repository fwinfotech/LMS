import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const base: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  height: 40,
  padding: '0 16px',
  borderRadius: 11,
  fontWeight: 700,
  fontSize: 13,
  fontFamily: 'var(--font-body)',
  cursor: 'pointer',
  border: '1px solid transparent',
  transition: 'background-color .28s ease, color .28s ease, box-shadow .28s ease',
};

const variants: Record<ButtonVariant, CSSProperties> = {
  primary: {
    background: 'var(--primary)',
    color: 'var(--on-primary)',
    boxShadow: '0 10px 22px -10px var(--ring)',
  },
  secondary: { background: 'var(--surface)', color: 'var(--text)', borderColor: 'var(--border)' },
  ghost: { background: 'transparent', color: 'var(--muted)' },
  danger: { background: 'var(--danger)', color: '#ffffff' },
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
}

export const Button = ({
  variant = 'primary',
  loading = false,
  children,
  style,
  disabled,
  ...rest
}: ButtonProps): ReactNode => {
  const isDisabled = disabled === true || loading;
  return (
    <button
      {...rest}
      disabled={isDisabled}
      aria-busy={loading}
      style={{
        ...base,
        ...variants[variant],
        ...(isDisabled ? { opacity: 0.6, cursor: 'not-allowed' } : {}),
        ...style,
      }}
    >
      {loading ? 'Loading…' : children}
    </button>
  );
};

import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  forwardRef,
  type InputHTMLAttributes,
  type ReactNode,
  useState,
} from 'react';

import { focusRing, t } from './tokens';

/**
 * Web primitives over the design tokens (FR-008). This is the ONLY place style values live; every
 * value reads from a named token (`t.*`) — no raw hex/pixel literals. Views compose these instead of
 * inlining styles. All interactive primitives carry a visible focus ring (FR-014) and an accessible
 * name (FR-016).
 */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const buttonBase: CSSProperties = {
  borderRadius: t.radiusMd,
  padding: `${t.space2} ${t.space4}`,
  fontSize: t.fontSm,
  cursor: 'pointer',
  border: `1px solid transparent`,
  lineHeight: 1.2,
};

const buttonVariant: Record<ButtonVariant, CSSProperties> = {
  primary: { background: t.accent, color: t.accentText },
  secondary: { background: t.surfaceAlt, color: t.text, borderColor: t.border },
  ghost: { background: 'transparent', color: t.textMuted, borderColor: t.border },
  danger: { background: t.danger, color: t.dangerText },
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', style, ...rest },
  ref,
) {
  const [focused, setFocused] = useState(false);
  return (
    <button
      ref={ref}
      type={rest.type ?? 'button'}
      {...rest}
      onFocus={(e) => {
        setFocused(true);
        rest.onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        rest.onBlur?.(e);
      }}
      style={{
        ...buttonBase,
        ...buttonVariant[variant],
        ...(focused ? focusRing : {}),
        ...(rest.disabled ? { opacity: 0.5, cursor: 'not-allowed' } : {}),
        ...style,
      }}
    />
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name — required for icon-only controls (FR-016). */
  label: string;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, children, style, ...rest },
  ref,
) {
  const [focused, setFocused] = useState(false);
  return (
    <button
      ref={ref}
      type={rest.type ?? 'button'}
      aria-label={label}
      title={label}
      {...rest}
      onFocus={(e) => {
        setFocused(true);
        rest.onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        rest.onBlur?.(e);
      }}
      style={{
        background: 'transparent',
        color: t.textMuted,
        border: `1px solid ${t.border}`,
        borderRadius: t.radiusSm,
        padding: `${t.space1} ${t.space2}`,
        cursor: 'pointer',
        fontSize: t.fontSm,
        ...(focused ? focusRing : {}),
        ...(rest.disabled ? { opacity: 0.5, cursor: 'not-allowed' } : {}),
        ...style,
      }}
    >
      {children}
    </button>
  );
});

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { style, ...rest },
  ref,
) {
  const [focused, setFocused] = useState(false);
  return (
    <input
      ref={ref}
      {...rest}
      onFocus={(e) => {
        setFocused(true);
        rest.onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        rest.onBlur?.(e);
      }}
      style={{
        background: t.surface,
        color: t.text,
        border: `1px solid ${t.border}`,
        borderRadius: t.radiusSm,
        padding: `${t.space2} ${t.space3}`,
        fontSize: t.fontSm,
        ...(focused ? focusRing : {}),
        ...style,
      }}
    />
  );
});

export const Surface = forwardRef<
  HTMLDivElement,
  { children?: ReactNode; style?: CSSProperties } & React.HTMLAttributes<HTMLDivElement>
>(function Surface({ children, style, ...rest }, ref) {
  return (
    <div ref={ref} {...rest} style={{ background: t.surface, color: t.text, ...style }}>
      {children}
    </div>
  );
});

export const Card = forwardRef<
  HTMLDivElement,
  { children?: ReactNode; style?: CSSProperties } & React.HTMLAttributes<HTMLDivElement>
>(function Card({ children, style, ...rest }, ref) {
  return (
    <div
      ref={ref}
      {...rest}
      style={{
        background: t.surfaceAlt,
        color: t.text,
        border: `1px solid ${t.border}`,
        borderRadius: t.radiusMd,
        padding: `${t.space2} ${t.space3}`,
        boxShadow: t.elevation1,
        ...style,
      }}
    >
      {children}
    </div>
  );
});

type TextTone = 'default' | 'muted' | 'accent' | 'danger';
const toneColor: Record<TextTone, string> = {
  default: t.text,
  muted: t.textMuted,
  accent: t.accent,
  danger: t.danger,
};

export function Text({
  children,
  tone = 'default',
  size = 'sm',
  weight,
  as: As = 'span',
  style,
  ...rest
}: {
  children?: ReactNode;
  tone?: TextTone;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  weight?: number;
  as?: 'span' | 'p' | 'div' | 'h1' | 'h2' | 'h3' | 'label';
  style?: CSSProperties;
} & React.HTMLAttributes<HTMLElement>) {
  const fontSize = { xs: t.fontXs, sm: t.fontSm, md: t.fontMd, lg: t.fontLg, xl: t.fontXl }[size];
  return (
    <As {...rest} style={{ color: toneColor[tone], fontSize, fontWeight: weight, ...style }}>
      {children}
    </As>
  );
}

import type { CSSProperties } from 'react';

/** Minimal inline-style design tokens (no CSS framework dependency for the foundation). */
export const theme = {
  bg: '#0f1115',
  panel: '#171a21',
  panelAlt: '#1e222b',
  border: '#2a2f3a',
  text: '#e6e9ef',
  muted: '#9aa3b2',
  accent: '#5b8cff',
  danger: '#ff6b6b',
} as const;

export const STATUS_COLOR: Record<string, string> = {
  open: '#9aa3b2',
  in_progress: '#5b8cff',
  blocked: '#ff6b6b',
  done: '#4caf78',
};

export const card: CSSProperties = {
  background: theme.panelAlt,
  border: `1px solid ${theme.border}`,
  borderRadius: 8,
  padding: '8px 10px',
  marginBottom: 8,
  color: theme.text,
  fontSize: 13,
};

export const button: CSSProperties = {
  background: theme.accent,
  color: '#fff',
  border: 'none',
  borderRadius: 6,
  padding: '8px 14px',
  cursor: 'pointer',
  fontSize: 13,
};

export const input: CSSProperties = {
  background: theme.panel,
  border: `1px solid ${theme.border}`,
  borderRadius: 6,
  padding: '8px 10px',
  color: theme.text,
  fontSize: 13,
};

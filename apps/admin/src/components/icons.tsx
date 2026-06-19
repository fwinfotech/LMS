import type { ReactNode } from 'react';

const Icon = ({ children, size = 18 }: { children: ReactNode; size?: number }): ReactNode => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.1"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const HomeIcon = (p: { size?: number }): ReactNode => (
  <Icon {...p}>
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5 9.5V21h14V9.5" />
  </Icon>
);
export const BuildingIcon = (p: { size?: number }): ReactNode => (
  <Icon {...p}>
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <path d="M9 8h2M13 8h2M9 12h2M13 12h2M9 16h6" />
  </Icon>
);
export const ChartIcon = (p: { size?: number }): ReactNode => (
  <Icon {...p}>
    <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
  </Icon>
);
export const ShieldIcon = (p: { size?: number }): ReactNode => (
  <Icon {...p}>
    <path d="M12 3l8 3v5c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z" />
    <path d="m9 12 2 2 4-4" />
  </Icon>
);
export const PlugIcon = (p: { size?: number }): ReactNode => (
  <Icon {...p}>
    <path d="M9 2v6M15 2v6M7 8h10v3a5 5 0 0 1-10 0z" />
    <path d="M12 16v6" />
  </Icon>
);
export const ClockIcon = (p: { size?: number }): ReactNode => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </Icon>
);
export const SunIcon = (p: { size?: number }): ReactNode => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="4.2" />
    <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" />
  </Icon>
);
export const MoonIcon = ({ size = 15 }: { size?: number }): ReactNode => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.6 6.6 0 0 0 9.8 9.8Z" />
  </svg>
);
export const LogOutIcon = (p: { size?: number }): ReactNode => (
  <Icon {...p}>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <path d="m16 17 5-5-5-5M21 12H9" />
  </Icon>
);

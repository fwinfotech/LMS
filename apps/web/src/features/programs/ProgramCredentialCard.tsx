import { Badge } from '@repo/ui-web';
import type { ReactNode } from 'react';

import { AwardIcon } from '../../components/icons';
import type { ProgramCredentialView } from '../../lib/api-hooks';

const fmtDate = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

/**
 * The latched program-completion credential (051). Mirrors the per-course certificate card: a branded
 * header, the issue date, the serial, and a public verify link (`/v1/program-credentials/verify`).
 * Shown only once the program's required set is complete and the spanning credential has been issued.
 */
export const ProgramCredentialCard = ({
  credential,
  title,
}: {
  credential: ProgramCredentialView;
  title: string;
}): ReactNode => (
  <div
    style={{
      background: 'var(--surface)',
      border: '1px solid var(--border)',
      borderRadius: 16,
      overflow: 'hidden',
      boxShadow: 'var(--shadow)',
    }}
  >
    <div
      style={{
        background: 'linear-gradient(125deg,var(--success),var(--primary))',
        padding: '18px 16px',
        color: '#fff',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
      }}
    >
      <div
        style={{
          width: 40,
          height: 40,
          borderRadius: 11,
          background: 'rgba(255,255,255,.22)',
          display: 'grid',
          placeItems: 'center',
          flexShrink: 0,
        }}
      >
        <AwardIcon size={22} />
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', opacity: 0.85 }}>
          PROGRAM CERTIFICATE
        </div>
        <div style={{ fontSize: 15, fontWeight: 800, lineHeight: 1.25 }}>{title}</div>
      </div>
    </div>
    <div style={{ padding: 16 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 8,
        }}
      >
        <span style={{ fontSize: 12, color: 'var(--faint)' }}>
          Issued {fmtDate(credential.issuedAt)}
        </span>
        <Badge tone="success">issued</Badge>
      </div>
      <div
        style={{
          fontFamily: 'var(--font-mono)',
          fontSize: 12,
          color: 'var(--muted)',
          wordBreak: 'break-all',
        }}
      >
        {credential.serial}
      </div>
      <a
        href={`/v1/program-credentials/verify?serial=${encodeURIComponent(credential.serial)}`}
        target="_blank"
        rel="noreferrer"
        style={{
          display: 'inline-flex',
          marginTop: 12,
          fontSize: 12.5,
          fontWeight: 700,
          color: 'var(--primary)',
          textDecoration: 'none',
        }}
      >
        Verify credential →
      </a>
    </div>
  </div>
);

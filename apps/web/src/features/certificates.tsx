import { Badge, Card, PageHeader } from '@repo/ui-web';
import type { ReactNode } from 'react';

import { AwardIcon } from '../components/icons';
import { type CertificateView, useCatalog, useMyCertificates } from '../lib/api-hooks';

const fmtDate = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

const CertCard = ({ cert, title }: { cert: CertificateView; title: string }): ReactNode => (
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
        background: 'linear-gradient(125deg,var(--primary),var(--accent))',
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
          CERTIFICATE OF COMPLETION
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
        <span style={{ fontSize: 12, color: 'var(--faint)' }}>Issued {fmtDate(cert.issuedAt)}</span>
        <Badge tone={cert.status === 'issued' ? 'success' : 'danger'}>{cert.status}</Badge>
      </div>
      <div
        style={{
          fontFamily: 'var(--font-mono)',
          fontSize: 12,
          color: 'var(--muted)',
          wordBreak: 'break-all',
        }}
      >
        {cert.serial}
      </div>
      <a
        href={`/v1/certificates/verify?serial=${encodeURIComponent(cert.serial)}`}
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

/** Learner certificates gallery (038) — wired to /v1/me/certificates; titles resolved via catalog. */
export const Certificates = (): ReactNode => {
  const { data, isLoading, isError } = useMyCertificates();
  const { data: catalog } = useCatalog('');
  const certs = data ?? [];
  const titleOf = (courseId: string): string =>
    catalog?.items.find((c) => c.id === courseId)?.title ?? `Course ${courseId.slice(0, 8)}`;

  return (
    <div>
      <PageHeader eyebrow="Achievements" title="Certificates" />
      {isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}
      {isError ? <p role="alert">Couldn’t load your certificates.</p> : null}
      {!isLoading && !isError && certs.length === 0 ? (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 11,
                background: 'var(--success)',
                display: 'grid',
                placeItems: 'center',
                color: '#fff',
              }}
            >
              <AwardIcon size={20} />
            </div>
            <p style={{ margin: 0, color: 'var(--muted)' }}>
              No certificates yet. Complete a course to earn a verifiable, shareable credential.
            </p>
          </div>
        </Card>
      ) : null}
      <div
        style={{
          display: 'grid',
          gap: 12,
          gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
        }}
      >
        {certs.map((cert) => (
          <CertCard key={cert.id} cert={cert} title={titleOf(cert.courseId)} />
        ))}
      </div>
    </div>
  );
};

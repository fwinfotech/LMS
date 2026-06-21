import { Card, PageHeader } from '@repo/ui-web';
import type { ReactNode } from 'react';

import { CompassIcon } from '../../components/icons';
import { useCatalog, useMyProgramCredentials } from '../../lib/api-hooks';
import { ProgramCard, type ProgramSummary } from './ProgramCard';

const ACCENTS = ['var(--primary)', 'var(--accent)', 'var(--success)', 'var(--warn)'];

/**
 * Programs browse (051 surface). A paginated published-program catalog read-model is deferred in 051
 * (owned by the catalog feature consuming `ProgramPublished`); until it ships, the learner's programs are
 * composed from the authenticated reads that DO exist — the issued program credentials. Each program tile
 * links to its detail, where progress, member courses, and the completion certificate are shown.
 */
export const Programs = (): ReactNode => {
  const { data: credentials, isLoading, isError } = useMyProgramCredentials();
  const { data: catalog } = useCatalog('');

  const titleOf = (programId: string): string =>
    catalog?.items.find((c) => c.id === programId)?.title ?? `Program ${programId.slice(0, 8)}`;

  const programs: ProgramSummary[] = (credentials ?? []).map((c) => ({
    id: c.programId,
    title: titleOf(c.programId),
    courseCount: 0,
    competencyCount: 0,
    completed: true,
  }));

  return (
    <div>
      <PageHeader eyebrow="Learning paths" title="Programs" />

      {isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}
      {isError ? <p role="alert">Couldn’t load your programs.</p> : null}

      {!isLoading && !isError && programs.length === 0 ? (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 11,
                background: 'var(--primary)',
                display: 'grid',
                placeItems: 'center',
                color: '#fff',
                flexShrink: 0,
              }}
            >
              <CompassIcon size={20} />
            </div>
            <p style={{ margin: 0, color: 'var(--muted)' }}>
              No programs yet. A program bundles several courses into a guided path — enroll in one
              to track your progress toward a program certificate.
            </p>
          </div>
        </Card>
      ) : null}

      <div
        style={{
          display: 'grid',
          gap: 12,
          gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
        }}
      >
        {programs.map((p, i) => (
          <ProgramCard key={p.id} program={p} accent={ACCENTS[i % ACCENTS.length] as string} />
        ))}
      </div>
    </div>
  );
};

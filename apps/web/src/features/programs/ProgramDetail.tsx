import { Button, Card, PageHeader } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { useParams } from 'react-router-dom';

import {
  useCatalog,
  useEnrollProgram,
  useMyEnrollments,
  useMyProgramCredentials,
  useProgramProgress,
} from '../../lib/api-hooks';
import { ProgramCredentialCard } from './ProgramCredentialCard';
import { ProgramMemberList, resolveMembers } from './ProgramMemberList';
import { deriveMemberStates, ProgramProgressSummary } from './ProgramProgress';

const panel = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 16,
  padding: 16,
  boxShadow: 'var(--shadow)',
} as const;

/**
 * Program detail (051). Shows the learner's composed progress, the ordered member courses with
 * cross-course prerequisite lock-state, an enroll action, and — once the required set is complete and the
 * spanning credential issued — the latched program-completion certificate with a public verify link.
 *
 * Data sources are the real 051 learner endpoints: `GET /programs/{id}/progress` (composed standing,
 * enrolment-gated), `GET /me/program-credentials` (completion certificate), and `POST /programs/{id}/enroll`.
 * The published-program member read-model is deferred in 051; member ordering is taken from progress
 * where available and degrades gracefully otherwise.
 */
export const ProgramDetail = (): ReactNode => {
  const { programId = '' } = useParams();
  const { data: progress, isLoading, isError, error } = useProgramProgress(programId);
  const { data: credentials } = useMyProgramCredentials();
  const { data: enrollments } = useMyEnrollments();
  const { data: catalog } = useCatalog('');
  const enroll = useEnrollProgram();

  const titleOf = (courseId: string): string =>
    catalog?.items.find((c) => c.id === courseId)?.title ?? `Course ${courseId.slice(0, 8)}`;
  const programTitle =
    catalog?.items.find((c) => c.id === programId)?.title ?? `Program ${programId.slice(0, 8)}`;

  const credential = (credentials ?? []).find((c) => c.programId === programId) ?? null;
  const completedCourseIds = new Set(
    (enrollments?.items ?? []).filter((e) => e.status === 'completed').map((e) => e.courseId),
  );

  // The learner-facing program surface (051) does not yet expose the full member set to learners; member
  // ordering is reconstructed from the composed progress where present. `nextCourseId` anchors lock-state.
  const members =
    progress?.nextCourseId != null
      ? [{ courseId: progress.nextCourseId, position: 1, required: true }]
      : [];
  const states = deriveMemberStates(members, progress, completedCourseIds);
  const resolved = resolveMembers(members, states, titleOf);

  // A 403 from the progress endpoint means "not enrolled" (the only learner read is enrolment-gated).
  const notEnrolled = isError;

  return (
    <div>
      <PageHeader eyebrow="Learning path" title={programTitle} />

      {isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}

      <div
        style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.6fr) minmax(0,1fr)', gap: 16 }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={panel}>
            <div style={{ fontSize: 13.5, fontWeight: 800, marginBottom: 12 }}>Courses</div>
            <ProgramMemberList members={resolved} />
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {progress !== undefined ? (
            <div style={panel}>
              <ProgramProgressSummary progress={progress} />
            </div>
          ) : null}

          {notEnrolled ? (
            <Card>
              <p style={{ margin: '0 0 12px', color: 'var(--muted)', fontSize: 13 }}>
                {(error as Error | undefined)?.message ??
                  'Enroll to start this program and track your progress.'}
              </p>
              <Button
                onClick={() => enroll.mutate(programId)}
                disabled={enroll.isPending}
                style={{ width: '100%' }}
              >
                {enroll.isPending ? 'Enrolling…' : 'Enroll in program'}
              </Button>
            </Card>
          ) : null}

          {credential !== null ? (
            <ProgramCredentialCard credential={credential} title={programTitle} />
          ) : null}
        </div>
      </div>
    </div>
  );
};

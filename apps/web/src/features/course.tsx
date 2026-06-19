import { PageHeader } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';

import { ClipboardCheckIcon, PlayIcon } from '../components/icons';
import {
  useCatalog,
  useCompleteLesson,
  useCourseAssessments,
  useCourseCurriculum,
  useCourseProgress,
} from '../lib/api-hooks';

const LockIcon = (): ReactNode => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
  >
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);
const ClockIcon = (): ReactNode => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
  >
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);

const TABS = ['Overview', 'Notes', 'Resources', 'Discussion'];

/** Course player (035): pixel-perfect player chrome wired to the progress API (percentage + counts).
 *  Lesson content/titles arrive when the learner-curriculum endpoint is wired (follow-up). */
export const CourseView = (): ReactNode => {
  const { courseId = '' } = useParams();
  const { data, isLoading, isError } = useCourseProgress(courseId);
  const { data: catalog } = useCatalog('');
  const { data: assessments } = useCourseAssessments(courseId);
  const { data: curriculum } = useCourseCurriculum(courseId);
  const complete = useCompleteLesson(courseId);
  const title =
    catalog?.items.find((c) => c.id === courseId)?.title ?? `Course ${courseId.slice(0, 8)}`;

  const pct = data?.percentage ?? 0;
  const total = data?.totalLessons ?? 0;
  const done = data?.completedLessons ?? 0;

  return (
    <div>
      <PageHeader eyebrow="Course" title={title} />

      {isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}
      {isError ? <p role="alert">Couldn’t load this course.</p> : null}

      <div
        style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.6fr) minmax(0,1fr)', gap: 16 }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Video frame */}
          <div
            style={{
              position: 'relative',
              borderRadius: 16,
              overflow: 'hidden',
              aspectRatio: '16 / 9',
              background: 'linear-gradient(135deg,#1e1b4b,#0c4a6e)',
              display: 'grid',
              placeItems: 'center',
              boxShadow: 'var(--shadow)',
            }}
          >
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background:
                  'radial-gradient(420px 200px at 30% 18%, rgba(129,140,248,.4), transparent)',
              }}
            />
            <button
              type="button"
              aria-label="Play"
              style={{
                position: 'relative',
                width: 62,
                height: 62,
                borderRadius: '50%',
                border: 'none',
                background: 'rgba(255,255,255,.94)',
                color: 'var(--primary)',
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
                boxShadow: '0 12px 30px -8px rgba(0,0,0,.5)',
              }}
            >
              <PlayIcon size={24} />
            </button>
            <div
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 0,
                padding: '12px 14px',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                color: '#fff',
                background: 'linear-gradient(180deg,transparent,rgba(0,0,0,.55))',
              }}
            >
              <span style={{ fontSize: 11, fontWeight: 600, fontFamily: 'var(--font-mono)' }}>
                {pct}%
              </span>
              <div
                style={{
                  flex: 1,
                  height: 5,
                  borderRadius: 99,
                  background: 'rgba(255,255,255,.3)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{ height: '100%', width: `${pct}%`, background: '#fff', borderRadius: 99 }}
                />
              </div>
              <span style={{ fontSize: 11, fontWeight: 600, fontFamily: 'var(--font-mono)' }}>
                {done}/{total || '—'}
              </span>
            </div>
          </div>

          {/* Tabs */}
          <div style={{ display: 'flex', gap: 6 }}>
            {TABS.map((t, i) => (
              <span
                key={t}
                style={{
                  padding: '8px 14px',
                  borderRadius: 10,
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                  color: i === 0 ? 'var(--on-primary)' : 'var(--muted)',
                  background: i === 0 ? 'var(--primary)' : 'var(--surface)',
                  border: '1px solid var(--border)',
                }}
              >
                {t}
              </span>
            ))}
          </div>

          {/* Lesson info */}
          <div
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: 14,
              padding: 16,
              boxShadow: 'var(--shadow)',
            }}
          >
            <div
              style={{
                fontSize: 11.5,
                fontWeight: 700,
                color: 'var(--primary)',
                textTransform: 'uppercase',
                letterSpacing: '.06em',
              }}
            >
              Progress
            </div>
            <div style={{ fontSize: 17, fontWeight: 800, marginTop: 5 }}>{pct}% complete</div>
            <p style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--muted)', margin: '10px 0 0' }}>
              {total > 0
                ? `You’ve completed ${done} of ${total} lessons in this course.`
                : 'Lesson content appears here as the course curriculum is published.'}
            </p>
          </div>
        </div>

        {/* Outline */}
        <div
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 16,
            padding: 16,
            boxShadow: 'var(--shadow)',
            height: 'max-content',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 12,
            }}
          >
            <span style={{ fontSize: 13.5, fontWeight: 800 }}>Course outline</span>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: 'var(--primary)',
                background: 'var(--primary-weak)',
                padding: '3px 9px',
                borderRadius: 99,
              }}
            >
              {pct}%
            </span>
          </div>
          {curriculum && curriculum.sections.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {curriculum.sections.map((sec) => (
                <div key={sec.sectionId}>
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      letterSpacing: '.06em',
                      color: 'var(--faint)',
                      marginBottom: 6,
                    }}
                  >
                    {sec.title}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    {sec.lessons.map((l) => {
                      const color = l.available
                        ? 'var(--primary)'
                        : l.reason === 'locked'
                          ? 'var(--faint)'
                          : 'var(--warn)';
                      return (
                        <div
                          key={l.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 11,
                            padding: 10,
                            borderRadius: 11,
                            background: 'var(--surface-2)',
                          }}
                        >
                          <span style={{ display: 'grid', placeItems: 'center', color }}>
                            {l.available ? (
                              <PlayIcon size={14} />
                            ) : l.reason === 'locked' ? (
                              <LockIcon />
                            ) : (
                              <ClockIcon />
                            )}
                          </span>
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
                              {l.title}
                            </div>
                            {l.durationMinutes ? (
                              <div style={{ fontSize: 10.5, color: 'var(--faint)' }}>
                                {l.durationMinutes} min
                              </div>
                            ) : null}
                          </div>
                          {l.available ? (
                            <button
                              type="button"
                              onClick={() => complete.mutate(l.id)}
                              disabled={complete.isPending}
                              style={{
                                border: '1px solid var(--border)',
                                background: 'var(--surface)',
                                color: 'var(--primary)',
                                fontWeight: 700,
                                fontSize: 11,
                                padding: '5px 10px',
                                borderRadius: 8,
                                cursor: 'pointer',
                              }}
                            >
                              Mark done
                            </button>
                          ) : (
                            <span
                              style={{ fontSize: 10.5, color: 'var(--faint)', fontWeight: 700 }}
                            >
                              {l.reason === 'locked' ? 'Locked' : 'Soon'}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p style={{ fontSize: 12.5, color: 'var(--faint)', margin: 0 }}>
              No lessons published yet.
            </p>
          )}
        </div>
      </div>

      {assessments !== undefined && assessments.length > 0 ? (
        <div
          style={{
            marginTop: 14,
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 16,
            padding: 16,
            boxShadow: 'var(--shadow)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <span style={{ color: 'var(--primary)' }}>
              <ClipboardCheckIcon size={16} />
            </span>
            <span style={{ fontSize: 13.5, fontWeight: 800 }}>Assessments</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {assessments.map((a) => (
              <div
                key={a.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 11,
                  padding: 11,
                  borderRadius: 11,
                  background: 'var(--surface-2)',
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>{a.title}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--faint)' }}>
                    {a.questionCount} question{a.questionCount === 1 ? '' : 's'}
                  </div>
                </div>
                <Link
                  to={`/assessments/${a.id}`}
                  style={{
                    padding: '7px 14px',
                    borderRadius: 9,
                    background: 'var(--primary)',
                    color: 'var(--on-primary)',
                    fontWeight: 700,
                    fontSize: 12,
                    textDecoration: 'none',
                  }}
                >
                  Start
                </Link>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};

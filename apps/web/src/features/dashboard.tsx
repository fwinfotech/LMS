import {
  Button,
  Card,
  CourseCard,
  HeroCard,
  IconButton,
  PageHeader,
  SearchField,
  SectionHeading,
  StatTile,
} from '@repo/ui-web';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { BellIcon, BookIcon, CalendarIcon, ChevronRightIcon, PlayIcon } from '../components/icons';
import {
  type EnrollmentView,
  useCatalog,
  useCourseProgress,
  useMyEnrollments,
} from '../lib/api-hooks';
import { OnboardingChecklist } from './support/OnboardingChecklist';

const ACCENTS = ['var(--primary)', 'var(--accent)', 'var(--success)', 'var(--warn)'];

/** A course tile that resolves its own progress (React Query dedupes/caches per courseId). */
const EnrolledCourseCard = ({
  enrollment,
  title,
  accent,
}: {
  enrollment: EnrollmentView;
  title: string;
  accent: string;
}): ReactNode => {
  const { data } = useCourseProgress(enrollment.courseId);
  return (
    <Link
      to={`/courses/${enrollment.courseId}`}
      style={{ textDecoration: 'none', color: 'inherit' }}
    >
      <CourseCard
        title={title}
        code={enrollment.courseId.slice(0, 8)}
        subtitle="Enrolled"
        accent={accent}
        icon={<BookIcon size={18} />}
        progress={data?.percentage ?? 0}
      />
    </Link>
  );
};

/** Learner dashboard (036) — pixel-perfect to the handoff; wired to enrollment + progress APIs. */
export const Dashboard = (): ReactNode => {
  const navigate = useNavigate();
  const { data, isLoading, isError } = useMyEnrollments();
  const { data: catalog } = useCatalog('');

  const enrollments = data?.items ?? [];
  const active = enrollments.filter((e) => e.status === 'active');
  const titleOf = (courseId: string): string =>
    catalog?.items.find((c) => c.id === courseId)?.title ?? `Course ${courseId.slice(0, 8)}`;
  const hero = active[0];
  const { data: heroProgress } = useCourseProgress(hero?.courseId ?? '');

  return (
    <div>
      <PageHeader
        eyebrow="Welcome back"
        title="Dashboard"
        actions={
          <>
            <SearchField placeholder="Search courses…" />
            <IconButton dot aria-label="Notifications">
              <BellIcon size={17} />
            </IconButton>
            <Button onClick={() => navigate('/catalog')}>Browse catalog</Button>
          </>
        }
      />

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <StatTile label="Active courses" value={String(active.length)} sub="In progress" />
        <StatTile label="Enrollments" value={String(enrollments.length)} sub="All time" />
        <StatTile
          label="Available"
          value={String(catalog?.items.length ?? 0)}
          sub="In the catalog"
        />
      </div>

      <div
        style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.55fr) minmax(0,1fr)', gap: 14 }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {hero !== undefined ? (
            <HeroCard
              eyebrow="Continue learning"
              title={titleOf(hero.courseId)}
              subtitle="Pick up where you left off"
              progress={heroProgress?.percentage ?? 0}
              action={
                <Link to={`/courses/${hero.courseId}`} style={{ textDecoration: 'none' }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '10px 18px',
                      borderRadius: 11,
                      background: '#fff',
                      color: 'var(--primary)',
                      fontWeight: 700,
                      fontSize: 13.5,
                    }}
                  >
                    <PlayIcon size={15} />
                    Resume lesson
                  </span>
                </Link>
              }
            />
          ) : (
            <HeroCard
              eyebrow="Get started"
              title="Find your first course"
              subtitle="Browse the catalog and enroll to begin learning"
              action={
                <Link to="/catalog" style={{ textDecoration: 'none' }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '10px 18px',
                      borderRadius: 11,
                      background: '#fff',
                      color: 'var(--primary)',
                      fontWeight: 700,
                      fontSize: 13.5,
                    }}
                  >
                    Browse catalog
                    <ChevronRightIcon size={15} />
                  </span>
                </Link>
              }
            />
          )}

          <SectionHeading
            title="My courses"
            action={
              <Link to="/catalog" style={{ color: 'inherit', textDecoration: 'none' }}>
                View all
              </Link>
            }
          />

          {isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}
          {isError ? <p role="alert">Couldn’t load your courses.</p> : null}
          {!isLoading && !isError && active.length === 0 ? (
            <Card>
              <p style={{ color: 'var(--muted)', margin: 0 }}>
                No active courses yet. <Link to="/catalog">Browse the catalog →</Link>
              </p>
            </Card>
          ) : null}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {active.map((e, i) => (
              <EnrolledCourseCard
                key={e.id}
                enrollment={e}
                title={titleOf(e.courseId)}
                accent={ACCENTS[i % ACCENTS.length]!}
              />
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <OnboardingChecklist />

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <span style={{ color: 'var(--danger)' }}>
                <CalendarIcon size={16} />
              </span>
              <span style={{ fontSize: 13.5, fontWeight: 800 }}>Upcoming deadlines</span>
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--faint)', margin: 0 }}>
              You’re all caught up — no deadlines due soon.
            </p>
          </Card>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '14px 16px',
              borderRadius: 16,
              background: 'var(--success-weak)',
              border: '1px solid color-mix(in srgb,var(--success) 26%, transparent)',
            }}
          >
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 11,
                background: 'var(--success)',
                display: 'grid',
                placeItems: 'center',
                color: '#fff',
                flexShrink: 0,
              }}
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
              >
                <circle cx="12" cy="8" r="5" />
                <path d="M8.5 13 7 22l5-3 5 3-1.5-9" />
              </svg>
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--success)' }}>
                Certificates
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                Verifiable · shareable to LinkedIn
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

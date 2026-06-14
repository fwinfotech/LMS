import { Card, ProgressBar } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { useParams } from 'react-router-dom';

import { useCourseProgress } from '../lib/api-hooks';

/** Course view (030): shows computed progress for the course over the progress API. */
export const CourseView = (): ReactNode => {
  const { courseId = '' } = useParams();
  const { data, isLoading, isError } = useCourseProgress(courseId);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card>
        <h1 style={{ marginTop: 0, fontFamily: 'var(--font-display)' }}>
          Course {courseId.slice(0, 8)}
        </h1>
        {isLoading && <p style={{ color: 'var(--muted)' }}>Loading progress…</p>}
        {isError && <p role="alert">Couldn’t load progress.</p>}
        {data && (
          <>
            <ProgressBar value={data.percentage} label={`${data.percentage}% complete`} />
            {data.totalLessons !== undefined && (
              <p style={{ color: 'var(--muted)', fontSize: 14 }}>
                {data.completedLessons ?? 0} of {data.totalLessons} lessons completed
              </p>
            )}
          </>
        )}
      </Card>
    </div>
  );
};

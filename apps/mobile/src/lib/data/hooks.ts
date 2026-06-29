import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { mapCurriculum, mapEnrollments, mapProgress } from './mappers';
import { qk } from './query-keys';
import type { CourseCurriculum, CourseProgressView, EnrollmentSummary } from './types';
import { useApiClient } from './use-api-client';

/**
 * Learner data hooks (slice 205). Thin TanStack Query wrappers over the typed client; each maps the
 * untyped `{ data }` envelope through a defensive mapper. Consumed by Home/Course screens in 206.
 */

export function useEnrollments(): UseQueryResult<EnrollmentSummary[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.enrollments(),
    queryFn: async () => {
      const res = await client.GET('/me/enrollments');
      return mapEnrollments(res.data);
    },
  });
}

export function useCourseLearn(courseId: string): UseQueryResult<CourseCurriculum> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.courseLearn(courseId),
    queryFn: async () => {
      const res = await client.GET('/courses/{courseId}/learn', {
        params: { path: { courseId } },
      });
      return mapCurriculum(res.data);
    },
    enabled: courseId.length > 0,
  });
}

export function useCourseProgress(courseId: string): UseQueryResult<CourseProgressView> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.courseProgress(courseId),
    queryFn: async () => {
      const res = await client.GET('/courses/{courseId}/progress', {
        params: { path: { courseId } },
      });
      return mapProgress(res.data);
    },
    enabled: courseId.length > 0,
  });
}

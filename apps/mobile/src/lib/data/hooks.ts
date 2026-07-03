import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import {
  mapCatalogPage,
  mapCourse,
  mapCurriculum,
  mapEnrollments,
  mapProgramCredentials,
  mapProgramProgress,
  mapProgress,
} from './mappers';
import { qk } from './query-keys';
import type {
  CatalogPage,
  CourseCurriculum,
  CourseProgressView,
  CourseSummary,
  EnrollmentSummary,
  ProgramCredential,
  ProgramProgressView,
} from './types';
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

/**
 * The published catalog (slice 207). The OpenAPI contract doesn't expose the catalog query params, so
 * this fetches the default page and the screen filters client-side via `filterCatalog` — server-side
 * search + facets is a follow-up (requires the API to surface the query params in its OpenAPI doc).
 */
export function useCatalog(): UseQueryResult<CatalogPage> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.catalog('all'),
    queryFn: async () => {
      const res = await client.GET('/catalog/courses');
      return mapCatalogPage(res.data);
    },
  });
}

/** Self-enroll in a course; refreshes the enrollment list on success. The server enroll is idempotent. */
export function useEnroll(): UseMutationResult<unknown, Error, string> {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (courseId: string) => {
      const res = await client.POST('/courses/{courseId}/enroll', {
        params: { path: { courseId } },
        body: {},
      });
      if (res.error !== undefined) throw new Error('Enrollment failed');
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.enrollments() });
    },
  });
}

export function useProgramCredentials(): UseQueryResult<ProgramCredential[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.programCredentials(),
    queryFn: async () => {
      const res = await client.GET('/me/program-credentials');
      return mapProgramCredentials(res.data);
    },
  });
}

export function useProgramProgress(programId: string): UseQueryResult<ProgramProgressView> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.programProgress(programId),
    queryFn: async () => {
      const res = await client.GET('/programs/{id}/progress', {
        params: { path: { id: programId } },
      });
      return mapProgramProgress(res.data);
    },
    enabled: programId.length > 0,
  });
}

export function useCourse(courseId: string): UseQueryResult<CourseSummary> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.course(courseId),
    queryFn: async () => {
      const res = await client.GET('/courses/{id}', { params: { path: { id: courseId } } });
      return mapCourse(res.data);
    },
    enabled: courseId.length > 0,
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

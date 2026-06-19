import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiFetch } from './api';
import { useAuth } from './auth';

/** Fetch JSON and unwrap the { data, meta } envelope (Art. X). */
const json = async <T>(apiFetch: ApiFetch, path: string, init?: RequestInit): Promise<T> => {
  const res = await apiFetch(path, init);
  const body = (await res.json()) as { data: T };
  return body.data;
};

const post = (payload?: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
});

export interface CatalogCourse {
  id: string;
  title: string;
  description: string;
}
export interface EnrollmentView {
  id: string;
  courseId: string;
  status: string;
}
export interface CourseProgress {
  percentage: number;
  completedLessons?: number;
  totalLessons?: number;
}
export interface CertificateView {
  id: string;
  courseId: string;
  serial: string;
  status: 'issued' | 'revoked';
  issuedAt: string;
}

export const useCatalog = (q: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['catalog', q],
    queryFn: () =>
      json<{ items: CatalogCourse[] }>(apiFetch, `/v1/catalog/courses?q=${encodeURIComponent(q)}`),
  });
};

export const useMyEnrollments = () => {
  const { apiFetch, session } = useAuth();
  return useQuery({
    queryKey: ['enrollments', session?.accountId],
    queryFn: () => json<{ items: EnrollmentView[] }>(apiFetch, '/v1/me/enrollments'),
    enabled: session !== null,
  });
};

export const useEnroll = () => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (courseId: string) =>
      json<EnrollmentView>(apiFetch, `/v1/courses/${courseId}/enroll`, post()),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['enrollments'] });
    },
  });
};

export const useCourseProgress = (courseId: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['progress', courseId],
    queryFn: () => json<CourseProgress>(apiFetch, `/v1/courses/${courseId}/progress`),
  });
};

export const useMyCertificates = () => {
  const { apiFetch, session } = useAuth();
  return useQuery({
    queryKey: ['certificates', session?.accountId],
    queryFn: () => json<CertificateView[]>(apiFetch, '/v1/me/certificates'),
    enabled: session !== null,
  });
};

export const useCompleteLesson = (courseId: string) => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (lessonId: string) =>
      json<unknown>(apiFetch, `/v1/courses/${courseId}/lessons/${lessonId}/complete`, post()),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['progress', courseId] });
    },
  });
};

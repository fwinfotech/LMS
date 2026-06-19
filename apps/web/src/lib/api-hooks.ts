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

export interface AssessmentListItem {
  id: string;
  title: string;
  questionCount: number;
  dueAt?: string | null;
  timeLimitMinutes?: number | null;
}
export interface TakeQuestion {
  id: string;
  position: number;
  type: string;
  prompt: string;
  options: string[];
  points: number;
}
export interface AssessmentTake {
  id: string;
  courseId: string;
  title: string;
  dueAt: string | null;
  timeLimitMinutes: number | null;
  maxAttempts: number;
  closed: boolean;
  questions: TakeQuestion[];
}
export interface AnswerEntry {
  questionId: string;
  response: (number | string)[];
}

export const useCourseAssessments = (courseId: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['assessments', courseId],
    queryFn: () => json<AssessmentListItem[]>(apiFetch, `/v1/courses/${courseId}/assessments`),
    enabled: courseId.length > 0,
  });
};

export const useAssessmentTake = (assessmentId: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['assessment-take', assessmentId],
    queryFn: () => json<AssessmentTake>(apiFetch, `/v1/assessments/${assessmentId}/take`),
    enabled: assessmentId.length > 0,
  });
};

export const useSubmitAssessment = (assessmentId: string) => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (answers: AnswerEntry[]) =>
      json<{ id: string; status: string }>(
        apiFetch,
        `/v1/assessments/${assessmentId}/submissions`,
        post({ answers }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['assessment-take', assessmentId] });
    },
  });
};

export interface SubmissionView {
  id: string;
  assessmentId: string;
  attemptNumber: number;
  status: string;
  score: number | null;
  maxScore: number | null;
  feedback: string | null;
  submittedAt: string;
}

export const useAssessmentSubmissions = (assessmentId: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['submissions', assessmentId],
    queryFn: () => json<SubmissionView[]>(apiFetch, `/v1/assessments/${assessmentId}/submissions`),
    enabled: assessmentId.length > 0,
  });
};

export const useGradeSubmission = (assessmentId: string) => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['submissions', assessmentId] });
  return {
    auto: useMutation({
      mutationFn: (submissionId: string) =>
        json<SubmissionView>(apiFetch, `/v1/grading/submissions/${submissionId}/auto`, post()),
      onSuccess: invalidate,
    }),
    manual: useMutation({
      mutationFn: (vars: { submissionId: string; score: number; feedback?: string }) =>
        json<SubmissionView>(
          apiFetch,
          `/v1/grading/submissions/${vars.submissionId}/grade`,
          post({ score: vars.score, feedback: vars.feedback }),
        ),
      onSuccess: invalidate,
    }),
  };
};

export interface LearnerLesson {
  id: string;
  position: number;
  title: string;
  durationMinutes: number | null;
  available: boolean;
  reason: 'available' | 'not_released' | 'locked';
}
export interface LearnerCurriculum {
  courseId: string;
  sections: { sectionId: string; title: string; position: number; lessons: LearnerLesson[] }[];
}

export const useCourseCurriculum = (courseId: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['curriculum', courseId],
    queryFn: () => json<LearnerCurriculum>(apiFetch, `/v1/courses/${courseId}/learn`),
    enabled: courseId.length > 0,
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

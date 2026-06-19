import { useQuery } from '@tanstack/react-query';

import { type ApiFetch } from './api';
import { useAuth } from './auth';

const json = async <T>(apiFetch: ApiFetch, path: string): Promise<T> => {
  const res = await apiFetch(path);
  const body = (await res.json()) as { data: T };
  return body.data;
};

export interface AuditEntry {
  id: string;
  action: string;
  actorId: string | null;
  resource: string | null;
  resourceId: string | null;
  createdAt: string;
}
export interface CourseCompletion {
  courseId: string;
  title: string;
  enrolled: number;
  completed: number;
  completionRate: number;
}
export interface WebhookEndpoint {
  id: string;
  url: string;
  eventTypes: string[];
  active: boolean;
}
export interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  revokedAt: string | null;
}
export interface RetentionPolicy {
  purgeable: Array<{ table: string; dataClass: string; windowDays: number }>;
  neverPurged: string[];
}

export interface EnrollmentTrendPoint {
  date: string;
  enrollments: number;
}

export const useEnrollmentTrends = () => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['enrollment-trends'],
    queryFn: () => json<EnrollmentTrendPoint[]>(apiFetch, '/v1/analytics/enrollment-trends'),
  });
};

export const usePlatformHealth = () => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['platform-health'],
    queryFn: () => json<Record<string, number>>(apiFetch, '/v1/analytics/platform-health'),
  });
};

export const useRoleDistribution = () => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['role-distribution'],
    queryFn: () => json<Record<string, number>>(apiFetch, '/v1/analytics/role-distribution'),
  });
};

export const useCompletionReport = () => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['completion-report'],
    queryFn: () => json<CourseCompletion[]>(apiFetch, '/v1/analytics/completion'),
  });
};

export const useAuditLog = () => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['audit-log'],
    queryFn: () => json<AuditEntry[]>(apiFetch, '/v1/audit'),
  });
};

export const useAuditVerify = () => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['audit-verify'],
    queryFn: () => json<{ valid: boolean; count: number }>(apiFetch, '/v1/audit/verify'),
  });
};

export const useWebhookEndpoints = () => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['webhook-endpoints'],
    queryFn: () => json<WebhookEndpoint[]>(apiFetch, '/v1/integrations/webhooks/endpoints'),
  });
};

export const useApiKeys = () => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['api-keys'],
    queryFn: () => json<ApiKeyRow[]>(apiFetch, '/v1/integrations/api-keys'),
  });
};

export const useRetentionPolicy = () => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['retention-policy'],
    queryFn: () => json<RetentionPolicy>(apiFetch, '/v1/retention/policy'),
  });
};

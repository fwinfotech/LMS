import type { Branding, TenantStatus } from '../domain/tenant';

export interface OrgView {
  id: string;
  handle: string;
  name: string;
  status: TenantStatus;
  contactEmail: string | null;
  defaultLocale: string;
  defaultTimezone: string;
  branding: Branding;
}

export interface DepartmentView {
  id: string;
  name: string;
  parentId: string | null;
}

export interface CreateOrgInput {
  handle: string;
  name: string;
  contactEmail?: string;
}

export interface UpdateProfileInput {
  name?: string;
  contactEmail?: string;
  defaultLocale?: string;
  defaultTimezone?: string;
}

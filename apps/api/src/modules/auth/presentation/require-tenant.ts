import { ValidationFailedError } from '@repo/shared-kernel';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The acting organization for an unauthenticated auth route: present, and shaped like an org id. */
export const requireTenant = (tenantId: string | undefined): string => {
  if (tenantId === undefined) {
    throw new ValidationFailedError('Organization context required', [
      { field: 'X-Org-Id', message: 'header is required' },
    ]);
  }
  // A malformed id would otherwise reach Postgres as an invalid uuid and surface as a 500.
  if (!UUID.test(tenantId)) {
    throw new ValidationFailedError('Unknown organization', [
      { field: 'X-Org-Id', message: 'must be an organization id' },
    ]);
  }
  return tenantId;
};

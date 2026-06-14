import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

import { getRequestContext } from '../correlation/correlation';

export const TENANT_HEADER = 'x-org-id';

/**
 * Resolves the acting organization explicitly from the `X-Org-Id` header (Art. IV — never inferred
 * from the DB alone). Tenant-scoped features read it via `@CurrentTenantId()`. Authorization that the
 * actor may act within that org is layered on by feature 008.
 */
export const tenantContextMiddleware = (req: Request, _res: Response, next: NextFunction): void => {
  const header = req.headers[TENANT_HEADER];
  const tenantId = Array.isArray(header) ? header[0] : header;
  if (tenantId !== undefined && tenantId.length > 0) {
    getRequestContext(req).tenantId = tenantId;
  }
  next();
};

/** Controller param: the resolved acting organization id, or undefined if none was provided. */
export const CurrentTenantId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined =>
    getRequestContext(ctx.switchToHttp().getRequest<Request>()).tenantId,
);

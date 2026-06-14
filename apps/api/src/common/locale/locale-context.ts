import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { resolveLocale } from '@repo/i18n';
import type { NextFunction, Request, Response } from 'express';

import { getRequestContext } from '../correlation/correlation';

const first = (h: string | string[] | undefined): string | null =>
  (Array.isArray(h) ? h[0] : h) ?? null;

/** Resolves the effective language at the boundary (Art. XV) — explicit X-Locale, else Accept-Language,
 * else English. Profile/org defaults plug in via 010/006 later. */
export const localeContextMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const locale = resolveLocale({
    explicit: first(req.headers['x-locale']),
    acceptLanguage: first(req.headers['accept-language']),
  });
  getRequestContext(req).locale = locale;
  res.setHeader('Content-Language', locale);
  next();
};

/** Controller param: the effective request locale (defaults to "en"). */
export const CurrentLocale = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string =>
    getRequestContext(ctx.switchToHttp().getRequest<Request>()).locale ?? 'en',
);

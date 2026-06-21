import type { ActorRequest } from '../common/request-actor.js';

/** Resolve the authenticated account id from a guarded request (or throw). */
export function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('billing write reached without an authenticated account');
  }
  return accountId;
}

import type { ErasedSubjectReferencePort } from '../domain/erased-subject-reference';

export interface AuditRowProjection {
  readonly id: string;
  readonly action: string;
  readonly actorId: string | null;
  readonly resource: string | null;
  readonly resourceId: string | null;
  readonly createdAt: string;
}

/**
 * `resource` strings whose `resourceId` is a PERSON's account id (the audit TARGET, not the actor) —
 * e.g. `auth.role_changed`, `member.activated`/`member.deactivated` write `resource: 'account'` with
 * `resourceId: targetAccountId`. For these the `resourceId` must also be pseudonymized once the target is
 * erased; otherwise the erased subject's raw id leaks on the read path where they were the resource, not
 * the actor (037, FR-009). Non-person resources (course, invoice, certificate, …) keep their real ids.
 */
const PERSON_RESOURCES: ReadonlySet<string> = new Set([
  'account',
  'user',
  'user_profile',
  'subject',
  'member',
  'learner',
]);

/** A `resourceId` identifies a person only when its `resource` is one of the person-resource strings. */
const resourceIdIsPerson = (resource: string | null): boolean =>
  resource !== null && PERSON_RESOURCES.has(resource);

/**
 * Resolve-on-read pseudonymization (037, FR-009). Substitutes the stable pseudonym for any erased-subject
 * id a row carries — both the `actorId` (who acted) AND a person `resourceId` (the target a person-scoped
 * action was taken against). Substitution is at projection time only — the stored append-only `audit_log`
 * row and its hash are NEVER mutated (Art. II/IX; the chain still verifies). A non-erased id, and a
 * non-person `resourceId` (e.g. a course id), are left unchanged. Pure over the resolution map; the
 * caller fetches the map from `ErasedSubjectReferencePort.resolve`.
 */
export const resolveAuditReferences = <T extends AuditRowProjection>(
  rows: ReadonlyArray<T>,
  resolution: ReadonlyMap<string, string>,
): T[] =>
  rows.map((r) => {
    let next = r;
    if (r.actorId !== null && resolution.has(r.actorId)) {
      next = { ...next, actorId: resolution.get(r.actorId)! };
    }
    if (resourceIdIsPerson(r.resource) && r.resourceId !== null && resolution.has(r.resourceId)) {
      next = { ...next, resourceId: resolution.get(r.resourceId)! };
    }
    return next;
  });

/**
 * Fetch the resolution map for every erased-subject id a page of audit rows can expose — both `actorId`s
 * and the `resourceId`s of person-scoped rows — then resolve them.
 */
export const resolveAuditPage = async <T extends AuditRowProjection>(
  tenantId: string,
  rows: ReadonlyArray<T>,
  references: ErasedSubjectReferencePort,
): Promise<T[]> => {
  const ids = new Set<string>();
  for (const r of rows) {
    if (r.actorId !== null) ids.add(r.actorId);
    if (resourceIdIsPerson(r.resource) && r.resourceId !== null) ids.add(r.resourceId);
  }
  if (ids.size === 0) return [...rows];
  const resolution = await references.resolve(tenantId, [...ids]);
  return resolveAuditReferences(rows, resolution);
};

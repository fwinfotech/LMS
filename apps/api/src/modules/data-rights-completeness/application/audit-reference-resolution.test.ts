import { describe, expect, it } from 'vitest';

import { subjectPseudonym } from '../domain/erased-subject-reference';
import {
  type AuditRowProjection,
  resolveAuditPage,
  resolveAuditReferences,
} from './audit-reference-resolution';

const row = (over: Partial<AuditRowProjection>): AuditRowProjection => ({
  id: 'audit-1',
  action: 'x',
  actorId: null,
  resource: null,
  resourceId: null,
  createdAt: '2026-06-20T00:00:00.000Z',
  ...over,
});

describe('resolveAuditReferences — resourceId pseudonymization (037, FR-009)', () => {
  const erased = 'erased-account-id';
  const pseudo = 'erased-subject-abc123';
  const resolution = new Map<string, string>([[erased, pseudo]]);

  it('pseudonymizes the actorId of an erased actor', () => {
    const [r] = resolveAuditReferences([row({ actorId: erased })], resolution);
    expect(r!.actorId).toBe(pseudo);
  });

  it('pseudonymizes a PERSON resourceId — the erased TARGET of role_changed / member.deactivated', () => {
    // auth writes resource:'account' + resourceId: targetAccountId; the target is the erased subject.
    const [r] = resolveAuditReferences(
      [row({ action: 'auth.role_changed', resource: 'account', resourceId: erased })],
      resolution,
    );
    // The raw erased account id must NOT survive on the read path where the subject was the resource.
    expect(r!.resourceId).toBe(pseudo);
    expect(r!.resourceId).not.toBe(erased);
  });

  it('rewrites BOTH actorId and resourceId when both are the erased subject', () => {
    const [r] = resolveAuditReferences(
      [row({ actorId: erased, resource: 'member', resourceId: erased })],
      resolution,
    );
    expect(r!.actorId).toBe(pseudo);
    expect(r!.resourceId).toBe(pseudo);
  });

  it('does NOT pseudonymize a non-person resourceId (e.g. a course id) even if it happens to be erased', () => {
    const [r] = resolveAuditReferences(
      [row({ action: 'course.published', resource: 'course', resourceId: erased })],
      resolution,
    );
    // A course id is not a person; it is left untouched (only person-scoped resources are resolved).
    expect(r!.resourceId).toBe(erased);
  });

  it('leaves a non-erased person resourceId unchanged', () => {
    const [r] = resolveAuditReferences(
      [row({ resource: 'account', resourceId: 'still-active-id' })],
      resolution,
    );
    expect(r!.resourceId).toBe('still-active-id');
  });
});

describe('resolveAuditPage — collects actorId AND person resourceId for resolution (037, FR-009)', () => {
  const tenantId = 'tenant-1';
  const subjectId = 'subject-to-erase';
  const pseudo = subjectPseudonym(tenantId, subjectId);

  // A stub port that pseudonymizes exactly the ids it is asked about, mirroring the real resolve().
  const references = {
    mint: async () => {},
    resolve: async (_t: string, ids: ReadonlyArray<string>) => {
      const m = new Map<string, string>();
      for (const id of ids) if (id === subjectId) m.set(id, pseudo);
      return m;
    },
  };

  it('resolves an erased subject that appears only as a person resourceId (the audit TARGET)', async () => {
    const rows = [
      row({
        action: 'member.deactivated',
        resource: 'account',
        actorId: 'admin',
        resourceId: subjectId,
      }),
    ];
    const [out] = await resolveAuditPage(tenantId, rows, references);
    expect(out!.resourceId).toBe(pseudo); // the erased subject's raw id no longer leaks
    expect(out!.actorId).toBe('admin'); // the (non-erased) admin actor is untouched
  });
});

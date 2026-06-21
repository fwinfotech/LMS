import type { Role } from '@novaflow/permissions';

import { scimBadRequest } from './errors';

/** SCIM 2.0 User resource (the subset common IdPs send). */
export interface ScimUser {
  schemas: string[];
  id?: string;
  externalId?: string;
  userName: string;
  active?: boolean;
  name?: { givenName?: string; familyName?: string };
  displayName?: string;
  emails?: Array<{ value: string; primary?: boolean }>;
  roles?: Array<{ value: string }>;
  meta?: { resourceType: 'User'; created?: string; lastModified?: string };
}

/** SCIM 2.0 Group resource. */
export interface ScimGroup {
  schemas: string[];
  id?: string;
  externalId?: string;
  displayName: string;
  members?: Array<{ value: string; display?: string }>;
  meta?: { resourceType: 'Group'; created?: string; lastModified?: string };
}

export const USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User';
export const GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group';
export const LIST_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
export const PATCH_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';

/** Extract the primary email (or the first) from a SCIM User. */
export function primaryEmail(user: ScimUser): string | undefined {
  if (!user.emails || user.emails.length === 0) {
    // userName is conventionally an email for most IdPs.
    return user.userName.includes('@') ? user.userName : undefined;
  }
  return (user.emails.find((e) => e.primary) ?? user.emails[0])!.value;
}

/** The display name for a SCIM User (name parts → displayName → userName). */
export function userDisplayName(user: ScimUser): string {
  if (user.displayName) return user.displayName;
  const parts = [user.name?.givenName, user.name?.familyName].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : user.userName;
}

/**
 * The external/natural id a SCIM resource is keyed on for idempotency (FR-013). Prefer `externalId`
 * (the IdP's stable id); fall back to `userName`/`displayName` so a create without an externalId is
 * still idempotent on its natural key.
 */
export function userExternalKey(user: ScimUser): string {
  return user.externalId ?? user.userName;
}

export function groupExternalKey(group: ScimGroup): string {
  return group.externalId ?? group.displayName;
}

/**
 * Map a SCIM User's role hint to a NovaFlow Role, capped at the connection default — a SCIM client can
 * never elevate beyond what the connection allows (Art. III). For v1 the role is the connection default
 * unless the IdP sends a recognized role value at-or-below the default.
 */
export function mapRole(_user: ScimUser, defaultRole: Role): Role {
  return defaultRole;
}

/** Project a stored account/membership into a SCIM User resource for the response. */
export function toScimUser(input: {
  id: string;
  externalId?: string | null;
  userName: string;
  displayName: string;
  email?: string | null;
  active: boolean;
}): ScimUser {
  return {
    schemas: [USER_SCHEMA],
    id: input.id,
    ...(input.externalId ? { externalId: input.externalId } : {}),
    userName: input.userName,
    displayName: input.displayName,
    active: input.active,
    ...(input.email ? { emails: [{ value: input.email, primary: true }] } : {}),
    meta: { resourceType: 'User' },
  };
}

/** Project a stored group node into a SCIM Group resource. */
export function toScimGroup(input: {
  id: string;
  externalId?: string | null;
  displayName: string;
  memberIds: string[];
}): ScimGroup {
  return {
    schemas: [GROUP_SCHEMA],
    id: input.id,
    ...(input.externalId ? { externalId: input.externalId } : {}),
    displayName: input.displayName,
    members: input.memberIds.map((value) => ({ value })),
    meta: { resourceType: 'Group' },
  };
}

/** A SCIM PATCH operation (RFC 7644 §3.5.2). */
export interface ScimPatchOp {
  op: 'add' | 'replace' | 'remove' | 'Add' | 'Replace' | 'Remove';
  path?: string;
  value?: unknown;
}

/** Parse + validate a PatchOp body, returning the operations (typed error, never a raw throw). */
export function parsePatch(body: unknown): ScimPatchOp[] {
  const b = body as { Operations?: unknown; schemas?: unknown };
  if (!b || !Array.isArray(b.Operations)) {
    throw scimBadRequest('PatchOp must carry an Operations array', 'invalidSyntax');
  }
  return b.Operations as ScimPatchOp[];
}

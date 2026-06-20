import { z } from 'zod';

/**
 * T015 (feature 032) — Zod schemas for the EXTERNAL SCIM 2.0 + SSO-assertion payloads
 * (the inbound-calendar Zod-at-the-boundary precedent). The @Public SCIM/callback
 * controllers parse with these BEFORE any business logic; a malformed payload is a
 * default-deny rejection (no side effect). class-validator DTOs guard the admin surface;
 * Zod guards these untrusted external bodies.
 */

// --- SCIM 2.0 User (RFC 7643 §4.1, the subset we provision on) ----------------

const scimNameSchema = z
  .object({
    formatted: z.string().optional(),
    givenName: z.string().optional(),
    familyName: z.string().optional(),
  })
  .partial()
  .optional();

const scimEmailSchema = z.object({
  value: z.string().email(),
  primary: z.boolean().optional(),
  type: z.string().optional(),
});

/**
 * A SCIM User on POST/PUT. `externalId` is the IdP's stable provisioning key (the
 * idempotency natural key). `userName` is typically the email; we resolve the address
 * from `emails[primary]` ?? userName. `active` defaults true (a create provisions active).
 */
export const scimUserSchema = z.object({
  schemas: z.array(z.string()).optional(),
  externalId: z.string().min(1).optional(),
  userName: z.string().min(1),
  name: scimNameSchema,
  displayName: z.string().optional(),
  emails: z.array(scimEmailSchema).optional(),
  active: z.boolean().optional(),
});

export type ScimUserPayload = z.infer<typeof scimUserSchema>;

/**
 * A SCIM PATCH (RFC 7644 §3.5.2). We support exactly the offboarding-relevant operation:
 * replacing `active`. An op that sets active=false (HR offboarding) deprovisions. Other
 * paths are accepted and applied to active when present, ignored otherwise (idempotent).
 */
const scimPatchOpSchema = z.object({
  op: z
    .string()
    .transform((s) => s.toLowerCase())
    .pipe(z.enum(['add', 'replace', 'remove'])),
  path: z.string().optional(),
  value: z.unknown().optional(),
});

export const scimPatchSchema = z.object({
  schemas: z.array(z.string()).optional(),
  Operations: z.array(scimPatchOpSchema).min(1),
});

export type ScimPatchPayload = z.infer<typeof scimPatchSchema>;

/**
 * Extract the desired `active` flag from a PATCH body, if any op targets it. Handles both
 * `{op:'replace', path:'active', value:false}` and `{op:'replace', value:{active:false}}`.
 * Returns undefined when no op addresses `active` (the request leaves it unchanged).
 */
export function activeFromPatch(patch: ScimPatchPayload): boolean | undefined {
  let result: boolean | undefined;
  for (const op of patch.Operations) {
    if (op.op === 'remove') continue;
    if (op.path !== undefined && op.path.toLowerCase() === 'active') {
      if (typeof op.value === 'boolean') result = op.value;
      else if (typeof op.value === 'string') result = op.value.toLowerCase() === 'true';
    } else if (op.path === undefined && op.value !== null && typeof op.value === 'object') {
      const v = op.value as Record<string, unknown>;
      if (typeof v['active'] === 'boolean') result = v['active'];
    }
  }
  return result;
}

/** Resolve the subject email from a SCIM User payload (primary email ?? userName). */
export function emailFromScimUser(payload: ScimUserPayload): string | null {
  const primary = payload.emails?.find((e) => e.primary === true) ?? payload.emails?.[0];
  const candidate = primary?.value ?? payload.userName;
  const email = candidate.toLowerCase();
  return email.includes('@') ? email : null;
}

// --- SSO assertion callback ---------------------------------------------------

/**
 * The @Public /auth/sso/callback body. `assertion` is the OPAQUE provider blob handed to
 * the IdentityProviderPort (the mock verifies an HMAC over it; a live adapter verifies
 * xml-dsig/JWKS). We do not interpret its shape here — the port owns verification — but we
 * require it be present and an object.
 */
export const ssoCallbackSchema = z.object({
  assertion: z.record(z.string(), z.unknown()),
  /**
   * Optional explicit connection id (for an IdP-initiated flow that knows its connection).
   * When absent, the connection is resolved by the verified assertion's email domain.
   */
  connectionId: z.string().uuid().optional(),
});

export type SsoCallbackPayload = z.infer<typeof ssoCallbackSchema>;

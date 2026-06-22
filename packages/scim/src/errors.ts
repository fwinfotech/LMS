/**
 * The SCIM 2.0 error response schema (RFC 7644 §3.12), DISTINCT from NovaFlow's `{ data, meta }` /
 * `DomainError` envelope (057, FR-043). SCIM clients (Okta, Entra, Google) expect this exact shape, so
 * the SCIM routes serialize errors with it instead of the standard error envelope.
 */
export interface ScimErrorBody {
  schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'];
  status: string;
  scimType?: string;
  detail: string;
}

/** SCIM `scimType` detail codes used by this implementation (RFC 7644 §3.12). */
export type ScimType =
  | 'invalidValue'
  | 'invalidSyntax'
  | 'invalidFilter'
  | 'mutability'
  | 'uniqueness'
  | 'noTarget';

/**
 * A typed SCIM error carrying the HTTP status the route must emit. Thrown by the SCIM service/mappers;
 * the route catches it and serializes {@link ScimErrorBody}. Never a 500 for a well-formed-but-rejected
 * request (Art. IX).
 */
export class ScimError extends Error {
  constructor(
    readonly httpStatus: number,
    message: string,
    readonly scimType?: ScimType,
  ) {
    super(message);
    this.name = 'ScimError';
  }

  toBody(): ScimErrorBody {
    return {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'],
      status: String(this.httpStatus),
      ...(this.scimType ? { scimType: this.scimType } : {}),
      detail: this.message,
    };
  }
}

export const scimNotFound = (detail = 'Resource not found'): ScimError => new ScimError(404, detail);
export const scimBadRequest = (detail: string, scimType?: ScimType): ScimError =>
  new ScimError(400, detail, scimType);
export const scimConflict = (detail: string): ScimError => new ScimError(409, detail, 'uniqueness');
export const scimUnauthorized = (detail = 'Invalid or missing bearer token'): ScimError =>
  new ScimError(401, detail);

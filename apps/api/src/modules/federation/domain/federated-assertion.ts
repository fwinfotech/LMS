import { FederationFailedError } from './errors';

/**
 * The validated result of an OIDC/SAML return (040 FR-004). Construction is FAIL-CLOSED: any missing or
 * malformed field — the signature/issuer/audience/expiry/state/nonce checks having been done by the
 * adapter, the structural shape is enforced here — produces a generic {@link FederationFailedError} that
 * reveals nothing. The value object carries ONLY the resolved subject/email/name; the raw assertion never
 * travels downstream (no secret/PII leakage, FR-017).
 */
export interface AssertionInput {
  readonly externalSubject?: string | null;
  readonly email?: string | null;
  readonly displayName?: string | null;
  readonly emailVerified?: boolean | null;
}

export class FederatedAssertion {
  private constructor(
    readonly externalSubject: string,
    readonly email: string,
    readonly displayName: string,
    readonly emailVerified: boolean,
  ) {}

  /** Build from already-signature-verified claims. Throws the generic failure on any structural defect. */
  static fromClaims(input: AssertionInput): FederatedAssertion {
    const subject = normalize(input.externalSubject);
    const email = normalizeEmail(input.email);
    if (subject === null || email === null) {
      // A provider that asserts no stable subject or no usable email cannot be matched to a member.
      throw new FederationFailedError();
    }
    const displayName = normalize(input.displayName) ?? email;
    return new FederatedAssertion(subject, email, displayName, input.emailVerified === true);
  }

  /** The email's domain (lower-cased, no `@`) used for the JIT verified-domain allow-list (FR-015). */
  emailDomain(): string {
    return this.email.slice(this.email.indexOf('@') + 1);
  }
}

const normalize = (v: string | null | undefined): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
};

const normalizeEmail = (v: string | null | undefined): string | null => {
  const t = normalize(v);
  if (t === null) return null;
  const lower = t.toLowerCase();
  // A minimal structural check — the adapter already validated authenticity; we only need a usable local
  // identifier with a single `@` and a non-empty domain to match/JIT against.
  const at = lower.indexOf('@');
  if (at <= 0 || at !== lower.lastIndexOf('@') || at === lower.length - 1) return null;
  return lower;
};

/**
 * The validated LTI 1.3 launch claim set asserted to a tool (052, FR-011). Constructed ONLY from the
 * authenticated principal + the persisted placement — NEVER from client-supplied identity, so a learner
 * cannot impersonate another or launch a resource they were not placed into (Art. V, D7/D12).
 */
export interface LaunchClaimsInput {
  /** the learner's stable account id (from the authenticated principal) */
  readonly sub: string;
  /** LTI roles, derived from the principal's platform role — not from the client */
  readonly roles: readonly string[];
  /** the org/course context (from the placement) */
  readonly contextId: string;
  /** the stable per-placement resource_link.id (from the placement) */
  readonly resourceLinkId: string;
  /** one-time launch nonce (server-issued) */
  readonly nonce: string;
  /** the registered tool's clientId (audience) */
  readonly clientId: string;
  /** the platform issuer */
  readonly issuer: string;
  /** the target link the tool launches to */
  readonly targetLinkUri: string;
  /** optional deep-link-selected custom claims */
  readonly custom?: Readonly<Record<string, unknown>> | null;
}

const INSTRUCTOR_IRI = 'http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor';
const LEARNER_IRI = 'http://purl.imsglobal.org/vocab/lis/v2/membership#Learner';

export class LaunchClaims {
  private constructor(private readonly input: LaunchClaimsInput) {}

  /** Build from principal + placement; the only constructor — no path accepts client identity. */
  static forPrincipal(input: LaunchClaimsInput): LaunchClaims {
    return new LaunchClaims(input);
  }

  /** Map a platform role to its LTI membership role IRI(s). */
  static rolesFor(platformRole: string): readonly string[] {
    return [platformRole === 'learner' ? LEARNER_IRI : INSTRUCTOR_IRI];
  }

  /** The id_token claim body (LTI 1.3 resource-link launch message). */
  toIdTokenClaims(): Record<string, unknown> {
    return {
      iss: this.input.issuer,
      aud: this.input.clientId,
      sub: this.input.sub,
      nonce: this.input.nonce,
      'https://purl.imsglobal.org/spec/lti/claim/message_type': 'LtiResourceLinkRequest',
      'https://purl.imsglobal.org/spec/lti/claim/version': '1.3.0',
      'https://purl.imsglobal.org/spec/lti/claim/deployment_id': this.input.contextId,
      'https://purl.imsglobal.org/spec/lti/claim/target_link_uri': this.input.targetLinkUri,
      'https://purl.imsglobal.org/spec/lti/claim/roles': this.input.roles,
      'https://purl.imsglobal.org/spec/lti/claim/context': { id: this.input.contextId },
      'https://purl.imsglobal.org/spec/lti/claim/resource_link': {
        id: this.input.resourceLinkId,
      },
      ...(this.input.custom != null
        ? { 'https://purl.imsglobal.org/spec/lti/claim/custom': this.input.custom }
        : {}),
    };
  }

  get sub(): string {
    return this.input.sub;
  }
  get resourceLinkId(): string {
    return this.input.resourceLinkId;
  }
}

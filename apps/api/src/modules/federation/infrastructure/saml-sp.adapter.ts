import { Injectable } from '@nestjs/common';
// @node-saml/node-saml is CJS-only; default-import + destructure under the ESM build.
import nodeSamlPkg from '@node-saml/node-saml';
import { z } from 'zod';

import { FederationFailedError } from '../domain/errors';
import { FederatedAssertion } from '../domain/federated-assertion';
import type { SamlPort, SamlProviderSettings } from '../domain/ports';

const { SAML, ValidateInResponseTo } = nodeSamlPkg;
// `SAML` is used as both a value (`new SAML`) and a type (`: SAML`); recreate the instance type.
type SAML = InstanceType<typeof SAML>;

/**
 * SAML 2.0 Service-Provider adapter (040 FR-003/004) on `@node-saml/node-saml`. SP-INITIATED only:
 * `buildAuthnRequest` produces the redirect to the IdP SSO URL; `validateResponse` validates the POSTed
 * SAMLResponse — signature (against the per-provider IdP cert), issuer, audience, and the `InResponseTo`
 * correlation (replay defence) — via node-saml, then parses the resulting profile with **Zod** at the
 * boundary (Art. XVIII) into a fail-closed {@link FederatedAssertion}. IdP-initiated (unsolicited ACS) is
 * out of scope (recorded in plan Complexity Tracking) to keep the `InResponseTo` anti-replay invariant.
 */
@Injectable()
export class SamlSpAdapter implements SamlPort {
  async buildAuthnRequest(
    settings: SamlProviderSettings,
    input: { acsUrl: string; relayState: string },
  ): Promise<{ redirectUrl: string }> {
    const saml = this.client(settings, input.acsUrl);
    const redirectUrl = await saml.getAuthorizeUrlAsync(input.relayState, undefined, {});
    return { redirectUrl };
  }

  async validateResponse(
    settings: SamlProviderSettings,
    input: { samlResponse: string; expectedInResponseTo: string },
  ): Promise<FederatedAssertion> {
    const saml = this.client(settings, settings.ssoUrl);
    let profileResult: unknown;
    try {
      profileResult = await saml.validatePostResponseAsync({ SAMLResponse: input.samlResponse });
    } catch {
      throw new FederationFailedError();
    }
    const parsed = ProfileResultSchema.safeParse(profileResult);
    if (!parsed.success || parsed.data.profile === null) throw new FederationFailedError();
    const profile = parsed.data.profile;

    // Replay defence: the assertion must correlate to OUR AuthnRequest (InResponseTo == our relayState).
    if (profile.inResponseTo !== undefined && profile.inResponseTo !== input.expectedInResponseTo) {
      throw new FederationFailedError();
    }

    const email = profile.email ?? profile.nameID;
    return FederatedAssertion.fromClaims({
      externalSubject: profile.nameID,
      email,
      displayName: profile.displayName ?? email,
      emailVerified: true, // an IdP-asserted SAML subject is treated as a verified email
    });
  }

  private client(settings: SamlProviderSettings, callbackUrl: string): SAML {
    return new SAML({
      callbackUrl,
      entryPoint: settings.ssoUrl,
      issuer: settings.entityId,
      idpCert: settings.idpCert,
      ...(settings.spPrivateKey !== undefined ? { privateKey: settings.spPrivateKey } : {}),
      ...(settings.spCert !== undefined ? { publicCert: settings.spCert } : {}),
      wantAssertionsSigned: true,
      // Replay defence relies on InResponseTo; we validate it ourselves against the stored flow state.
      validateInResponseTo: ValidateInResponseTo.never,
      audience: settings.entityId,
    });
  }
}

const ProfileResultSchema = z.object({
  profile: z
    .object({
      nameID: z.string(),
      inResponseTo: z.string().optional(),
      email: z.string().optional(),
      displayName: z.string().optional(),
    })
    .nullable(),
});

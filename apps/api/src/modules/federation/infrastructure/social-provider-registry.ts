import { Injectable } from '@nestjs/common';

import { AppConfigService } from '../../../config/app-config.service';
import type { OidcProviderSettings, SocialProviderRegistryPort } from '../domain/ports';

/**
 * Launch social-provider presets (040 FR-013): Google (Workspace/Gmail) and Microsoft (Entra ID/Outlook),
 * both modelled as OIDC providers. The endpoints are baked in; the client credentials come from env (a
 * provider with no configured credentials returns `null` — it is not offered). Whether each is offered to
 * a given org is the per-org `permittedSocial` policy, checked in the application layer, NOT here.
 */
@Injectable()
export class SocialProviderRegistry implements SocialProviderRegistryPort {
  constructor(private readonly config: AppConfigService) {}

  presetFor(provider: 'google' | 'microsoft'): OidcProviderSettings | null {
    if (provider === 'google') {
      const clientId = this.config.googleOidcClientId;
      const clientSecret = this.config.googleOidcClientSecret;
      if (clientId === undefined || clientSecret === undefined) return null;
      return {
        issuer: 'https://accounts.google.com',
        clientId,
        clientSecret,
        scopes: ['openid', 'email', 'profile'],
        authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenEndpoint: 'https://oauth2.googleapis.com/token',
        jwksUri: 'https://www.googleapis.com/oauth2/v3/certs',
      };
    }
    const clientId = this.config.microsoftOidcClientId;
    const clientSecret = this.config.microsoftOidcClientSecret;
    if (clientId === undefined || clientSecret === undefined) return null;
    return {
      issuer: 'https://login.microsoftonline.com/common/v2.0',
      clientId,
      clientSecret,
      scopes: ['openid', 'email', 'profile'],
      authorizationEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
      tokenEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
      jwksUri: 'https://login.microsoftonline.com/common/discovery/v2.0/keys',
    };
  }
}

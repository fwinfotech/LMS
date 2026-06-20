import {
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

/** Admin: register an identity provider. `config` is write-only and never reflected back (FR-017). */
export class CreateProviderDto {
  @IsIn(['oidc', 'saml'])
  kind!: 'oidc' | 'saml';

  @IsString()
  @MinLength(1)
  displayName!: string;

  /** Write-only secret config blob (sealed at rest; OIDC issuer/clientId/secret or SAML cert/key). */
  @IsObject()
  config!: Record<string, unknown>;

  @IsOptional()
  @IsIn(['email', 'subject'])
  matchClaim?: 'email' | 'subject';

  @IsOptional()
  @IsIn(['disabled', 'domain_allowlist', 'any'])
  jitMode?: 'disabled' | 'domain_allowlist' | 'any';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  jitEmailDomains?: string[];
}

/** Admin: partial update / enable-disable. */
export class UpdateProviderDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  displayName?: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsIn(['email', 'subject'])
  matchClaim?: 'email' | 'subject';

  @IsOptional()
  @IsIn(['disabled', 'domain_allowlist', 'any'])
  jitMode?: 'disabled' | 'domain_allowlist' | 'any';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  jitEmailDomains?: string[];
}

/** Public OIDC callback body (also Zod-validated at the boundary before the application layer). */
export class OidcCallbackDto {
  @IsString()
  @MinLength(1)
  code!: string;

  @IsString()
  @MinLength(1)
  state!: string;
}

/** Public SAML ACS body. */
export class SamlAcsDto {
  @IsString()
  @MinLength(1)
  SAMLResponse!: string;

  @IsString()
  @MinLength(1)
  RelayState!: string;
}

/** Proof-of-control link confirmation (FR-006). */
export class LinkConfirmDto {
  @IsString()
  @MinLength(1)
  flowId!: string;

  @IsString()
  email!: string;

  @IsString()
  @MinLength(1)
  password!: string;
}

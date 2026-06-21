import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ORG_ROLES, type OrgRole } from '@repo/shared';
import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';

const SSO_PROTOCOLS = ['SAML', 'OIDC'] as const;
const SSO_CONNECTION_STATUSES = ['ENABLED', 'DISABLED'] as const;
// The six roles EXCEPT OWNER — Owner is human-only, never a JIT/mapping target.
const JIT_MAPPABLE_ROLES = ORG_ROLES.filter((r) => r !== 'OWNER');

export type SsoProtocolValue = (typeof SSO_PROTOCOLS)[number];
export type SsoConnectionStatusValue = (typeof SSO_CONNECTION_STATUSES)[number];

/** A lowercase email domain (one or more dot-separated labels). */
const DOMAIN_PATTERN = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/u;

/** The non-secret IdP config carried on a connection (issuer + a verification-key REFERENCE). */
export class SsoIdpConfigDto {
  @ApiProperty({ type: 'string', description: 'IdP issuer (SAML entityId / OIDC issuer).' })
  @IsString()
  @Length(1, 512)
  issuer!: string;

  @ApiProperty({
    type: 'string',
    description:
      'A REFERENCE to the verifying material (cert fingerprint / JWKS key id) — NEVER a secret in clear.',
  })
  @IsString()
  @Length(1, 512)
  verificationKeyRef!: string;
}

/** POST — create a domain-bound SSO connection (Owner/Admin, MFA-gated). */
export class CreateSsoConnectionDto {
  @ApiProperty({ type: 'string', enum: SSO_PROTOCOLS })
  @IsIn(SSO_PROTOCOLS)
  protocol!: SsoProtocolValue;

  @ApiProperty({
    type: 'string',
    description: 'The email domain this connection authoritatively owns (lowercased).',
  })
  @IsString()
  @Length(3, 253)
  @Matches(DOMAIN_PATTERN, { message: 'boundDomain must be a valid lowercase email domain' })
  boundDomain!: string;

  @ApiProperty({
    type: 'string',
    enum: JIT_MAPPABLE_ROLES,
    description: 'The clamp FLOOR an unmapped group falls to (NEVER OWNER).',
  })
  @IsIn(JIT_MAPPABLE_ROLES)
  defaultRole!: OrgRole;

  @ApiProperty({ type: SsoIdpConfigDto })
  @IsObject()
  idpConfig!: SsoIdpConfigDto;
}

/** PATCH — update a connection's default role / IdP config. */
export class UpdateSsoConnectionDto {
  @ApiPropertyOptional({ type: 'string', enum: JIT_MAPPABLE_ROLES })
  @IsOptional()
  @IsIn(JIT_MAPPABLE_ROLES)
  defaultRole?: OrgRole;

  @ApiPropertyOptional({ type: SsoIdpConfigDto })
  @IsOptional()
  @IsObject()
  idpConfig?: SsoIdpConfigDto;
}

/** PUT — set (upsert) a group→role mapping. mappedRole is NEVER OWNER (rejected). */
export class SetGroupMappingDto {
  @ApiProperty({ type: 'string', description: 'The IdP group/role claim value.' })
  @IsString()
  @Length(1, 256)
  idpGroup!: string;

  @ApiProperty({
    type: 'string',
    enum: JIT_MAPPABLE_ROLES,
    description: 'The mapped org role (NEVER OWNER — rejected at mapping creation).',
  })
  @IsIn(JIT_MAPPABLE_ROLES)
  mappedRole!: OrgRole;
}

// --- response views ----------------------------------------------------------

/** A connection view — NEVER the SCIM secret/hash or IdP private material. */
export class SsoConnectionDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string', enum: SSO_PROTOCOLS })
  protocol!: SsoProtocolValue;

  @ApiProperty({ type: 'string', enum: SSO_CONNECTION_STATUSES })
  status!: SsoConnectionStatusValue;

  @ApiProperty({ type: 'string' })
  boundDomain!: string;

  @ApiProperty({ type: 'string', enum: ORG_ROLES })
  defaultRole!: OrgRole;

  @ApiProperty({ type: SsoIdpConfigDto })
  idpConfig!: SsoIdpConfigDto;

  @ApiProperty({ type: 'boolean', description: 'Whether a SCIM bearer has been issued.' })
  scimTokenIssued!: boolean;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

/** A group→role mapping view. */
export class SsoGroupMappingDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string' })
  idpGroup!: string;

  @ApiProperty({ type: 'string', enum: ORG_ROLES })
  mappedRole!: OrgRole;
}

/** The connection + its mappings (the admin GET view). */
export class SsoConnectionDetailDto extends SsoConnectionDto {
  @ApiProperty({ type: SsoGroupMappingDto, isArray: true })
  groupMappings!: SsoGroupMappingDto[];
}

/**
 * The SCIM-token issuance response — the bearer is shown EXACTLY ONCE at issue and
 * never again (the store holds only the argon2id hash).
 */
export class IssuedScimTokenDto {
  @ApiProperty({ type: 'string' })
  connectionId!: string;

  @ApiProperty({
    type: 'string',
    description: 'The SCIM bearer token — shown exactly once, never re-readable.',
  })
  token!: string;

  @ApiProperty({
    type: 'string',
    description: 'The SCIM 2.0 base URL the IdP/HR system posts Users to.',
  })
  scimBaseUrl!: string;
}

export { SSO_PROTOCOLS, SSO_CONNECTION_STATUSES, JIT_MAPPABLE_ROLES };

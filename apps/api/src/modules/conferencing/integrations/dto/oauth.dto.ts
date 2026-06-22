import { ApiProperty } from '@nestjs/swagger';
import { z } from '@repo/conferencing-domain';

/**
 * T025 — the OAuth client-credentials token request body (feature 019, US1).
 * `application/x-www-form-urlencoded`. Zod-validated BEFORE any logic (Article
 * XVII) — it is an external grant payload, not a class-validator DTO. `.strict()`
 * rejects extra fields; a bad grant_type / missing field → VALIDATION_FAILED.
 */
export const oauthTokenRequestSchema = z
  .object({
    grant_type: z.literal('client_credentials'),
    client_id: z.string().min(1),
    client_secret: z.string().min(1),
  })
  .strict();

export type OAuthTokenRequest = z.infer<typeof oauthTokenRequestSchema>;

/** The 200 token response. */
export class OAuthTokenDto {
  @ApiProperty({ type: 'string' })
  access_token!: string;

  @ApiProperty({ type: 'string', example: 'Bearer' })
  token_type!: 'Bearer';

  @ApiProperty({ type: 'number', description: 'Token lifetime in seconds.' })
  expires_in!: number;
}

/** The typed 429 body (feature 019, US6) — never an opaque 5xx. */
export class RateLimitErrorDto {
  @ApiProperty({ type: 'string', example: 'RATE_LIMIT_EXCEEDED' })
  code!: 'RATE_LIMIT_EXCEEDED';

  @ApiProperty({ type: 'string' })
  message!: string;

  @ApiProperty({ type: 'number' })
  retryAfterSeconds!: number;

  @ApiProperty({ type: 'number' })
  limit!: number;
}

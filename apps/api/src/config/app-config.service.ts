import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from './env.schema';

/** Typed, injectable accessor over validated env (Art. XII — no raw process.env in features). */
@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<Env, true>) {}

  private get<K extends keyof Env>(key: K): Env[K] {
    return this.config.get(key, { infer: true });
  }

  get nodeEnv(): Env['NODE_ENV'] {
    return this.get('NODE_ENV');
  }
  get isProduction(): boolean {
    return this.nodeEnv === 'production';
  }
  get port(): number {
    return this.get('PORT');
  }
  get logLevel(): Env['LOG_LEVEL'] {
    return this.get('LOG_LEVEL');
  }
  get logPretty(): boolean {
    return this.get('LOG_PRETTY');
  }
  get redisUrl(): string | undefined {
    return this.get('REDIS_URL');
  }
  get sentryDsn(): string | undefined {
    return this.get('SENTRY_DSN');
  }
  get minSupportedClientVersion(): string {
    return this.get('MIN_SUPPORTED_CLIENT_VERSION');
  }
  get jwtAccessSecret(): string {
    return this.get('JWT_ACCESS_SECRET');
  }
  get jwtRefreshSecret(): string {
    return this.get('JWT_REFRESH_SECRET');
  }
  /** 035: operator override for the entitlement fallback; `undefined` means env-driven (see guard). */
  get entitlementFallbackPolicy(): Env['ENTITLEMENT_FALLBACK_POLICY'] {
    return this.get('ENTITLEMENT_FALLBACK_POLICY');
  }
  /** 039: grace hours past a subscription period end before its entitlement is revoked (default 0). */
  get entitlementGraceWindowHours(): number {
    return this.get('ENTITLEMENT_GRACE_WINDOW_HOURS');
  }
  /** 037: days a held erasure may remain suspended before escalation to the compliance operator (30). */
  get heldErasureSlaDays(): number {
    return this.get('HELD_ERASURE_SLA_DAYS');
  }
  /** 046: inactivity window (days) before an active, not-yet-completed learner counts as "stalled". */
  get gradebookStalledDays(): number {
    return this.get('GRADEBOOK_STALLED_DAYS');
  }
  /** 033: selected email notifier adapter (`logging` default = NoOp/log until a vendor is provisioned). */
  get notificationsEmailProvider(): Env['NOTIFICATIONS_EMAIL_PROVIDER'] {
    return this.get('NOTIFICATIONS_EMAIL_PROVIDER');
  }
  /** 033: selected push notifier adapter (`logging` default). */
  get notificationsPushProvider(): Env['NOTIFICATIONS_PUSH_PROVIDER'] {
    return this.get('NOTIFICATIONS_PUSH_PROVIDER');
  }
  /** 033: bounded retry count for a transient contact-channel send before the attempt lands `failed`. */
  get notificationsMaxDeliveryAttempts(): number {
    return this.get('NOTIFICATIONS_MAX_DELIVERY_ATTEMPTS');
  }
  /** 033: HMAC secret for the public provider deliverability callback (signature + replay verified). */
  get notificationsCallbackSigningSecret(): string {
    return this.get('NOTIFICATIONS_CALLBACK_SIGNING_SECRET');
  }

  // --- 040 SSO/SAML/MFA ---
  /** Key sealing IdP client secrets + TOTP seeds at rest (AES-256-GCM). Override in production. */
  get federationSecretBoxKey(): string {
    return this.get('FEDERATION_SECRET_BOX_KEY');
  }
  /** Platform origin OIDC/SAML providers return to (callback / ACS base). */
  get federationCallbackBaseUrl(): string {
    return this.get('FEDERATION_CALLBACK_BASE_URL');
  }
  get federationFlowTtlSeconds(): number {
    return this.get('FEDERATION_FLOW_TTL_SECONDS');
  }
  get totpStepSeconds(): number {
    return this.get('TOTP_STEP_SECONDS');
  }
  get totpSkew(): number {
    return this.get('TOTP_SKEW');
  }
  get recoveryCodeSetSize(): number {
    return this.get('RECOVERY_CODE_SET_SIZE');
  }
  get googleOidcClientId(): string | undefined {
    return this.get('GOOGLE_OIDC_CLIENT_ID');
  }
  get googleOidcClientSecret(): string | undefined {
    return this.get('GOOGLE_OIDC_CLIENT_SECRET');
  }
  get microsoftOidcClientId(): string | undefined {
    return this.get('MICROSOFT_OIDC_CLIENT_ID');
  }
  get microsoftOidcClientSecret(): string | undefined {
    return this.get('MICROSOFT_OIDC_CLIENT_SECRET');
  }

  /** 041: the free-trial window length in days (default 14). */
  get trialDefaultDays(): number {
    return this.get('TRIAL_DEFAULT_DAYS');
  }

  // --- 052 content-standards (SCORM/xAPI/LTI) ---
  /** Platform issuer asserted in the LTI 1.3 launch id_token. */
  get ltiPlatformIssuer(): string {
    return this.get('LTI_PLATFORM_ISSUER');
  }
  /** RS256 PEM the platform signs launch id_tokens with (secrets manager in prod). Never log. */
  get ltiPlatformPrivateKeyPem(): string | undefined {
    return this.get('LTI_PLATFORM_PRIVATE_KEY_PEM');
  }
  /** The `kid` published in the platform JWKS for the launch-signing key. */
  get ltiPlatformKeyId(): string {
    return this.get('LTI_PLATFORM_KEY_ID');
  }
  /** Max accepted import package size in bytes (reuses 013 limits; default 200MB). */
  get contentPackageMaxBytes(): number {
    return this.get('CONTENT_PACKAGE_MAX_BYTES');
  }

  // --- 053 operator-recovery-console ---
  /** Safety ceiling on a single bulk replay/re-send action (default 100, FR-016). Never absent. */
  get recoveryBulkMax(): number {
    return this.get('RECOVERY_BULK_MAX');
  }
  /** Per-destination webhook re-send pacing rate in deliveries/second (default 5, FR-016). */
  get recoveryResendRate(): number {
    return this.get('RECOVERY_RESEND_RATE');
  }
}

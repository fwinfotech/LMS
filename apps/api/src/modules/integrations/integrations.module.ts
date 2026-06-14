import { randomBytes } from 'node:crypto';

import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Injectable,
  Module,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getClient, Prisma } from '@repo/database';
import { type Clock, ForbiddenError, UnauthorizedError } from '@repo/shared-kernel';
import {
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  MinLength,
} from 'class-validator';

import { CLOCK } from '../../common/tokens';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { apiKeyMatches, generateApiKey, parseApiKey } from './domain/api-key';
import {
  CREDENTIAL_VERIFIER,
  type CredentialVerifierPort,
  OUTBOUND_HTTP,
  type OutboundHttpPort,
} from './domain/ports';
import { backoffSeconds, signPayload, verifyInbound } from './domain/signature';

const db = () => getClient('primary');
const MAX_ATTEMPTS = 5;

export interface InboundResult {
  readonly accepted: boolean;
  readonly duplicate: boolean;
}

/**
 * Integrations & webhooks (028, Art. XVIII/VII/X). Inbound receipts are signature-verified,
 * replay-protected, and idempotent (unique source+externalId); outbound deliveries are a durable
 * retry/backoff/DLQ queue; API keys are stored only as hashes; credential verification (DigiLocker/CRS)
 * sits behind a port. Management is admin-only; the inbound endpoint authenticates by signature, not JWT.
 */
@Injectable()
export class IntegrationsService {
  constructor(
    private readonly policy: PolicyService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(OUTBOUND_HTTP) private readonly http: OutboundHttpPort,
    @Inject(CREDENTIAL_VERIFIER) private readonly verifier: CredentialVerifierPort,
  ) {}

  private nowSec(): number {
    return Math.floor(this.clock.now().getTime() / 1000);
  }

  // ── Inbound ────────────────────────────────────────────────────────────────────────────────────
  /** Verify (signature + replay window), then record once. A redelivery is a safe no-op (idempotent). */
  async receiveInbound(input: {
    source: string;
    externalId: string;
    eventType: string;
    timestamp: number;
    body: string;
    signature: string;
    tenantId?: string;
  }): Promise<InboundResult> {
    const verdict = verifyInbound({
      secret: this.inboundSecret(input.source),
      timestamp: input.timestamp,
      body: input.body,
      signature: input.signature,
      nowSec: this.nowSec(),
    });
    if (!verdict.ok) throw new UnauthorizedError(`Webhook rejected: ${verdict.reason}`);

    try {
      await db().inboundWebhookEvent.create({
        data: {
          tenantId: input.tenantId ?? null,
          source: input.source,
          externalId: input.externalId,
          eventType: input.eventType,
        },
      });
      return { accepted: true, duplicate: false };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return { accepted: true, duplicate: true }; // already handled — replay-safe
      }
      throw e;
    }
  }

  private inboundSecret(source: string): string {
    return process.env[`WEBHOOK_SECRET_${source.toUpperCase()}`] ?? 'dev-inbound-secret';
  }

  // ── Outbound ───────────────────────────────────────────────────────────────────────────────────
  async registerEndpoint(actor: Principal, input: { url: string; eventTypes: string[] }) {
    this.assertAdmin(actor);
    const secret = randomBytes(24).toString('hex');
    const ep = await db().webhookEndpoint.create({
      data: { tenantId: actor.tenantId, url: input.url, secret, eventTypes: input.eventTypes },
    });
    // secret returned exactly once so the subscriber can verify our signatures.
    return { id: ep.id, url: ep.url, eventTypes: ep.eventTypes, secret };
  }

  async listEndpoints(actor: Principal) {
    this.assertAdmin(actor);
    const rows = await db().webhookEndpoint.findMany({
      where: { tenantId: actor.tenantId, deletedAt: null },
      select: { id: true, url: true, eventTypes: true, active: true, createdAt: true },
    });
    return rows;
  }

  async deleteEndpoint(actor: Principal, id: string) {
    this.assertAdmin(actor);
    await db().webhookEndpoint.updateMany({
      where: { id, tenantId: actor.tenantId, deletedAt: null },
      data: { active: false, deletedAt: this.clock.now() },
    });
    return { id, deleted: true };
  }

  /** Fan an event out to every active subscriber, enqueuing a signed delivery per endpoint. */
  async publish(
    tenantId: string,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<number> {
    const endpoints = await db().webhookEndpoint.findMany({
      where: { tenantId, active: true, deletedAt: null, eventTypes: { has: eventType } },
    });
    if (endpoints.length === 0) return 0;
    const ts = this.nowSec();
    const body = JSON.stringify({ eventType, ts, data: payload });
    await db().webhookDelivery.createMany({
      data: endpoints.map((ep) => ({
        tenantId,
        endpointId: ep.id,
        eventType,
        payload: payload as Prisma.InputJsonValue,
        signature: signPayload(ep.secret, ts, body),
        nextAttemptAt: this.clock.now(), // due immediately, on the injected clock (deterministic)
      })),
    });
    return endpoints.length;
  }

  /** Worker step: claim due deliveries (SKIP LOCKED), POST them, advance the retry/DLQ lifecycle. */
  async deliverDue(max = 50): Promise<{ delivered: number; retried: number; dead: number }> {
    const now = this.clock.now();
    const claimed = await db().$queryRawUnsafe<
      Array<{
        id: string;
        endpoint_id: string;
        signature: string;
        payload: unknown;
        event_type: string;
        attempts: number;
      }>
    >(
      `UPDATE "webhook_delivery" SET status = 'processing'
         WHERE id IN (
           SELECT id FROM "webhook_delivery"
            WHERE status = 'pending' AND next_attempt_at <= $1
            ORDER BY next_attempt_at LIMIT ${Math.min(Math.max(max, 1), 500)}
            FOR UPDATE SKIP LOCKED
         )
       RETURNING id, endpoint_id, signature, payload, event_type, attempts`,
      now,
    );

    let delivered = 0;
    let retried = 0;
    let dead = 0;
    for (const row of claimed) {
      const ep = await db().webhookEndpoint.findUnique({ where: { id: row.endpoint_id } });
      const attempts = row.attempts + 1;
      try {
        if (!ep || !ep.active) throw new Error('endpoint inactive');
        const body = JSON.stringify({ eventType: row.event_type, data: row.payload });
        const res = await this.http.post(ep.url, body, {
          'content-type': 'application/json',
          'x-lumen-signature': row.signature,
        });
        if (res.status < 200 || res.status >= 300) throw new Error(`http ${res.status}`);
        await db().webhookDelivery.update({
          where: { id: row.id },
          data: { status: 'delivered', deliveredAt: now, attempts },
        });
        delivered++;
      } catch (err) {
        const isDead = attempts >= MAX_ATTEMPTS;
        await db().webhookDelivery.update({
          where: { id: row.id },
          data: {
            status: isDead ? 'dead' : 'pending',
            attempts,
            lastError: err instanceof Error ? err.message : String(err),
            nextAttemptAt: new Date(now.getTime() + backoffSeconds(attempts) * 1000),
          },
        });
        if (isDead) dead++;
        else retried++;
      }
    }
    return { delivered, retried, dead };
  }

  // ── API keys ─────────────────────────────────────────────────────────────────────────────────-─
  async createApiKey(actor: Principal, input: { name: string; scopes?: string[] }) {
    this.assertAdmin(actor);
    const key = generateApiKey();
    const row = await db().apiKey.create({
      data: {
        tenantId: actor.tenantId,
        name: input.name,
        prefix: key.prefix,
        keyHash: key.keyHash,
        scopes: input.scopes ?? [],
      },
    });
    return { id: row.id, name: row.name, prefix: row.prefix, plaintext: key.plaintext }; // plaintext shown once
  }

  async listApiKeys(actor: Principal) {
    this.assertAdmin(actor);
    return db().apiKey.findMany({
      where: { tenantId: actor.tenantId },
      select: {
        id: true,
        name: true,
        prefix: true,
        scopes: true,
        lastUsedAt: true,
        revokedAt: true,
        createdAt: true,
      },
    });
  }

  async revokeApiKey(actor: Principal, id: string) {
    this.assertAdmin(actor);
    await db().apiKey.updateMany({
      where: { id, tenantId: actor.tenantId, revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
    return { id, revoked: true };
  }

  /** Authenticate a presented API key: prefix lookup → constant-time hash compare → not revoked. */
  async verifyApiKey(
    plaintext: string,
  ): Promise<{ keyId: string; tenantId: string; scopes: string[] } | null> {
    const parsed = parseApiKey(plaintext);
    if (!parsed) return null;
    const row = await db().apiKey.findUnique({ where: { prefix: parsed.prefix } });
    if (!row || row.revokedAt !== null) return null;
    if (!apiKeyMatches(plaintext, row.keyHash)) return null;
    await db().apiKey.update({ where: { id: row.id }, data: { lastUsedAt: this.clock.now() } });
    return { keyId: row.id, tenantId: row.tenantId, scopes: row.scopes };
  }

  // ── Credential verification (DigiLocker / CRS) ───────────────────────────────────────────────────
  async verifyCredential(actor: Principal, input: { kind: string; reference: string }) {
    this.assertAdmin(actor);
    return this.verifier.verify({
      tenantId: actor.tenantId,
      kind: input.kind,
      reference: input.reference,
    });
  }

  private assertAdmin(actor: Principal): void {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new ForbiddenError('Integration management requires an administrator');
    }
  }
}

class RegisterEndpointDto {
  @IsUrl({ require_tld: false }) url!: string;
  @IsArray() @IsString({ each: true }) eventTypes!: string[];
}
class CreateApiKeyDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsOptional() @IsArray() @IsString({ each: true }) scopes?: string[];
}
class VerifyCredentialDto {
  @IsString() @MinLength(1) kind!: string;
  @IsString() @MinLength(1) reference!: string;
}
class InboundWebhookDto {
  @IsString() @MinLength(1) externalId!: string;
  @IsString() @MinLength(1) eventType!: string;
  @IsInt() timestamp!: number;
  @IsString() @MinLength(1) signature!: string;
  @IsObject() data!: Record<string, unknown>;
}

@ApiTags('integrations')
@Controller({ path: 'integrations', version: '1' })
@UseGuards(JwtAuthGuard)
class IntegrationsController {
  constructor(private readonly svc: IntegrationsService) {}

  @Post('webhooks/endpoints')
  register(@CurrentUser() user: Principal, @Body() dto: RegisterEndpointDto) {
    return this.svc.registerEndpoint(user, { url: dto.url, eventTypes: dto.eventTypes });
  }

  @Get('webhooks/endpoints')
  list(@CurrentUser() user: Principal) {
    return this.svc.listEndpoints(user);
  }

  @Delete('webhooks/endpoints/:id')
  remove(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.svc.deleteEndpoint(user, id);
  }

  @Post('api-keys')
  createKey(@CurrentUser() user: Principal, @Body() dto: CreateApiKeyDto) {
    return this.svc.createApiKey(user, {
      name: dto.name,
      ...(dto.scopes ? { scopes: dto.scopes } : {}),
    });
  }

  @Get('api-keys')
  listKeys(@CurrentUser() user: Principal) {
    return this.svc.listApiKeys(user);
  }

  @Delete('api-keys/:id')
  revokeKey(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.svc.revokeApiKey(user, id);
  }

  @Post('credentials/verify')
  verifyCredential(@CurrentUser() user: Principal, @Body() dto: VerifyCredentialDto) {
    return this.svc.verifyCredential(user, { kind: dto.kind, reference: dto.reference });
  }
}

/**
 * Public inbound webhook receiver (028). NO JwtAuthGuard — authentication IS the HMAC signature over
 * `<timestamp>.<body>` plus the replay window; the global rate-limit guard still applies. The signed
 * body is the canonical JSON of `data`, so signer and verifier agree on the exact bytes.
 */
@ApiTags('integrations')
@Controller({ path: 'webhooks/inbound', version: '1' })
class InboundWebhookController {
  constructor(private readonly svc: IntegrationsService) {}

  @Post(':source')
  receive(@Param('source') source: string, @Body() dto: InboundWebhookDto) {
    return this.svc.receiveInbound({
      source,
      externalId: dto.externalId,
      eventType: dto.eventType,
      timestamp: dto.timestamp,
      body: JSON.stringify(dto.data),
      signature: dto.signature,
    });
  }
}

/** Default stub verifier — returns unverified pending real DigiLocker/CRS adapters (documented follow-up). */
@Injectable()
class StubCredentialVerifier implements CredentialVerifierPort {
  async verify(): Promise<{ verified: boolean; detail?: string }> {
    return { verified: false, detail: 'no verifier configured' };
  }
}

/** Default outbound transport via global fetch. Swapped for a fake in tests. */
@Injectable()
class FetchOutboundHttp implements OutboundHttpPort {
  async post(
    url: string,
    body: string,
    headers: Record<string, string>,
  ): Promise<{ status: number }> {
    const res = await fetch(url, { method: 'POST', body, headers });
    return { status: res.status };
  }
}

@Module({
  imports: [AuthModule],
  controllers: [IntegrationsController, InboundWebhookController],
  providers: [
    IntegrationsService,
    { provide: OUTBOUND_HTTP, useClass: FetchOutboundHttp },
    { provide: CREDENTIAL_VERIFIER, useClass: StubCredentialVerifier },
  ],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}

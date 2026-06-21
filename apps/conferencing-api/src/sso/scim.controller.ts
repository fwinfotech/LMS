import {
  Body,
  Controller,
  Delete,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Res,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { correlationId } from '@repo/conferencing-domain';
import type { Response } from 'express';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { SsoScimEvents } from '../audit/sso-scim-events.js';
import { AppException } from '../common/app.exception.js';
import { Public } from '../common/decorators/public.decorator.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { scimPatchSchema, scimUserSchema } from './dto/scim.dto.js';
import { ScimAuthService } from './scim-auth.service.js';
import { ScimProvisioningService } from './scim-provisioning.service.js';

/**
 * T018 (feature 032) — the @Public SCIM 2.0 /Users surface (US2/US5). Authenticated by a
 * per-connection bearer (ScimAuthService → the resolved-connection's org; RAW client, never
 * TenantPrismaService). Zod-validates external bodies BEFORE any logic. A bad/missing bearer
 * or non-ENABLED connection → 401 (audited scim.request_rejected) — the cross-tenant isolation
 * guarantee (a bearer for org A can never touch org B). Excluded from the OpenAPI doc (an
 * external IdP/HR consumer, not a first-party client; the SCIM RFC is the contract).
 */
@ApiExcludeController()
@Controller('scim/v2/Users')
export class ScimController {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly scimAuth: ScimAuthService,
    private readonly provisioning: ScimProvisioningService,
    private readonly audit: AuditRecorder,
  ) {}

  /** Resolve + assert the bearer connection; audit + 401 on rejection (default-deny). */
  private async requireConnection(bearer: string | undefined) {
    if (!this.env.scimProvisioningEnabled) {
      await this.audit.record(
        SsoScimEvents.scimRequestRejected({
          organizationId: null,
          correlationId: correlationId(),
          connectionId: null,
          reason: 'scim_provisioning_disabled',
        }),
      );
      throw this.unauthorized();
    }
    const connection = await this.scimAuth.resolveConnection(bearer);
    if (connection === null) {
      await this.audit.record(
        SsoScimEvents.scimRequestRejected({
          organizationId: null,
          correlationId: correlationId(),
          connectionId: null,
          reason: 'invalid_bearer',
        }),
      );
      throw this.unauthorized();
    }
    return connection;
  }

  private unauthorized(): AppException {
    return new AppException(
      HttpStatus.UNAUTHORIZED,
      'SCIM_UNAUTHORIZED',
      'Invalid or missing SCIM bearer token',
    );
  }

  @Public()
  @Post()
  async createUser(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const connection = await this.requireConnection(authorization);
    const parsed = scimUserSchema.safeParse(body);
    if (!parsed.success) {
      await this.audit.record(
        SsoScimEvents.scimRequestRejected({
          organizationId: connection.organizationId,
          correlationId: correlationId(),
          connectionId: connection.id,
          reason: 'malformed_payload',
        }),
      );
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'SCIM_VALIDATION_FAILED',
        'SCIM User payload failed validation',
      );
    }
    const result = await this.provisioning.provision(connection, parsed.data);
    res.status(result.status).json(result.body);
  }

  @Public()
  @Patch(':id')
  async patchUser(
    @Headers('authorization') authorization: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const connection = await this.requireConnection(authorization);
    const parsed = scimPatchSchema.safeParse(body);
    if (!parsed.success) {
      await this.audit.record(
        SsoScimEvents.scimRequestRejected({
          organizationId: connection.organizationId,
          correlationId: correlationId(),
          connectionId: connection.id,
          reason: 'malformed_patch',
        }),
      );
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'SCIM_VALIDATION_FAILED',
        'SCIM PATCH payload failed validation',
      );
    }
    const result = await this.provisioning.patch(connection, id, parsed.data);
    res.status(result.status).json(result.body);
  }

  @Public()
  @Put(':id')
  async replaceUser(
    @Headers('authorization') authorization: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const connection = await this.requireConnection(authorization);
    const parsed = scimUserSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'SCIM_VALIDATION_FAILED',
        'SCIM User payload failed validation',
      );
    }
    const result = await this.provisioning.replace(connection, id, parsed.data);
    res.status(result.status).json(result.body);
  }

  @Public()
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteUser(
    @Headers('authorization') authorization: string | undefined,
    @Param('id') id: string,
  ): Promise<void> {
    const connection = await this.requireConnection(authorization);
    await this.provisioning.delete(connection, id);
  }
}

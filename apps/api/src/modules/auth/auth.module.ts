import { Module } from '@nestjs/common';

import { AuthService } from './application/auth.service';
import { EntitlementRegistry } from './application/entitlement.registry';
import { PolicyService } from './application/policy.service';
import {
  ACCOUNT_REPOSITORY,
  CHALLENGE_REPOSITORY,
  ENTITLEMENT,
  PASSWORD_HASHER,
  SESSION_REPOSITORY,
  TOKEN_SERVICE,
} from './auth.tokens';
import { ArgonHasher } from './infrastructure/argon-hasher';
import { DefaultEntitlementAdapter } from './infrastructure/default-entitlement.adapter';
import { JwtTokenService } from './infrastructure/jwt-token.service';
import {
  PrismaAccountRepository,
  PrismaChallengeRepository,
  PrismaSessionRepository,
} from './infrastructure/prisma-auth.repository';
import { AdminRolesController } from './presentation/admin-roles.controller';
import { AuthController } from './presentation/auth.controller';
import { JwtAuthGuard } from './presentation/jwt-auth.guard';

/** Auth, identity & authorization (008). Clean/hexagonal: ports bound to adapters here (Art. XII). */
@Module({
  controllers: [AuthController, AdminRolesController],
  providers: [
    AuthService,
    PolicyService,
    JwtAuthGuard,
    { provide: ACCOUNT_REPOSITORY, useClass: PrismaAccountRepository },
    { provide: SESSION_REPOSITORY, useClass: PrismaSessionRepository },
    { provide: CHALLENGE_REPOSITORY, useClass: PrismaChallengeRepository },
    { provide: PASSWORD_HASHER, useClass: ArgonHasher },
    { provide: TOKEN_SERVICE, useClass: JwtTokenService },
    EntitlementRegistry,
    { provide: ENTITLEMENT, useClass: DefaultEntitlementAdapter },
  ],
  // PolicyService + entitlement port are consumed by downstream features (015 enrollments, 029 billing);
  // JwtAuthGuard + TOKEN_SERVICE let other feature modules protect their own routes (e.g. 009 consent);
  // AuthService is reused by 010 for invited-account creation and member role/status changes.
  exports: [
    AuthService,
    PolicyService,
    TOKEN_SERVICE,
    ENTITLEMENT,
    EntitlementRegistry,
    JwtAuthGuard,
  ],
})
export class AuthModule {}

import { Module } from '@nestjs/common';

import { ConferencingIdentityModule } from '../identity/conferencing-identity.module';
import { MfaModule } from '../mfa/mfa.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { BundledBreachListAdapter } from './breach/bundled-breach-list.adapter';
import { AuthGuard } from './guards/auth.guard';
import { LockoutService } from './lockout.service';
import { PasswordService } from './password.service';
import { PASSWORD_BREACH_PORT } from './password-breach.port';
import { SessionService } from './session.service';
import { SessionSweeper } from './session.sweeper';
import { TokenService } from './token.service';

/**
 * T024 — AuthModule: signup/verify/signin/MFA-challenge/refresh/signout,
 * password forgot/reset, token + session + lockout services, the global
 * AuthGuard, and the session sweeper (T105).
 */
@Module({
  imports: [MfaModule, ConferencingIdentityModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    TokenService,
    PasswordService,
    SessionService,
    LockoutService,
    SessionSweeper,
    AuthGuard,
    BundledBreachListAdapter,
    { provide: PASSWORD_BREACH_PORT, useExisting: BundledBreachListAdapter },
  ],
  exports: [AuthService, TokenService, PasswordService, SessionService, LockoutService, AuthGuard],
})
export class AuthModule {}

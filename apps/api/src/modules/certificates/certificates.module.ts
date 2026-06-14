import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

import { RateLimit } from '../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { ProgressModule } from '../progress/progress.module';
import { CertificatesService } from './application/certificates.service';
import {
  CERTIFICATE_REPOSITORY,
  PrismaCertificateRepository,
} from './infrastructure/prisma-certificate.repository';

class IssueDto {
  @IsOptional() @IsString() learnerId?: string;
}
class RevokeDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

@ApiTags('certificates')
@Controller({ version: '1' })
class CertificatesController {
  constructor(private readonly certificates: CertificatesService) {}

  @Post('courses/:courseId/certificate')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  issue(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Body() dto: IssueDto,
  ) {
    return this.certificates.issue(user, courseId, dto.learnerId);
  }

  @Get('me/certificates')
  @UseGuards(JwtAuthGuard)
  mine(@CurrentUser() user: Principal) {
    return this.certificates.listMine(user);
  }

  @Post('certificates/:id/revoke')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  revoke(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: RevokeDto) {
    return this.certificates.revoke(user, id, dto.reason ?? null);
  }

  // Public, rate-limited, non-enumerable verification.
  @Get('certificates/verify')
  @RateLimit(30, 60)
  verify(@Query('serial') serial: string) {
    return this.certificates.verify(serial ?? '');
  }
}

/** Certificates (020, GATE). Issue-on-completion, public verification, revocation (Art. II/VII/X). */
@Module({
  imports: [AuthModule, ProgressModule],
  controllers: [CertificatesController],
  providers: [
    CertificatesService,
    { provide: CERTIFICATE_REPOSITORY, useClass: PrismaCertificateRepository },
  ],
  exports: [CertificatesService],
})
export class CertificatesModule {}

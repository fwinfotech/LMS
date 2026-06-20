import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { SeatsService } from '../application/seats.service';

class BuyPoolDto {
  @IsUUID() courseId!: string;
  @IsInt() @Min(1) totalSeats!: number;
  @IsOptional() @IsString() currency?: string;
}

class AssignSeatDto {
  @IsUUID() learnerId!: string;
}

class ListPoolsQueryDto {
  @IsOptional() @IsUUID() courseId?: string;
  @IsOptional() @IsInt() @Min(1) page?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) pageSize?: number;
}

@ApiTags('seats')
@Controller({ path: 'seats', version: '1' })
@UseGuards(JwtAuthGuard)
export class SeatsController {
  constructor(private readonly seats: SeatsService) {}

  @Post('pools')
  buyPool(
    @CurrentUser() user: Principal,
    @Body() dto: BuyPoolDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.seats.buyPool(user, {
      courseId: dto.courseId,
      totalSeats: dto.totalSeats,
      ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
      idempotencyKey:
        idempotencyKey && idempotencyKey.length > 0
          ? idempotencyKey
          : `pool:${user.accountId}:${dto.courseId}:${dto.totalSeats}`,
    });
  }

  @Get('pools')
  listPools(@CurrentUser() user: Principal, @Query() q: ListPoolsQueryDto) {
    return this.seats.listPools(user, {
      ...(q.courseId !== undefined ? { courseId: q.courseId } : {}),
      page: q.page ?? 1,
      pageSize: q.pageSize ?? 20,
    });
  }

  @Get('pools/:poolId')
  getPool(@CurrentUser() user: Principal, @Param('poolId') poolId: string) {
    return this.seats.getPool(user, poolId);
  }

  @Post('pools/:poolId/assignments')
  assign(
    @CurrentUser() user: Principal,
    @Param('poolId') poolId: string,
    @Body() dto: AssignSeatDto,
  ) {
    return this.seats.assignSeat(user, poolId, dto.learnerId);
  }

  @Delete('pools/:poolId/assignments/:learnerId')
  @HttpCode(200)
  revoke(
    @CurrentUser() user: Principal,
    @Param('poolId') poolId: string,
    @Param('learnerId') learnerId: string,
  ) {
    return this.seats.revokeSeat(user, poolId, learnerId);
  }
}

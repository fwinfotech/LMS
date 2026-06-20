import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  IsBooleanString,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { Response } from 'express';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { ReviewsService } from '../application/reviews.service';

export class SubmitReviewDto {
  @IsInt()
  @Min(1)
  @Max(5)
  stars!: number;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  comment?: string;
}

export class ReportReviewDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;
}

export class RespondDto {
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  body!: string;
}

export class ListReviewsQueryDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsBooleanString()
  includeHidden?: string;
}

@ApiTags('reviews')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  /** Submit/update my single review (upsert). 201 on first create, 200 on update. */
  @Put('courses/:courseId/review')
  @RateLimit(20, 60)
  async submit(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Body() dto: SubmitReviewDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.reviews.submitReview(user, courseId, {
      stars: dto.stars,
      comment: dto.comment ?? null,
    });
    res.status(result.created ? 201 : 200);
    return result.view;
  }

  @Delete('courses/:courseId/review')
  @HttpCode(204)
  async remove(@CurrentUser() user: Principal, @Param('courseId') courseId: string) {
    await this.reviews.deleteReview(user, courseId);
  }

  @Get('courses/:courseId/reviews')
  list(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Query() query: ListReviewsQueryDto,
  ) {
    return this.reviews.listReviews(user, courseId, {
      page: query.page,
      limit: query.limit,
      includeHidden: query.includeHidden === 'true',
    });
  }

  @Get('courses/:courseId/rating')
  rating(@CurrentUser() user: Principal, @Param('courseId') courseId: string) {
    return this.reviews.getRating(user.tenantId, courseId);
  }

  @Post('reviews/:reviewId/report')
  @HttpCode(201)
  @RateLimit(20, 60)
  report(
    @CurrentUser() user: Principal,
    @Param('reviewId') reviewId: string,
    @Body() dto: ReportReviewDto,
  ) {
    return this.reviews.reportReview(user, reviewId, dto.reason);
  }

  @Post('reviews/:reviewId/hide')
  @HttpCode(200)
  hide(@CurrentUser() user: Principal, @Param('reviewId') reviewId: string) {
    return this.reviews.hideReview(user, reviewId);
  }

  @Post('reviews/:reviewId/restore')
  @HttpCode(200)
  restore(@CurrentUser() user: Principal, @Param('reviewId') reviewId: string) {
    return this.reviews.restoreReview(user, reviewId);
  }

  @Post('reviews/:reviewId/response')
  @HttpCode(201)
  @RateLimit(20, 60)
  respond(
    @CurrentUser() user: Principal,
    @Param('reviewId') reviewId: string,
    @Body() dto: RespondDto,
  ) {
    return this.reviews.respondToReview(user, reviewId, dto.body);
  }
}

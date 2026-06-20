import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { HelpService } from '../application/help.service';
import { SUPPORTED_LOCALES } from '../domain/value-objects';

class TranslationDto {
  @IsIn(SUPPORTED_LOCALES)
  locale!: 'en' | 'hi';

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(20000)
  body!: string;
}

class AuthorArticleDto {
  @IsString()
  @MinLength(1)
  categoryId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  slug!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => TranslationDto)
  translations!: TranslationDto[];
}

class SearchQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number;
}

@ApiTags('help')
@Controller({ version: '1', path: 'help' })
@UseGuards(JwtAuthGuard)
export class HelpController {
  constructor(private readonly help: HelpService) {}

  // ── reader (signed-in members only) ──────────────────────────────────────
  @Get('articles')
  async search(
    @CurrentUser() user: Principal,
    @Query() query: SearchQueryDto,
    @Headers('accept-language') acceptLanguage?: string,
  ) {
    const result = await this.help.search(user, {
      ...(query.q ? { term: query.q } : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(acceptLanguage ? { locale: acceptLanguage } : {}),
      ...(query.page ? { page: query.page } : {}),
      ...(query.limit ? { limit: query.limit } : {}),
    });
    return {
      data: result.items,
      meta: { page: result.page, limit: result.limit, total: result.total },
    };
  }

  @Get('categories')
  categories(@CurrentUser() user: Principal) {
    return this.help.listCategories(user);
  }

  @Get('faqs')
  faqs(@CurrentUser() user: Principal, @Headers('accept-language') acceptLanguage?: string) {
    return this.help.listFaqs(user, acceptLanguage);
  }

  @Get('articles/:idOrSlug')
  read(
    @CurrentUser() user: Principal,
    @Param('idOrSlug') idOrSlug: string,
    @Headers('accept-language') acceptLanguage?: string,
  ) {
    return this.help.readArticle(user, idOrSlug, acceptLanguage);
  }

  // ── staff authoring ──────────────────────────────────────────────────────
  @Post('articles')
  @RateLimit(60, 60)
  author(@CurrentUser() user: Principal, @Body() dto: AuthorArticleDto) {
    return this.help.authorArticle(user, dto);
  }

  @Patch('articles/:id')
  update(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: AuthorArticleDto) {
    return this.help.updateArticle(user, id, dto);
  }

  @Post('articles/:id/publish')
  publish(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.help.publish(user, id);
  }

  @Post('articles/:id/unpublish')
  unpublish(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.help.unpublish(user, id);
  }
}

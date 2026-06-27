import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';

import { LINKABLE_PRODUCTS } from '../application/product-account-link.service';

/** Link the caller's account to one of their accounts in another merged product. */
export class LinkProductAccountDto {
  @IsString()
  @IsIn(LINKABLE_PRODUCTS as unknown as string[])
  provider!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  providerAccountId!: string;
}

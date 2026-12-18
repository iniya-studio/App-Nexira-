import { IsString, MaxLength } from 'class-validator';

export class RefreshSessionDto {
  @IsString()
  @MaxLength(128)
  refreshToken!: string;

  @IsString()
  @Matches(HIGH_ENTROPY_BASE64URL)
  @MaxLength(128)
  idempotencyKey!: string;
}

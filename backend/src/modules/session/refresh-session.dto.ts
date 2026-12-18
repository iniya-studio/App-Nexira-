import { IsString, MaxLength } from 'class-validator';

export class RefreshSessionDto {
  @IsString()
  @MaxLength(128)
  refreshToken!: string;

  @IsString()
  @MaxLength(128)
  idempotencyKey!: string;
}

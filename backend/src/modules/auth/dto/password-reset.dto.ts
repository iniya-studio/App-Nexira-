import { IsString, Length } from 'class-validator';
export class PasswordResetDto {
  // Shape validation runs in PasswordLifecycleService after the shared IP limiter.
  @IsString() token!: string;
  @IsString() @Length(12, 128) newPassword!: string;
}

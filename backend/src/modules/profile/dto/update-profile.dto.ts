import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, ValidateIf } from 'class-validator';
import { ENABLED_LOCALES, normalizeLocaleCode } from '../../../common/localization/locale-registry';
export class UpdateProfileDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  displayName?: string;
  @IsOptional()
  @IsString()
  @Transform(({ value }) => typeof value === 'string' ? normalizeLocaleCode(value) : value)
  @IsIn([...ENABLED_LOCALES])
  preferredLanguage?: string;
}

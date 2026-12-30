import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  MAX_DESCRIPTION_LENGTH,
  MIN_GUEST_PASSWORD_LENGTH,
} from '../../common/constants';

export class UpdateFolderDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(MAX_DESCRIPTION_LENGTH)
  description?: string;

  @IsOptional()
  @IsBoolean()
  isSearchable?: boolean;

  @IsOptional()
  @IsString()
  @MinLength(MIN_GUEST_PASSWORD_LENGTH)
  password?: string;
}

import { Transform } from 'class-transformer';
import { IsIn, IsString, Matches, MinLength } from 'class-validator';
import {
  ALLOWED_TTL_MINUTES,
  FOLDER_NAME_REGEX,
  TtlMinutes,
} from '../../common/constants';

export class CreateFolderDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(FOLDER_NAME_REGEX, {
    message:
      'name must be 3-100 characters containing only letters, numbers, underscores, or hyphens',
  })
  name: string;

  @IsString()
  @MinLength(4)
  password: string;

  @Transform(({ value }) =>
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value)
        ? Number(value)
        : NaN,
  )
  @IsIn(ALLOWED_TTL_MINUTES, {
    message: 'ttlMinutes must be one of: 1, 2, 5, 10',
  })
  ttlMinutes: TtlMinutes;
}

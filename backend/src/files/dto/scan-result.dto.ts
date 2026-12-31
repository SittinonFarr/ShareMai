import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class ScanResultDto {
  @IsIn(['VERIFIED', 'QUARANTINED'])
  scanStatus: 'VERIFIED' | 'QUARANTINED';

  @IsOptional()
  @IsString()
  @MaxLength(255)
  scanReason?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^[a-fA-F0-9]{64}$/, {
    message: 'sha256 must be a 64-character hex string',
  })
  sha256?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  previewKey?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(16_384)
  previewSnippet?: string | null;

  @IsOptional()
  @IsBoolean()
  storageDeleted?: boolean;
}

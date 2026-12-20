import { IsNotEmpty, IsString } from 'class-validator';

export class VerifyFolderDto {
  @IsString()
  @IsNotEmpty()
  password: string;
}

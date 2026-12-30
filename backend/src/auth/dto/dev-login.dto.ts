import { IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';

export class DevLoginDto {
  @IsEmail()
  email: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  displayName?: string;
}

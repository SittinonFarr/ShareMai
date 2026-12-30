import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, MaxLength } from 'class-validator';
import { MEMBER_ROLES, MemberRole } from '../../common/constants';

export class InviteMemberDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(320)
  email: string;

  @IsOptional()
  @IsIn(MEMBER_ROLES, { message: 'role must be EDITOR or VIEWER' })
  role?: MemberRole;
}

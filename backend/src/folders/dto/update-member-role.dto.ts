import { IsIn } from 'class-validator';
import { MEMBER_ROLES, MemberRole } from '../../common/constants';

export class UpdateMemberRoleDto {
  @IsIn(MEMBER_ROLES, { message: 'role must be EDITOR or VIEWER' })
  role: MemberRole;
}

import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ROOM_GUEST_TOKEN_PURPOSE, RoomRole } from '../constants';
import { extractClientIp } from '../request-ip.util';
import { computePasswordVersion } from '../room-file.util';
import { emitSecurityEvent } from '../security-logger.util';
import { FolderMemberEntity } from '../../database/entities/folder-member.entity';
import { FolderEntity } from '../../database/entities/folder.entity';
import { RequestWithUserAuth } from './user-jwt.guard';

export const REQUIRED_ROOM_ROLES_KEY = 'required_room_roles';
export const ALLOW_TRASHED_ROOM_KEY = 'allow_trashed_room';

export const RequireRoomRoles = (...roles: RoomRole[]) =>
  SetMetadata(REQUIRED_ROOM_ROLES_KEY, roles);

export const AllowTrashedRoom = () =>
  SetMetadata(ALLOW_TRASHED_ROOM_KEY, true);

export type RoomAccessType = 'owner' | 'member' | 'guest';

export interface RoomGuestJwtPayload {
  purpose: typeof ROOM_GUEST_TOKEN_PURPOSE;
  userId: string;
  folderId: string;
  folderName: string;
  role: 'VIEWER';
  pwdVersion: string;
  iat?: number;
  exp?: number;
}

export interface RoomAccessContext {
  folder: FolderEntity;
  role: RoomRole;
  accessType: RoomAccessType;
  memberId: string | null;
}

export interface RequestWithRoomAccess extends RequestWithUserAuth {
  roomAccess?: RoomAccessContext;
}

@Injectable()
export class RoomAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    @InjectRepository(FolderEntity)
    private readonly folderRepository: Repository<FolderEntity>,
    @InjectRepository(FolderMemberEntity)
    private readonly folderMemberRepository: Repository<FolderMemberEntity>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithRoomAccess>();
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException('Authentication required');
    }

    const requestedName = request.params?.name;
    if (typeof requestedName !== 'string' || !requestedName.trim()) {
      throw new NotFoundException('Room not found');
    }

    const folder = await this.folderRepository.findOne({
      where: { name: requestedName },
      relations: { owner: true },
    });
    if (!folder) {
      throw new NotFoundException('Room not found');
    }

    const allowTrashedRoom = Boolean(
      this.reflector.getAllAndOverride<boolean>(ALLOW_TRASHED_ROOM_KEY, [
        context.getHandler(),
        context.getClass(),
      ]),
    );
    if (
      folder.deletedAt &&
      (!allowTrashedRoom || folder.ownerId !== user.userId)
    ) {
      throw new NotFoundException('Room not found');
    }

    const access = await this.resolveAccess(request, folder, user.userId, user.email);

    const requiredRoles = this.reflector.getAllAndOverride<RoomRole[] | undefined>(
      REQUIRED_ROOM_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (
      requiredRoles &&
      requiredRoles.length > 0 &&
      !requiredRoles.includes(access.role)
    ) {
      this.emitAccessDenied(
        request,
        folder,
        user.userId,
        user.email,
        'INSUFFICIENT_ROOM_ROLE',
        { role: access.role, requiredRoles },
      );
      throw new ForbiddenException('Insufficient permissions for this room');
    }

    request.roomAccess = access;
    return true;
  }

  private async resolveAccess(
    request: RequestWithRoomAccess,
    folder: FolderEntity,
    userId: string,
    email: string,
  ): Promise<RoomAccessContext> {
    if (folder.ownerId === userId) {
      return {
        folder,
        role: 'OWNER',
        accessType: 'owner',
        memberId: null,
      };
    }

    const normalizedEmail = email.trim().toLowerCase();
    const member = await this.folderMemberRepository.findOne({
      where: [
        { folderId: folder.id, userId },
        { folderId: folder.id, email: normalizedEmail },
      ],
    });
    if (member) {
      return {
        folder,
        role: member.role,
        accessType: 'member',
        memberId: member.id,
      };
    }

    if (!folder.isSearchable) {
      this.emitAccessDenied(
        request,
        folder,
        userId,
        email,
        'PRIVATE_ROOM_ACCESS_DENIED',
      );
      throw new NotFoundException('Room not found');
    }

    const rawHeader = request.headers?.['x-room-token'];
    const token =
      typeof rawHeader === 'string'
        ? rawHeader.trim()
        : Array.isArray(rawHeader)
          ? (rawHeader[0] ?? '').trim()
          : '';
    if (!token) {
      this.emitAccessDenied(
        request,
        folder,
        userId,
        email,
        'GUEST_TOKEN_MISSING',
      );
      throw new ForbiddenException(
        'Guest password unlock is required to access this room',
      );
    }

    let payload: Partial<RoomGuestJwtPayload>;
    try {
      payload = this.jwtService.verify<Partial<RoomGuestJwtPayload>>(token);
    } catch {
      this.emitAccessDenied(
        request,
        folder,
        userId,
        email,
        'GUEST_TOKEN_INVALID',
      );
      throw new ForbiddenException('Invalid or expired room access token');
    }

    if (
      !folder.passwordHash ||
      payload.purpose !== ROOM_GUEST_TOKEN_PURPOSE ||
      payload.userId !== userId ||
      payload.folderId !== folder.id ||
      payload.folderName !== folder.name ||
      payload.role !== 'VIEWER' ||
      payload.pwdVersion !== computePasswordVersion(folder.passwordHash)
    ) {
      this.emitAccessDenied(
        request,
        folder,
        userId,
        email,
        'CROSS_ROOM_TOKEN_DENIED',
        {
          tokenFolderId:
            typeof payload.folderId === 'string' ? payload.folderId : null,
        },
      );
      throw new ForbiddenException('Room access token is not valid for this room');
    }

    return {
      folder,
      role: 'VIEWER',
      accessType: 'guest',
      memberId: null,
    };
  }

  private emitAccessDenied(
    request: RequestWithRoomAccess,
    folder: FolderEntity,
    userId: string,
    email: string,
    reason: string,
    extra: Record<string, unknown> = {},
  ): void {
    emitSecurityEvent(RoomAccessGuard.name, {
      event: 'ACCESS_DENIED',
      reason,
      folderId: folder.id,
      folderName: folder.name,
      userId,
      actorEmail: email,
      ipAddress: extractClientIp(request),
      ...extra,
    });
  }
}

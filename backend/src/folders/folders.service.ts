import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { isEmail } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { DataSource, In, IsNull, Not, Repository } from 'typeorm';
import {
  ActivitiesService,
  FolderActivitiesResult,
  toTrackableFolderRef,
} from '../activities/activities.service';
import {
  BCRYPT_COST,
  DEFAULT_TRASH_RETENTION_MINUTES,
  MAX_ACTIVE_FILES_PER_ROOM,
  MAX_ROOM_STORAGE_BYTES,
  MEMBER_ROLES,
  MIN_GUEST_PASSWORD_LENGTH,
  MemberRole,
  PREVIEW_URL_EXPIRES_IN_SECONDS,
  ROOM_GUEST_JWT_TTL_SECONDS,
  ROOM_GUEST_TOKEN_PURPOSE,
  RoomRole,
} from '../common/constants';
import {
  RoomAccessContext,
  RoomAccessType,
} from '../common/guards/room-access.guard';
import { AuthenticatedUser } from '../common/guards/user-jwt.guard';
import {
  RoomFileItem,
  collectFileStorageKeys,
  computePasswordVersion,
  computePurgeAfter,
  rollbackUploadedKeys,
  toRoomFileItem,
  uploadRoomFileBatch,
} from '../common/room-file.util';
import { emitSecurityEvent } from '../common/security-logger.util';
import {
  assertRoomQuota,
  validateUploadFiles,
} from '../common/storage-quota.util';
import { EnvConfig } from '../config/env.validation';
import { FileEntity } from '../database/entities/file.entity';
import { FolderMemberEntity } from '../database/entities/folder-member.entity';
import { FolderEntity } from '../database/entities/folder.entity';
import { UserEntity } from '../database/entities/user.entity';
import { FileInspectionDispatcher } from '../messaging/file-inspection.dispatcher';
import { NotificationsService } from '../notifications/notifications.service';
import {
  STORAGE_PROVIDER,
  StorageProvider,
} from '../storage/storage.interface';
import {
  UserProfile,
  UsersService,
  toUserProfile,
} from '../users/users.service';
import { CreateFolderDto } from './dto/create-folder.dto';
import { InviteMemberDto } from './dto/invite-member.dto';
import { UpdateFolderDto } from './dto/update-folder.dto';
import { UpdateMemberRoleDto } from './dto/update-member-role.dto';

export interface DashboardRoomSummary {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
  trackActivity: boolean;
  role: RoomRole;
  owner: UserProfile;
  fileCount: number;
  maxFileCount: number;
  usedStorageBytes: number;
  maxStorageBytes: number;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TrashedRoomSummary {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
  trackActivity: boolean;
  fileCount: number;
  usedStorageBytes: number;
  deletedAt: string;
  purgeAfter: string;
}

export interface TrashedFileSummary {
  id: string;
  folderId: string;
  folderName: string;
  originalName: string;
  description: string;
  mimeType: string;
  sizeBytes: number;
  deletedAt: string;
  purgeAfter: string;
}

export interface DashboardTrashSummary {
  rooms: TrashedRoomSummary[];
  files: TrashedFileSummary[];
}

export interface DashboardRoomsResult {
  owned: DashboardRoomSummary[];
  sharedWithMe: DashboardRoomSummary[];
  trashed: DashboardTrashSummary;
}

export type DeleteRoomResult =
  | {
      deleted: true;
      permanent: false;
      id: string;
      name: string;
      deletedAt: string;
      purgeAfter: string;
    }
  | {
      deleted: true;
      permanent: true;
      id: string;
      name: string;
      deletedFiles: number;
    };

export interface RestoreRoomResult {
  restored: true;
  id: string;
  name: string;
}

export interface CreateFolderResult {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
  trackActivity: boolean;
  role: 'OWNER';
  fileCount: number;
  usedStorageBytes: number;
  maxStorageBytes: number;
  memberCount: number;
  createdAt: string;
}

export type FolderExistsResult =
  | {
      exists: true;
      access: 'member';
      requiresPassword: false;
      role: RoomRole;
      trackActivity: boolean;
    }
  | {
      exists: true;
      access: 'guest';
      requiresPassword: true;
      trackActivity: boolean;
    };

export interface VerifyFolderResult {
  roomAccessToken: string;
  role: 'VIEWER';
  expiresInSeconds: number;
}

export interface RoomMemberItem {
  id: string;
  email: string;
  role: MemberRole;
  userId: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  createdAt: string;
}

export type { RoomFileItem };

export interface RoomDetailsResult {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
  trackActivity: boolean;
  role: RoomRole;
  accessType: RoomAccessType;
  owner: UserProfile;
  createdAt: string;
  updatedAt: string;
  usedStorageBytes: number;
  maxStorageBytes: number;
  fileCount: number;
  maxFileCount: number;
  members: RoomMemberItem[];
  files: RoomFileItem[];
}

export interface UpdateRoomResult {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
  trackActivity: boolean;
  updatedAt: string;
}

interface ParsedInitialMember {
  email: string;
  role: MemberRole;
}

const PG_UNIQUE_VIOLATION = '23505';

function getPgErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const err = error as { code?: string; driverError?: { code?: string } };
  return err.code ?? err.driverError?.code;
}

function toMemberItem(member: FolderMemberEntity): RoomMemberItem {
  return {
    id: member.id,
    email: member.email,
    role: member.role,
    userId: member.userId ?? null,
    displayName: member.user?.displayName ?? null,
    avatarUrl: member.user?.avatarUrl ?? null,
    createdAt: new Date(member.createdAt).toISOString(),
  };
}

function parseInitialMembers(
  raw: unknown,
  ownerEmail: string,
): ParsedInitialMember[] {
  if (raw === undefined || raw === null || raw === '') {
    return [];
  }

  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return [];
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new BadRequestException('members must be a valid JSON array');
    }
  }

  if (!Array.isArray(parsed)) {
    throw new BadRequestException('members must be an array of { email, role }');
  }

  const normalizedOwnerEmail = ownerEmail.trim().toLowerCase();
  const seen = new Set<string>();
  const result: ParsedInitialMember[] = [];

  for (const item of parsed) {
    if (!item || typeof item !== 'object') {
      throw new BadRequestException(
        'Each member entry must be an object with email and optional role',
      );
    }
    const candidate = item as { email?: unknown; role?: unknown };
    if (typeof candidate.email !== 'string') {
      throw new BadRequestException('Member email must be a string');
    }
    const email = candidate.email.trim().toLowerCase();
    if (!email || email.length > 320 || !isEmail(email)) {
      throw new BadRequestException(`Invalid member email: "${candidate.email}"`);
    }
    if (email === normalizedOwnerEmail) {
      throw new BadRequestException(
        'Room owner cannot be added as an invited member',
      );
    }

    let role: MemberRole = 'VIEWER';
    if (candidate.role !== undefined && candidate.role !== null && candidate.role !== '') {
      if (
        typeof candidate.role !== 'string' ||
        !MEMBER_ROLES.includes(candidate.role as MemberRole)
      ) {
        throw new BadRequestException(
          `Invalid role for ${email}: must be EDITOR or VIEWER`,
        );
      }
      role = candidate.role as MemberRole;
    }

    if (seen.has(email)) {
      continue;
    }
    seen.add(email);
    result.push({ email, role });
  }

  return result;
}

@Injectable()
export class FoldersService {
  private readonly logger = new Logger(FoldersService.name);

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(FolderEntity)
    private readonly folderRepository: Repository<FolderEntity>,
    @InjectRepository(FolderMemberEntity)
    private readonly folderMemberRepository: Repository<FolderMemberEntity>,
    @InjectRepository(FileEntity)
    private readonly fileRepository: Repository<FileEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    private readonly usersService: UsersService,
    @Inject(STORAGE_PROVIDER)
    private readonly storageProvider: StorageProvider,
    private readonly jwtService: JwtService,
    private readonly activitiesService: ActivitiesService,
    private readonly notificationsService: NotificationsService,
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly fileInspectionDispatcher: FileInspectionDispatcher,
  ) {}

  private getTrashRetentionMinutes(): number {
    return (
      this.configService.get('TRASH_RETENTION_MINUTES', { infer: true }) ??
      DEFAULT_TRASH_RETENTION_MINUTES
    );
  }

  async listDashboardRooms(
    user: AuthenticatedUser,
  ): Promise<DashboardRoomsResult> {
    const normalizedEmail = user.email.trim().toLowerCase();

    const [ownedFolders, trashedFolders, memberships, trashedFiles] =
      await Promise.all([
        this.folderRepository.find({
          where: { ownerId: user.userId, deletedAt: IsNull() },
          relations: { owner: true },
          order: { createdAt: 'DESC' },
        }),
        this.folderRepository.find({
          where: { ownerId: user.userId, deletedAt: Not(IsNull()) },
          order: { deletedAt: 'DESC' },
        }),
        this.folderMemberRepository
          .createQueryBuilder('member')
          .innerJoinAndSelect('member.folder', 'folder')
          .innerJoinAndSelect('folder.owner', 'owner')
          .where('(member.userId = :userId OR member.email = :email)', {
            userId: user.userId,
            email: normalizedEmail,
          })
          .andWhere('folder.ownerId != :userId', { userId: user.userId })
          .andWhere('folder.deletedAt IS NULL')
          .orderBy('member.createdAt', 'DESC')
          .getMany(),
        this.fileRepository
          .createQueryBuilder('file')
          .innerJoinAndSelect('file.folder', 'folder')
          .where('file.deletedAt IS NOT NULL')
          .andWhere('folder.ownerId = :userId', { userId: user.userId })
          .andWhere('folder.deletedAt IS NULL')
          .orderBy('file.deletedAt', 'DESC')
          .getMany(),
      ]);

    const allFolderIds = Array.from(
      new Set([
        ...ownedFolders.map((folder) => folder.id),
        ...trashedFolders.map((folder) => folder.id),
        ...memberships.map((membership) => membership.folder.id),
      ]),
    );

    const { fileStatsByFolder, memberCountByFolder } =
      await this.loadFolderAggregates(allFolderIds);

    const toSummary = (
      folder: FolderEntity,
      role: RoomRole,
    ): DashboardRoomSummary => {
      const stats = fileStatsByFolder.get(folder.id) ?? {
        activeFileCount: 0,
        totalFileCount: 0,
        usedStorageBytes: 0,
      };
      return {
        id: folder.id,
        name: folder.name,
        description: folder.description ?? '',
        isSearchable: folder.isSearchable,
        trackActivity: Boolean(folder.trackActivity),
        role,
        owner: toUserProfile(folder.owner),
        fileCount: stats.activeFileCount,
        maxFileCount: MAX_ACTIVE_FILES_PER_ROOM,
        usedStorageBytes: stats.usedStorageBytes,
        maxStorageBytes: MAX_ROOM_STORAGE_BYTES,
        memberCount: memberCountByFolder.get(folder.id) ?? 0,
        createdAt: new Date(folder.createdAt).toISOString(),
        updatedAt: new Date(folder.updatedAt ?? folder.createdAt).toISOString(),
      };
    };

    return {
      owned: ownedFolders.map((folder) => toSummary(folder, 'OWNER')),
      sharedWithMe: memberships.map((membership) =>
        toSummary(membership.folder, membership.role),
      ),
      trashed: {
        rooms: trashedFolders.map((folder) => {
          const stats = fileStatsByFolder.get(folder.id) ?? {
            activeFileCount: 0,
            totalFileCount: 0,
            usedStorageBytes: 0,
          };
          return {
            id: folder.id,
            name: folder.name,
            description: folder.description ?? '',
            isSearchable: folder.isSearchable,
            trackActivity: Boolean(folder.trackActivity),
            fileCount: stats.totalFileCount,
            usedStorageBytes: stats.usedStorageBytes,
            deletedAt: new Date(folder.deletedAt!).toISOString(),
            purgeAfter: new Date(
              folder.purgeAfter ?? folder.deletedAt!,
            ).toISOString(),
          };
        }),
        files: trashedFiles.map((file) => ({
          id: file.id,
          folderId: file.folderId,
          folderName: file.folder.name,
          originalName: file.originalName,
          description: file.description ?? '',
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          deletedAt: new Date(file.deletedAt!).toISOString(),
          purgeAfter: new Date(
            file.purgeAfter ?? file.deletedAt!,
          ).toISOString(),
        })),
      },
    };
  }

  async createFolder(
    user: AuthenticatedUser,
    dto: CreateFolderDto,
    files: Express.Multer.File[] | undefined,
    ipAddress: string | null = null,
  ): Promise<CreateFolderResult> {
    const validatedFiles = validateUploadFiles(files, { minFiles: 0 });
    assertRoomQuota({
      currentFileCount: 0,
      currentUsedBytes: 0,
      incomingFiles: validatedFiles,
    });

    const isSearchable = Boolean(dto.isSearchable);
    const trackActivity = Boolean(dto.trackActivity);
    let passwordHash: string | null = null;
    if (isSearchable) {
      if (
        typeof dto.password !== 'string' ||
        dto.password.length < MIN_GUEST_PASSWORD_LENGTH
      ) {
        throw new BadRequestException(
          `Guest password of at least ${MIN_GUEST_PASSWORD_LENGTH} characters is required for searchable rooms`,
        );
      }
      passwordHash = await bcrypt.hash(dto.password, BCRYPT_COST);
    }

    const initialMembers = parseInitialMembers(dto.members, user.email);

    const existing = await this.folderRepository.findOne({
      where: { name: dto.name },
      select: ['id'],
    });
    if (existing) {
      throw new ConflictException('Room name is already in use');
    }

    const existingUsersByEmail = new Map<string, string>();
    if (initialMembers.length > 0) {
      const matchedUsers = await this.userRepository.find({
        where: { email: In(initialMembers.map((member) => member.email)) },
        select: ['id', 'email'],
      });
      for (const matched of matchedUsers) {
        existingUsersByEmail.set(matched.email.toLowerCase(), matched.id);
      }
    }

    const folderId = randomUUID();
    const uploadedKeys: string[] = [];
    let preparedFiles: Awaited<ReturnType<typeof uploadRoomFileBatch>>;
    let savedFolder: FolderEntity;

    try {
      preparedFiles = await uploadRoomFileBatch(
        this.storageProvider,
        folderId,
        validatedFiles,
        uploadedKeys,
      );

      savedFolder = await this.dataSource.transaction(async (manager) => {
        const folder = manager.create(FolderEntity, {
          id: folderId,
          name: dto.name,
          description: dto.description ?? '',
          ownerId: user.userId,
          isSearchable,
          passwordHash,
          trackActivity,
        });
        const persistedFolder = await manager.save(FolderEntity, folder);

        if (initialMembers.length > 0) {
          const memberEntities = initialMembers.map((member) =>
            manager.create(FolderMemberEntity, {
              folderId: persistedFolder.id,
              email: member.email,
              userId: existingUsersByEmail.get(member.email) ?? null,
              role: member.role,
              invitedByUserId: user.userId,
            }),
          );
          await manager.save(FolderMemberEntity, memberEntities);
        }

        if (preparedFiles.length > 0) {
          const fileEntities = preparedFiles.map((item) =>
            manager.create(FileEntity, {
              id: item.id,
              folderId: persistedFolder.id,
              uploadedByUserId: user.userId,
              originalName: item.originalName,
              description: '',
              storageKey: item.storageKey,
              mimeType: item.mimeType,
              sizeBytes: item.sizeBytes,
              scanStatus: 'SCANNING',
            }),
          );
          await manager.save(FileEntity, fileEntities);
        }

        return persistedFolder;
      });
    } catch (error) {
      await rollbackUploadedKeys(this.storageProvider, uploadedKeys);

      if (getPgErrorCode(error) === PG_UNIQUE_VIOLATION) {
        throw new ConflictException('Room name is already in use');
      }

      throw error;
    }

    // Post-commit side effects run OUTSIDE storage rollback scope so committed objects are never orphaned/deleted.
    try {
      if (initialMembers.length > 0) {
        await this.notificationsService.createManyNotifications(
          initialMembers.map((member) => ({
            recipientEmail: member.email,
            folderId: savedFolder.id,
            folderName: savedFolder.name,
            type: 'ROOM_INVITE',
            title: `Invited to ${savedFolder.name}`,
            message: `${user.email} invited you to ${savedFolder.name} as ${member.role}.`,
          })),
        );
      }

      const trackableFolder = toTrackableFolderRef(savedFolder, user.email);
      await this.activitiesService.recordActivity(trackableFolder, {
        action: 'ROOM_CREATED',
        actorUserId: user.userId,
        actorEmail: user.email,
        ipAddress,
        metadata: {
          isSearchable: savedFolder.isSearchable,
          initialFileCount: preparedFiles.length,
          initialMemberCount: initialMembers.length,
        },
      });
      for (const member of initialMembers) {
        await this.activitiesService.recordActivity(trackableFolder, {
          action: 'MEMBER_INVITED',
          actorUserId: user.userId,
          actorEmail: user.email,
          ipAddress,
          metadata: { targetEmail: member.email, role: member.role },
        });
      }
      for (const item of preparedFiles) {
        await this.activitiesService.recordActivity(trackableFolder, {
          action: 'FILE_UPLOADED',
          actorUserId: user.userId,
          actorEmail: user.email,
          fileId: item.id,
          ipAddress,
          metadata: {
            fileName: item.originalName,
            sizeBytes: item.sizeBytes,
            mimeType: item.mimeType,
          },
        });
        await this.fileInspectionDispatcher.dispatchFileUploaded({
          fileId: item.id,
          folderId: savedFolder.id,
          storageKey: item.storageKey,
          originalName: item.originalName,
          declaredMimeType: item.mimeType,
        });
      }
    } catch (sideEffectError) {
      this.logger.error(
        `Post-commit activity/notification write failed for room ${savedFolder.id}: ${
          sideEffectError instanceof Error
            ? sideEffectError.message
            : String(sideEffectError)
        }`,
      );
    }

    const usedStorageBytes = preparedFiles.reduce(
      (sum, item) => sum + item.sizeBytes,
      0,
    );

    return {
      id: savedFolder.id,
      name: savedFolder.name,
      description: savedFolder.description,
      isSearchable: savedFolder.isSearchable,
      trackActivity: Boolean(savedFolder.trackActivity),
      role: 'OWNER',
      fileCount: preparedFiles.length,
      usedStorageBytes,
      maxStorageBytes: MAX_ROOM_STORAGE_BYTES,
      memberCount: initialMembers.length,
      createdAt: new Date(savedFolder.createdAt).toISOString(),
    };
  }

  async checkFolderExists(
    user: AuthenticatedUser,
    name: string,
  ): Promise<FolderExistsResult> {
    const folder = await this.folderRepository.findOne({
      where: { name, deletedAt: IsNull() },
      select: ['id', 'name', 'ownerId', 'isSearchable', 'trackActivity'],
    });
    if (!folder) {
      throw new NotFoundException('Room not found');
    }

    const trackActivity = Boolean(folder.trackActivity);

    if (folder.ownerId === user.userId) {
      return {
        exists: true,
        access: 'member',
        requiresPassword: false,
        role: 'OWNER',
        trackActivity,
      };
    }

    const normalizedEmail = user.email.trim().toLowerCase();
    const member = await this.folderMemberRepository.findOne({
      where: [
        { folderId: folder.id, userId: user.userId },
        { folderId: folder.id, email: normalizedEmail },
      ],
      select: ['id', 'role'],
    });
    if (member) {
      return {
        exists: true,
        access: 'member',
        requiresPassword: false,
        role: member.role,
        trackActivity,
      };
    }

    if (folder.isSearchable) {
      return {
        exists: true,
        access: 'guest',
        requiresPassword: true,
        trackActivity,
      };
    }

    throw new NotFoundException('Room not found');
  }

  async verifyFolderPassword(
    user: AuthenticatedUser,
    name: string,
    password: string,
    ipAddress: string | null = null,
  ): Promise<VerifyFolderResult> {
    const folder = await this.folderRepository.findOne({
      where: { name, deletedAt: IsNull() },
      relations: { owner: true },
    });
    if (!folder || !folder.isSearchable || !folder.passwordHash) {
      throw new NotFoundException('Room not found');
    }

    const trackableFolder = toTrackableFolderRef(folder);
    const passwordMatch = await bcrypt.compare(password, folder.passwordHash);
    if (!passwordMatch) {
      emitSecurityEvent(FoldersService.name, {
        event: 'ACCESS_DENIED',
        reason: 'INVALID_GUEST_PASSWORD',
        folderId: folder.id,
        folderName: folder.name,
        userId: user.userId,
        actorEmail: user.email,
        ipAddress,
      });
      await this.activitiesService.recordActivity(trackableFolder, {
        action: 'ACCESS_DENIED',
        actorUserId: user.userId,
        actorEmail: user.email,
        ipAddress,
        metadata: { reason: 'INVALID_GUEST_PASSWORD' },
      });
      throw new UnauthorizedException('Invalid password');
    }

    const roomAccessToken = this.jwtService.sign(
      {
        purpose: ROOM_GUEST_TOKEN_PURPOSE,
        userId: user.userId,
        folderId: folder.id,
        folderName: folder.name,
        role: 'VIEWER',
        pwdVersion: computePasswordVersion(folder.passwordHash),
      },
      { expiresIn: ROOM_GUEST_JWT_TTL_SECONDS },
    );

    await this.activitiesService.recordActivity(trackableFolder, {
      action: 'GUEST_UNLOCKED',
      actorUserId: user.userId,
      actorEmail: user.email,
      ipAddress,
      metadata: { role: 'VIEWER' },
    });

    return {
      roomAccessToken,
      role: 'VIEWER',
      expiresInSeconds: ROOM_GUEST_JWT_TTL_SECONDS,
    };
  }

  async getRoomDetails(
    access: RoomAccessContext,
    actor: AuthenticatedUser,
    ipAddress: string | null = null,
  ): Promise<RoomDetailsResult> {
    const folder = access.folder;

    const [files, members, usageRows] = await Promise.all([
      this.fileRepository.find({
        where: { folderId: folder.id, deletedAt: IsNull() },
        relations: { uploadedByUser: true },
        order: { createdAt: 'ASC', originalName: 'ASC' },
      }),
      access.accessType === 'guest'
        ? Promise.resolve([])
        : this.folderMemberRepository.find({
            where: { folderId: folder.id },
            relations: { user: true },
            order: { createdAt: 'ASC' },
          }),
      // Total non-purged storage includes trashed files so restoring cannot bypass the 100 MB cap
      this.dataSource.query(
        `SELECT COALESCE(SUM("size_bytes"), 0)::bigint AS used_storage_bytes
         FROM "files"
         WHERE "folder_id" = $1`,
        [folder.id],
      ) as Promise<Array<{ used_storage_bytes: number | string }>>,
    ]);

    const usedStorageBytes = Number(usageRows[0]?.used_storage_bytes ?? 0);

    await this.activitiesService.recordActivity(toTrackableFolderRef(folder), {
      action: 'ROOM_VIEWED',
      actorUserId: actor.userId,
      actorEmail: actor.email,
      ipAddress,
      metadata: {
        role: access.role,
        accessType: access.accessType,
      },
    });

    const fileItems = await Promise.all(
      files.map(async (file) => {
        let thumbnailUrl: string | null = null;
        if (file.scanStatus === 'VERIFIED' && file.previewKey) {
          try {
            thumbnailUrl = await this.storageProvider.getPreviewUrl(
              file.previewKey,
              'image/webp',
              PREVIEW_URL_EXPIRES_IN_SECONDS,
            );
          } catch {
            thumbnailUrl = null;
          }
        }
        return toRoomFileItem(file, undefined, thumbnailUrl);
      }),
    );

    return {
      id: folder.id,
      name: folder.name,
      description: folder.description ?? '',
      isSearchable: folder.isSearchable,
      trackActivity: Boolean(folder.trackActivity),
      role: access.role,
      accessType: access.accessType,
      owner: toUserProfile(folder.owner),
      createdAt: new Date(folder.createdAt).toISOString(),
      updatedAt: new Date(folder.updatedAt ?? folder.createdAt).toISOString(),
      usedStorageBytes,
      maxStorageBytes: MAX_ROOM_STORAGE_BYTES,
      fileCount: files.length,
      maxFileCount: MAX_ACTIVE_FILES_PER_ROOM,
      members: members.map(toMemberItem),
      files: fileItems,
    };
  }

  async listRoomActivities(
    access: RoomAccessContext,
  ): Promise<FolderActivitiesResult> {
    return this.activitiesService.listFolderActivities(access.folder);
  }

  async updateRoomSettings(
    access: RoomAccessContext,
    dto: UpdateFolderDto,
  ): Promise<UpdateRoomResult> {
    if (
      dto.description === undefined &&
      dto.isSearchable === undefined &&
      dto.password === undefined
    ) {
      throw new BadRequestException(
        'At least one of description, isSearchable, or password must be provided',
      );
    }

    const folder = access.folder;
    const nextSearchable = dto.isSearchable ?? folder.isSearchable;

    if (!nextSearchable) {
      if (dto.password !== undefined) {
        throw new BadRequestException(
          'Guest password can only be set when the room is searchable',
        );
      }
      folder.isSearchable = false;
      folder.passwordHash = null;
    } else {
      if (dto.password !== undefined) {
        folder.passwordHash = await bcrypt.hash(dto.password, BCRYPT_COST);
      } else if (!folder.passwordHash) {
        throw new BadRequestException(
          `Guest password of at least ${MIN_GUEST_PASSWORD_LENGTH} characters is required when enabling searchable access`,
        );
      }
      folder.isSearchable = true;
    }

    if (dto.description !== undefined) {
      folder.description = dto.description;
    }

    const saved = await this.folderRepository.save(folder);

    return {
      id: saved.id,
      name: saved.name,
      description: saved.description,
      isSearchable: saved.isSearchable,
      trackActivity: Boolean(saved.trackActivity),
      updatedAt: new Date(saved.updatedAt ?? new Date()).toISOString(),
    };
  }

  async deleteRoom(
    access: RoomAccessContext,
    actor: AuthenticatedUser,
    permanent: boolean,
    ipAddress: string | null = null,
  ): Promise<DeleteRoomResult> {
    const folder = access.folder;

    if (permanent) {
      const roomFiles = await this.fileRepository.find({
        where: { folderId: folder.id },
        select: ['id', 'storageKey', 'previewKey'],
      });
      const storageKeys = collectFileStorageKeys(roomFiles);
      if (storageKeys.length > 0) {
        await this.storageProvider.deleteObjects(storageKeys);
      }

      await this.folderRepository.delete({ id: folder.id });

      return {
        deleted: true,
        permanent: true,
        id: folder.id,
        name: folder.name,
        deletedFiles: roomFiles.length,
      };
    }

    if (folder.deletedAt) {
      throw new NotFoundException('Room not found');
    }

    const now = new Date();
    const purgeAfter = computePurgeAfter(now, this.getTrashRetentionMinutes());
    folder.deletedAt = now;
    folder.purgeAfter = purgeAfter;
    await this.folderRepository.save(folder);

    emitSecurityEvent(FoldersService.name, {
      event: 'ROOM_TRASHED',
      reason: 'OWNER_MOVED_ROOM_TO_TRASH',
      folderId: folder.id,
      folderName: folder.name,
      userId: actor.userId,
      actorEmail: actor.email,
      ipAddress,
      purgeAfter: purgeAfter.toISOString(),
    });

    try {
      await this.activitiesService.recordActivity(
        toTrackableFolderRef(folder),
        {
          action: 'ROOM_TRASHED',
          actorUserId: actor.userId,
          actorEmail: actor.email,
          ipAddress,
          metadata: { purgeAfter: purgeAfter.toISOString() },
        },
      );

      const members = await this.folderMemberRepository.find({
        where: { folderId: folder.id },
        select: ['email'],
      });
      if (members.length > 0) {
        await this.notificationsService.createManyNotifications(
          members.map((member) => ({
            recipientEmail: member.email,
            folderId: folder.id,
            folderName: folder.name,
            type: 'ROOM_TRASHED',
            title: `Room "${folder.name}" moved to Trash`,
            message: `${actor.email} moved "${folder.name}" to Trash. It will be permanently purged unless restored.`,
          })),
        );
      }
    } catch (sideEffectError) {
      this.logger.error(
        `Post-trash activity/notification write failed for room ${folder.id}: ${
          sideEffectError instanceof Error
            ? sideEffectError.message
            : String(sideEffectError)
        }`,
      );
    }

    return {
      deleted: true,
      permanent: false,
      id: folder.id,
      name: folder.name,
      deletedAt: now.toISOString(),
      purgeAfter: purgeAfter.toISOString(),
    };
  }

  async restoreRoom(
    access: RoomAccessContext,
    actor: AuthenticatedUser,
    ipAddress: string | null = null,
  ): Promise<RestoreRoomResult> {
    const folder = access.folder;

    if (!folder.deletedAt) {
      throw new BadRequestException('Room is not in Trash');
    }
    if (folder.purgeAfter && folder.purgeAfter.getTime() <= Date.now()) {
      throw new GoneException(
        'Room retention window has expired and it can no longer be restored',
      );
    }

    folder.deletedAt = null;
    folder.purgeAfter = null;
    await this.folderRepository.save(folder);

    try {
      await this.activitiesService.recordActivity(
        toTrackableFolderRef(folder),
        {
          action: 'ROOM_RESTORED',
          actorUserId: actor.userId,
          actorEmail: actor.email,
          ipAddress,
          metadata: {},
        },
      );
    } catch (sideEffectError) {
      this.logger.error(
        `Post-restore activity write failed for room ${folder.id}: ${
          sideEffectError instanceof Error
            ? sideEffectError.message
            : String(sideEffectError)
        }`,
      );
    }

    return {
      restored: true,
      id: folder.id,
      name: folder.name,
    };
  }

  async inviteMember(
    access: RoomAccessContext,
    actor: AuthenticatedUser,
    dto: InviteMemberDto,
    ipAddress: string | null = null,
  ): Promise<RoomMemberItem> {
    const email = dto.email.trim().toLowerCase();
    const role: MemberRole = dto.role ?? 'VIEWER';

    if (email === access.folder.owner.email.toLowerCase()) {
      throw new BadRequestException('Room owner is already a member');
    }

    const existingUser = await this.usersService.findByEmail(email);

    const entity = this.folderMemberRepository.create({
      folderId: access.folder.id,
      email,
      userId: existingUser?.id ?? null,
      role,
      invitedByUserId: actor.userId,
    });

    try {
      const saved = await this.folderMemberRepository.save(entity);
      saved.user = existingUser;

      await this.notificationsService.createNotification({
        recipientEmail: email,
        folderId: access.folder.id,
        folderName: access.folder.name,
        type: 'ROOM_INVITE',
        title: `Invited to ${access.folder.name}`,
        message: `${actor.email} invited you to ${access.folder.name} as ${role}.`,
      });

      await this.activitiesService.recordActivity(
        toTrackableFolderRef(access.folder),
        {
          action: 'MEMBER_INVITED',
          actorUserId: actor.userId,
          actorEmail: actor.email,
          ipAddress,
          metadata: { targetEmail: email, role },
        },
      );

      return toMemberItem(saved);
    } catch (error) {
      if (getPgErrorCode(error) === PG_UNIQUE_VIOLATION) {
        throw new ConflictException('User is already invited to this room');
      }
      throw error;
    }
  }

  async updateMemberRole(
    access: RoomAccessContext,
    actor: AuthenticatedUser,
    memberId: string,
    dto: UpdateMemberRoleDto,
    ipAddress: string | null = null,
  ): Promise<RoomMemberItem> {
    const member = await this.folderMemberRepository.findOne({
      where: { id: memberId, folderId: access.folder.id },
      relations: { user: true },
    });
    if (!member) {
      throw new NotFoundException('Member not found in this room');
    }

    const previousRole = member.role;
    member.role = dto.role;
    const saved = await this.folderMemberRepository.save(member);

    if (previousRole !== dto.role) {
      await this.notificationsService.createNotification({
        recipientEmail: member.email,
        folderId: access.folder.id,
        folderName: access.folder.name,
        type: 'ROLE_CHANGED',
        title: `Role updated in ${access.folder.name}`,
        message: `Your role in ${access.folder.name} changed from ${previousRole} to ${dto.role}.`,
      });

      await this.activitiesService.recordActivity(
        toTrackableFolderRef(access.folder),
        {
          action: 'MEMBER_ROLE_CHANGED',
          actorUserId: actor.userId,
          actorEmail: actor.email,
          ipAddress,
          metadata: {
            targetEmail: member.email,
            previousRole,
            newRole: dto.role,
          },
        },
      );
    }

    return toMemberItem(saved);
  }

  async removeMember(
    access: RoomAccessContext,
    actor: AuthenticatedUser,
    memberId: string,
    ipAddress: string | null = null,
  ): Promise<{ removed: true; memberId: string }> {
    const existing = await this.folderMemberRepository.findOne({
      where: { id: memberId, folderId: access.folder.id },
    });
    if (!existing) {
      throw new NotFoundException('Member not found in this room');
    }

    await this.folderMemberRepository.delete({
      id: memberId,
      folderId: access.folder.id,
    });

    await this.activitiesService.recordActivity(
      toTrackableFolderRef(access.folder),
      {
        action: 'MEMBER_REMOVED',
        actorUserId: actor.userId,
        actorEmail: actor.email,
        ipAddress,
        metadata: {
          targetEmail: existing.email,
          previousRole: existing.role,
        },
      },
    );

    return { removed: true, memberId };
  }

  async leaveRoom(
    access: RoomAccessContext,
    actor: AuthenticatedUser,
    ipAddress: string | null = null,
  ): Promise<{ left: true }> {
    if (access.accessType === 'owner') {
      throw new BadRequestException('Room owner cannot leave their own room');
    }
    if (access.accessType !== 'member' || !access.memberId) {
      throw new ForbiddenException('Only invited members can leave a room');
    }

    await this.folderMemberRepository.delete({
      id: access.memberId,
      folderId: access.folder.id,
    });

    await this.activitiesService.recordActivity(
      toTrackableFolderRef(access.folder),
      {
        action: 'MEMBER_LEFT',
        actorUserId: actor.userId,
        actorEmail: actor.email,
        ipAddress,
        metadata: { role: access.role },
      },
    );

    return { left: true };
  }

  private async loadFolderAggregates(folderIds: string[]): Promise<{
    fileStatsByFolder: Map<
      string,
      {
        activeFileCount: number;
        totalFileCount: number;
        usedStorageBytes: number;
      }
    >;
    memberCountByFolder: Map<string, number>;
  }> {
    const fileStatsByFolder = new Map<
      string,
      {
        activeFileCount: number;
        totalFileCount: number;
        usedStorageBytes: number;
      }
    >();
    const memberCountByFolder = new Map<string, number>();

    if (folderIds.length === 0) {
      return { fileStatsByFolder, memberCountByFolder };
    }

    const fileRows = (await this.dataSource.query(
      `SELECT "folder_id",
              COUNT(*) FILTER (WHERE "deleted_at" IS NULL)::int AS active_file_count,
              COUNT(*)::int AS total_file_count,
              COALESCE(SUM("size_bytes"), 0)::bigint AS used_storage_bytes
       FROM "files"
       WHERE "folder_id" = ANY($1)
       GROUP BY "folder_id"`,
      [folderIds],
    )) as Array<{
      folder_id: string;
      active_file_count: number | string;
      total_file_count: number | string;
      used_storage_bytes: number | string;
    }>;

    for (const row of fileRows) {
      fileStatsByFolder.set(row.folder_id, {
        activeFileCount: Number(row.active_file_count),
        totalFileCount: Number(row.total_file_count),
        usedStorageBytes: Number(row.used_storage_bytes),
      });
    }

    const memberRows = (await this.dataSource.query(
      `SELECT "folder_id", COUNT(*)::int AS member_count
       FROM "folder_members"
       WHERE "folder_id" = ANY($1)
       GROUP BY "folder_id"`,
      [folderIds],
    )) as Array<{
      folder_id: string;
      member_count: number | string;
    }>;

    for (const row of memberRows) {
      memberCountByFolder.set(row.folder_id, Number(row.member_count));
    }

    return { fileStatsByFolder, memberCountByFolder };
  }
}

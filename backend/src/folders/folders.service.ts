import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { isEmail } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { DataSource, In, Repository } from 'typeorm';
import {
  BCRYPT_COST,
  MAX_ACTIVE_FILES_PER_ROOM,
  MAX_ROOM_STORAGE_BYTES,
  MEMBER_ROLES,
  MIN_GUEST_PASSWORD_LENGTH,
  MemberRole,
  ROOM_GUEST_JWT_TTL_SECONDS,
  ROOM_GUEST_TOKEN_PURPOSE,
  RoomRole,
} from '../common/constants';
import {
  sanitizeOriginalName,
  toSafeStorageSlug,
} from '../common/filename.sanitizer';
import {
  RoomAccessContext,
  RoomAccessType,
} from '../common/guards/room-access.guard';
import { AuthenticatedUser } from '../common/guards/user-jwt.guard';
import {
  assertRoomQuota,
  validateUploadFiles,
} from '../common/storage-quota.util';
import { FileEntity } from '../database/entities/file.entity';
import { FolderMemberEntity } from '../database/entities/folder-member.entity';
import { FolderEntity } from '../database/entities/folder.entity';
import { UserEntity } from '../database/entities/user.entity';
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

export interface DashboardRoomsResult {
  owned: DashboardRoomSummary[];
  sharedWithMe: DashboardRoomSummary[];
}

export interface CreateFolderResult {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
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
    }
  | {
      exists: true;
      access: 'guest';
      requiresPassword: true;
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

export interface RoomFileItem {
  id: string;
  originalName: string;
  description: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: UserProfile;
  createdAt: string;
  updatedAt: string;
}

export interface RoomDetailsResult {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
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

function toFileItem(file: FileEntity): RoomFileItem {
  return {
    id: file.id,
    originalName: file.originalName,
    description: file.description ?? '',
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    uploadedBy: file.uploadedByUser
      ? toUserProfile(file.uploadedByUser)
      : {
          id: file.uploadedByUserId,
          email: '',
          displayName: 'Unknown',
          avatarUrl: null,
        },
    createdAt: new Date(file.createdAt).toISOString(),
    updatedAt: new Date(file.updatedAt ?? file.createdAt).toISOString(),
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
  ) {}

  async listDashboardRooms(
    user: AuthenticatedUser,
  ): Promise<DashboardRoomsResult> {
    const normalizedEmail = user.email.trim().toLowerCase();

    const ownedFolders = await this.folderRepository.find({
      where: { ownerId: user.userId },
      relations: { owner: true },
      order: { createdAt: 'DESC' },
    });

    const memberships = await this.folderMemberRepository
      .createQueryBuilder('member')
      .innerJoinAndSelect('member.folder', 'folder')
      .innerJoinAndSelect('folder.owner', 'owner')
      .where('(member.userId = :userId OR member.email = :email)', {
        userId: user.userId,
        email: normalizedEmail,
      })
      .andWhere('folder.ownerId != :userId', { userId: user.userId })
      .orderBy('member.createdAt', 'DESC')
      .getMany();

    const allFolderIds = Array.from(
      new Set([
        ...ownedFolders.map((folder) => folder.id),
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
        fileCount: 0,
        usedStorageBytes: 0,
      };
      return {
        id: folder.id,
        name: folder.name,
        description: folder.description ?? '',
        isSearchable: folder.isSearchable,
        role,
        owner: toUserProfile(folder.owner),
        fileCount: stats.fileCount,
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
    };
  }

  async createFolder(
    user: AuthenticatedUser,
    dto: CreateFolderDto,
    files: Express.Multer.File[] | undefined,
  ): Promise<CreateFolderResult> {
    const validatedFiles = validateUploadFiles(files, { minFiles: 0 });
    assertRoomQuota({
      currentFileCount: 0,
      currentUsedBytes: 0,
      incomingFiles: validatedFiles,
    });

    const isSearchable = Boolean(dto.isSearchable);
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
    const preparedFiles: Array<{
      id: string;
      originalName: string;
      storageKey: string;
      mimeType: string;
      sizeBytes: number;
    }> = [];

    try {
      for (const file of validatedFiles) {
        const fileId = randomUUID();
        const originalName = sanitizeOriginalName(file.originalname);
        const safeSlug = toSafeStorageSlug(originalName);
        const storageKey = `rooms/${folderId}/${fileId}-${safeSlug}`;
        const mimeType = (file.mimetype || 'application/octet-stream').slice(
          0,
          120,
        );

        await this.storageProvider.upload(storageKey, file.buffer, mimeType);
        uploadedKeys.push(storageKey);

        preparedFiles.push({
          id: fileId,
          originalName,
          storageKey,
          mimeType,
          sizeBytes: file.size,
        });
      }

      const savedFolder = await this.dataSource.transaction(async (manager) => {
        const folder = manager.create(FolderEntity, {
          id: folderId,
          name: dto.name,
          description: dto.description ?? '',
          ownerId: user.userId,
          isSearchable,
          passwordHash,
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
            }),
          );
          await manager.save(FileEntity, fileEntities);
        }

        return persistedFolder;
      });

      const usedStorageBytes = preparedFiles.reduce(
        (sum, item) => sum + item.sizeBytes,
        0,
      );

      return {
        id: savedFolder.id,
        name: savedFolder.name,
        description: savedFolder.description,
        isSearchable: savedFolder.isSearchable,
        role: 'OWNER',
        fileCount: preparedFiles.length,
        usedStorageBytes,
        maxStorageBytes: MAX_ROOM_STORAGE_BYTES,
        memberCount: initialMembers.length,
        createdAt: new Date(savedFolder.createdAt).toISOString(),
      };
    } catch (error) {
      if (uploadedKeys.length > 0) {
        try {
          await this.storageProvider.deleteObjects(uploadedKeys);
        } catch {
          // Preserve original failure after best-effort rollback
        }
      }

      if (getPgErrorCode(error) === PG_UNIQUE_VIOLATION) {
        throw new ConflictException('Room name is already in use');
      }

      throw error;
    }
  }

  async checkFolderExists(
    user: AuthenticatedUser,
    name: string,
  ): Promise<FolderExistsResult> {
    const folder = await this.folderRepository.findOne({
      where: { name },
      select: ['id', 'name', 'ownerId', 'isSearchable'],
    });
    if (!folder) {
      throw new NotFoundException('Room not found');
    }

    if (folder.ownerId === user.userId) {
      return {
        exists: true,
        access: 'member',
        requiresPassword: false,
        role: 'OWNER',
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
      };
    }

    if (folder.isSearchable) {
      return {
        exists: true,
        access: 'guest',
        requiresPassword: true,
      };
    }

    throw new NotFoundException('Room not found');
  }

  async verifyFolderPassword(
    user: AuthenticatedUser,
    name: string,
    password: string,
  ): Promise<VerifyFolderResult> {
    const folder = await this.folderRepository.findOne({
      where: { name },
      select: ['id', 'name', 'isSearchable', 'passwordHash'],
    });
    if (!folder || !folder.isSearchable || !folder.passwordHash) {
      throw new NotFoundException('Room not found');
    }

    const passwordMatch = await bcrypt.compare(password, folder.passwordHash);
    if (!passwordMatch) {
      throw new UnauthorizedException('Invalid password');
    }

    const roomAccessToken = this.jwtService.sign(
      {
        purpose: ROOM_GUEST_TOKEN_PURPOSE,
        userId: user.userId,
        folderId: folder.id,
        folderName: folder.name,
        role: 'VIEWER',
      },
      { expiresIn: ROOM_GUEST_JWT_TTL_SECONDS },
    );

    return {
      roomAccessToken,
      role: 'VIEWER',
      expiresInSeconds: ROOM_GUEST_JWT_TTL_SECONDS,
    };
  }

  async getRoomDetails(access: RoomAccessContext): Promise<RoomDetailsResult> {
    const folder = access.folder;

    const files = await this.fileRepository.find({
      where: { folderId: folder.id },
      relations: { uploadedByUser: true },
      order: { createdAt: 'ASC', originalName: 'ASC' },
    });

    const members =
      access.accessType === 'guest'
        ? []
        : await this.folderMemberRepository.find({
            where: { folderId: folder.id },
            relations: { user: true },
            order: { createdAt: 'ASC' },
          });

    const usedStorageBytes = files.reduce(
      (sum, file) => sum + file.sizeBytes,
      0,
    );

    return {
      id: folder.id,
      name: folder.name,
      description: folder.description ?? '',
      isSearchable: folder.isSearchable,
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
      files: files.map(toFileItem),
    };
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
      updatedAt: new Date(saved.updatedAt ?? new Date()).toISOString(),
    };
  }

  async inviteMember(
    access: RoomAccessContext,
    actorUserId: string,
    dto: InviteMemberDto,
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
      invitedByUserId: actorUserId,
    });

    try {
      const saved = await this.folderMemberRepository.save(entity);
      saved.user = existingUser;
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
    memberId: string,
    dto: UpdateMemberRoleDto,
  ): Promise<RoomMemberItem> {
    const member = await this.folderMemberRepository.findOne({
      where: { id: memberId, folderId: access.folder.id },
      relations: { user: true },
    });
    if (!member) {
      throw new NotFoundException('Member not found in this room');
    }

    member.role = dto.role;
    const saved = await this.folderMemberRepository.save(member);
    return toMemberItem(saved);
  }

  async removeMember(
    access: RoomAccessContext,
    memberId: string,
  ): Promise<{ removed: true; memberId: string }> {
    const result = await this.folderMemberRepository.delete({
      id: memberId,
      folderId: access.folder.id,
    });
    if (!result.affected || result.affected === 0) {
      throw new NotFoundException('Member not found in this room');
    }
    return { removed: true, memberId };
  }

  async leaveRoom(access: RoomAccessContext): Promise<{ left: true }> {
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
    return { left: true };
  }

  private async loadFolderAggregates(folderIds: string[]): Promise<{
    fileStatsByFolder: Map<string, { fileCount: number; usedStorageBytes: number }>;
    memberCountByFolder: Map<string, number>;
  }> {
    const fileStatsByFolder = new Map<
      string,
      { fileCount: number; usedStorageBytes: number }
    >();
    const memberCountByFolder = new Map<string, number>();

    if (folderIds.length === 0) {
      return { fileStatsByFolder, memberCountByFolder };
    }

    const fileRows = (await this.dataSource.query(
      `SELECT "folder_id",
              COUNT(*)::int AS file_count,
              COALESCE(SUM("size_bytes"), 0)::bigint AS used_storage_bytes
       FROM "files"
       WHERE "folder_id" = ANY($1)
       GROUP BY "folder_id"`,
      [folderIds],
    )) as Array<{
      folder_id: string;
      file_count: number | string;
      used_storage_bytes: number | string;
    }>;

    for (const row of fileRows) {
      fileStatsByFolder.set(row.folder_id, {
        fileCount: Number(row.file_count),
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

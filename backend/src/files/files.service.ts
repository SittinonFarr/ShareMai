import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { DataSource, Repository } from 'typeorm';
import {
  DOWNLOAD_URL_EXPIRES_IN_SECONDS,
  LOCAL_DOWNLOAD_TOKEN_PURPOSE,
  MAX_ACTIVE_FILES_PER_ROOM,
  MAX_ROOM_STORAGE_BYTES,
} from '../common/constants';
import {
  buildAttachmentContentDisposition,
  sanitizeOriginalName,
  toSafeStorageSlug,
} from '../common/filename.sanitizer';
import { AuthenticatedUser } from '../common/guards/user-jwt.guard';
import {
  assertRoomQuota,
  validateUploadFiles,
} from '../common/storage-quota.util';
import { EnvConfig } from '../config/env.validation';
import { FileEntity } from '../database/entities/file.entity';
import { UserEntity } from '../database/entities/user.entity';
import { RoomFileItem } from '../folders/folders.service';
import { resolveSafeLocalPath } from '../storage/local-path.util';
import {
  STORAGE_PROVIDER,
  StorageProvider,
} from '../storage/storage.interface';
import { UserProfile, toUserProfile } from '../users/users.service';
import { UpdateFileDto } from './dto/update-file.dto';

export interface DownloadUrlResult {
  downloadUrl: string;
  expiresInSeconds: number;
}

export interface LocalDownloadFile {
  filePath: string;
  contentDisposition: string;
  sizeBytes: number;
}

export interface UploadRoomFilesResult {
  files: RoomFileItem[];
  fileCount: number;
  maxFileCount: number;
  usedStorageBytes: number;
  maxStorageBytes: number;
}

interface LocalDownloadTokenPayload {
  storageKey?: unknown;
  originalName?: unknown;
  purpose?: unknown;
}

interface RoomUsageRow {
  file_count: number | string;
  used_storage_bytes: number | string;
}

function toRoomFileItem(file: FileEntity, fallbackUser?: UserProfile): RoomFileItem {
  const uploadedBy: UserProfile = file.uploadedByUser
    ? toUserProfile(file.uploadedByUser)
    : fallbackUser ?? {
        id: file.uploadedByUserId,
        email: '',
        displayName: 'Unknown',
        avatarUrl: null,
      };

  return {
    id: file.id,
    originalName: file.originalName,
    description: file.description ?? '',
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    uploadedBy,
    createdAt: new Date(file.createdAt ?? new Date()).toISOString(),
    updatedAt: new Date(file.updatedAt ?? file.createdAt ?? new Date()).toISOString(),
  };
}

@Injectable()
export class FilesService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(FileEntity)
    private readonly fileRepository: Repository<FileEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    @Inject(STORAGE_PROVIDER)
    private readonly storageProvider: StorageProvider,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<EnvConfig, true>,
  ) {}

  async uploadRoomFiles(
    folderId: string,
    user: AuthenticatedUser,
    files: Express.Multer.File[] | undefined,
  ): Promise<UploadRoomFilesResult> {
    const validatedFiles = validateUploadFiles(files, { minFiles: 1 });

    // Pre-flight quota check BEFORE writing any objects to storage
    const initialUsage = await this.getRoomUsage(this.dataSource, folderId);
    assertRoomQuota({
      currentFileCount: initialUsage.fileCount,
      currentUsedBytes: initialUsage.usedStorageBytes,
      incomingFiles: validatedFiles,
    });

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

      const { savedFiles, totalFileCount, totalUsedStorageBytes } =
        await this.dataSource.transaction(async (manager) => {
          // Serialize concurrent uploads to the same room so quota caps cannot race
          const lockedRows = (await manager.query(
            'SELECT "id" FROM "folders" WHERE "id" = $1 FOR UPDATE',
            [folderId],
          )) as Array<{ id: string }>;
          if (lockedRows.length === 0) {
            throw new NotFoundException('Room not found');
          }

          const currentUsage = await this.getRoomUsage(manager, folderId);
          assertRoomQuota({
            currentFileCount: currentUsage.fileCount,
            currentUsedBytes: currentUsage.usedStorageBytes,
            incomingFiles: validatedFiles,
          });

          const entities = preparedFiles.map((item) =>
            manager.create(FileEntity, {
              id: item.id,
              folderId,
              uploadedByUserId: user.userId,
              originalName: item.originalName,
              description: '',
              storageKey: item.storageKey,
              mimeType: item.mimeType,
              sizeBytes: item.sizeBytes,
            }),
          );
          const persisted = await manager.save(FileEntity, entities);

          const addedBytes = preparedFiles.reduce(
            (sum, item) => sum + item.sizeBytes,
            0,
          );

          return {
            savedFiles: persisted,
            totalFileCount: currentUsage.fileCount + preparedFiles.length,
            totalUsedStorageBytes: currentUsage.usedStorageBytes + addedBytes,
          };
        });

      const uploader = await this.userRepository.findOne({
        where: { id: user.userId },
      });
      const uploaderProfile: UserProfile = uploader
        ? toUserProfile(uploader)
        : {
            id: user.userId,
            email: user.email,
            displayName: user.email.split('@')[0] || 'User',
            avatarUrl: null,
          };

      return {
        files: savedFiles.map((entity) =>
          toRoomFileItem(entity, uploaderProfile),
        ),
        fileCount: totalFileCount,
        maxFileCount: MAX_ACTIVE_FILES_PER_ROOM,
        usedStorageBytes: totalUsedStorageBytes,
        maxStorageBytes: MAX_ROOM_STORAGE_BYTES,
      };
    } catch (error) {
      if (uploadedKeys.length > 0) {
        try {
          await this.storageProvider.deleteObjects(uploadedKeys);
        } catch {
          // Preserve original failure after best-effort rollback
        }
      }
      throw error;
    }
  }

  async updateFileMetadata(
    folderId: string,
    fileId: string,
    dto: UpdateFileDto,
  ): Promise<RoomFileItem> {
    if (dto.originalName === undefined && dto.description === undefined) {
      throw new BadRequestException(
        'At least one of originalName or description must be provided',
      );
    }

    const file = await this.fileRepository.findOne({
      where: { id: fileId, folderId },
      relations: { uploadedByUser: true },
    });
    if (!file) {
      throw new NotFoundException('File not found in this room');
    }

    if (dto.originalName !== undefined) {
      file.originalName = sanitizeOriginalName(dto.originalName);
    }
    if (dto.description !== undefined) {
      file.description = dto.description;
    }

    const saved = await this.fileRepository.save(file);
    saved.uploadedByUser = file.uploadedByUser;
    return toRoomFileItem(saved);
  }

  async createDownloadUrl(
    folderId: string,
    fileId: string,
  ): Promise<DownloadUrlResult> {
    const file = await this.fileRepository.findOne({
      where: { id: fileId, folderId },
    });

    if (!file) {
      throw new NotFoundException('File not found');
    }

    const downloadUrl = await this.storageProvider.getDownloadUrl(
      file.storageKey,
      file.originalName,
      DOWNLOAD_URL_EXPIRES_IN_SECONDS,
    );

    return {
      downloadUrl,
      expiresInSeconds: DOWNLOAD_URL_EXPIRES_IN_SECONDS,
    };
  }

  async resolveLocalDownload(
    token: string | undefined,
  ): Promise<LocalDownloadFile> {
    const driver = this.configService.get('STORAGE_DRIVER', { infer: true });
    if (driver !== 'local') {
      throw new NotFoundException('Local download endpoint is not enabled');
    }

    if (typeof token !== 'string' || !token.trim()) {
      throw new UnauthorizedException('Missing download token');
    }

    let payload: LocalDownloadTokenPayload;
    try {
      payload = this.jwtService.verify<LocalDownloadTokenPayload>(token.trim());
    } catch {
      throw new UnauthorizedException('Invalid or expired download token');
    }

    if (
      payload.purpose !== LOCAL_DOWNLOAD_TOKEN_PURPOSE ||
      typeof payload.storageKey !== 'string' ||
      !payload.storageKey ||
      typeof payload.originalName !== 'string' ||
      !payload.originalName
    ) {
      throw new UnauthorizedException('Invalid download token payload');
    }

    const storageDir = this.configService.get('LOCAL_STORAGE_DIR', {
      infer: true,
    });

    let targetPath: string;
    try {
      targetPath = resolveSafeLocalPath(storageDir, payload.storageKey);
    } catch {
      throw new ForbiddenException('Invalid storage key');
    }

    let lstat: Awaited<ReturnType<typeof fs.lstat>>;
    try {
      lstat = await fs.lstat(targetPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        throw new NotFoundException('File not found');
      }
      throw err;
    }

    if (lstat.isSymbolicLink()) {
      throw new ForbiddenException('Invalid storage key');
    }

    if (!lstat.isFile()) {
      throw new NotFoundException('File not found');
    }

    const realRoot = await fs.realpath(path.resolve(storageDir));
    const realTarget = await fs.realpath(targetPath);
    if (!realTarget.startsWith(`${realRoot}${path.sep}`)) {
      throw new ForbiddenException('Invalid storage key');
    }

    return {
      filePath: realTarget,
      contentDisposition: buildAttachmentContentDisposition(
        payload.originalName,
      ),
      sizeBytes: lstat.size,
    };
  }

  private async getRoomUsage(
    executor: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
    folderId: string,
  ): Promise<{ fileCount: number; usedStorageBytes: number }> {
    const rows = (await executor.query(
      `SELECT COUNT(*)::int AS file_count,
              COALESCE(SUM("size_bytes"), 0)::bigint AS used_storage_bytes
       FROM "files"
       WHERE "folder_id" = $1`,
      [folderId],
    )) as RoomUsageRow[];

    return {
      fileCount: Number(rows[0]?.file_count ?? 0),
      usedStorageBytes: Number(rows[0]?.used_storage_bytes ?? 0),
    };
  }
}

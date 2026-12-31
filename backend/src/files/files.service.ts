import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { DataSource, IsNull, Repository } from 'typeorm';
import {
  ActivitiesService,
  TrackableFolderRef,
} from '../activities/activities.service';
import {
  DEFAULT_TRASH_RETENTION_MINUTES,
  DOWNLOAD_URL_EXPIRES_IN_SECONDS,
  LOCAL_DOWNLOAD_TOKEN_PURPOSE,
  LOCAL_PREVIEW_TOKEN_PURPOSE,
  MAX_ACTIVE_FILES_PER_ROOM,
  MAX_ROOM_STORAGE_BYTES,
  PREVIEW_URL_EXPIRES_IN_SECONDS,
  RoomRole,
  SAFE_IMAGE_MIME_TYPES,
  SAFE_INLINE_PREVIEW_MIME_TYPES,
  TEXT_PREVIEW_EXTENSIONS,
  TEXT_PREVIEW_MIME_TYPES,
} from '../common/constants';
import {
  buildAttachmentContentDisposition,
  sanitizeOriginalName,
} from '../common/filename.sanitizer';
import { AuthenticatedUser } from '../common/guards/user-jwt.guard';
import {
  RoomFileItem,
  collectFileStorageKeys,
  computePurgeAfter,
  rollbackUploadedKeys,
  toRoomFileItem,
  uploadRoomFileBatch,
} from '../common/room-file.util';
import {
  assertRoomQuota,
  validateUploadFiles,
} from '../common/storage-quota.util';
import { EnvConfig } from '../config/env.validation';
import { FileEntity } from '../database/entities/file.entity';
import { UserEntity } from '../database/entities/user.entity';
import { FileInspectionDispatcher } from '../messaging/file-inspection.dispatcher';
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

export interface LocalPreviewFile {
  filePath: string;
  contentType: string;
  sizeBytes: number;
  frontendOrigin: string;
}

export type FilePreviewResult =
  | {
      previewType: 'image';
      originalName: string;
      mimeType: string;
      sha256: string | null;
      signedPreviewUrl: string;
      thumbnailUrl: string | null;
      expiresInSeconds: number;
    }
  | {
      previewType: 'pdf';
      originalName: string;
      mimeType: string;
      sha256: string | null;
      signedPreviewUrl: string;
      expiresInSeconds: number;
    }
  | {
      previewType: 'text';
      originalName: string;
      mimeType: string;
      sha256: string | null;
      snippet: string;
    }
  | {
      previewType: 'none';
      originalName: string;
      mimeType: string;
      sha256: string | null;
    };

export interface UploadRoomFilesResult {
  files: RoomFileItem[];
  fileCount: number;
  maxFileCount: number;
  usedStorageBytes: number;
  maxStorageBytes: number;
}

export type DeleteFileResult =
  | {
      deleted: true;
      permanent: false;
      id: string;
      originalName: string;
      deletedAt: string;
      purgeAfter: string;
    }
  | {
      deleted: true;
      permanent: true;
      id: string;
      originalName: string;
    };

export interface RestoreFileResult {
  restored: true;
  id: string;
  originalName: string;
}

interface LocalDownloadTokenPayload {
  storageKey?: unknown;
  originalName?: unknown;
  purpose?: unknown;
}

interface LocalPreviewTokenPayload {
  storageKey?: unknown;
  contentType?: unknown;
  purpose?: unknown;
}

const SAFE_IMAGE_SET = new Set<string>(SAFE_IMAGE_MIME_TYPES);
const SAFE_INLINE_PREVIEW_SET = new Set<string>(SAFE_INLINE_PREVIEW_MIME_TYPES);
const TEXT_PREVIEW_EXT_SET = new Set<string>(TEXT_PREVIEW_EXTENSIONS);
const TEXT_PREVIEW_MIME_SET = new Set<string>(TEXT_PREVIEW_MIME_TYPES);

function normalizeMime(mime: string): string {
  return mime.split(';')[0]?.trim().toLowerCase() || 'application/octet-stream';
}

function assertFileVerifiedForAccess(file: FileEntity): void {
  if (file.scanStatus === 'SCANNING') {
    throw new ConflictException(
      'File is still being scanned for security. Please try again in a moment.',
    );
  }
  if (file.scanStatus === 'QUARANTINED') {
    throw new ForbiddenException(
      file.scanReason
        ? `File was quarantined: ${file.scanReason}`
        : 'File was quarantined by security inspection and cannot be accessed.',
    );
  }
}

interface RoomUsageRow {
  file_count: number | string;
  used_storage_bytes: number | string;
}

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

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
    private readonly activitiesService: ActivitiesService,
    private readonly fileInspectionDispatcher: FileInspectionDispatcher,
  ) {}

  async uploadRoomFiles(
    room: TrackableFolderRef,
    user: AuthenticatedUser,
    files: Express.Multer.File[] | undefined,
    ipAddress: string | null = null,
  ): Promise<UploadRoomFilesResult> {
    const folderId = room.id;
    const validatedFiles = validateUploadFiles(files, { minFiles: 1 });

    // Pre-flight quota check BEFORE writing any objects to storage
    const initialUsage = await this.getRoomUsage(this.dataSource, folderId);
    assertRoomQuota({
      currentFileCount: initialUsage.fileCount,
      currentUsedBytes: initialUsage.usedStorageBytes,
      incomingFiles: validatedFiles,
    });

    const uploadedKeys: string[] = [];
    let savedFiles: FileEntity[];
    let totalFileCount: number;
    let totalUsedStorageBytes: number;

    try {
      const preparedFiles = await uploadRoomFileBatch(
        this.storageProvider,
        folderId,
        validatedFiles,
        uploadedKeys,
      );

      const persistedResult = await this.dataSource.transaction(
        async (manager) => {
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
              scanStatus: 'SCANNING',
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
        },
      );
      savedFiles = persistedResult.savedFiles;
      totalFileCount = persistedResult.totalFileCount;
      totalUsedStorageBytes = persistedResult.totalUsedStorageBytes;
    } catch (error) {
      await rollbackUploadedKeys(this.storageProvider, uploadedKeys);
      throw error;
    }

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

    // Post-commit activity & async inspection dispatch run OUTSIDE storage rollback scope.
    try {
      for (const entity of savedFiles) {
        await this.activitiesService.recordActivity(room, {
          action: 'FILE_UPLOADED',
          actorUserId: user.userId,
          actorEmail: user.email,
          fileId: entity.id,
          ipAddress,
          metadata: {
            fileName: entity.originalName,
            sizeBytes: entity.sizeBytes,
            mimeType: entity.mimeType,
          },
        });
        await this.fileInspectionDispatcher.dispatchFileUploaded({
          fileId: entity.id,
          folderId,
          storageKey: entity.storageKey,
          originalName: entity.originalName,
          declaredMimeType: entity.mimeType,
        });
      }
    } catch (sideEffectError) {
      this.logger.error(
        `Post-commit file upload activity/inspection dispatch failed for room ${folderId}: ${
          sideEffectError instanceof Error
            ? sideEffectError.message
            : String(sideEffectError)
        }`,
      );
    }

    return {
      files: savedFiles.map((entity) =>
        toRoomFileItem(entity, uploaderProfile),
      ),
      fileCount: totalFileCount,
      maxFileCount: MAX_ACTIVE_FILES_PER_ROOM,
      usedStorageBytes: totalUsedStorageBytes,
      maxStorageBytes: MAX_ROOM_STORAGE_BYTES,
    };
  }

  async updateFileMetadata(
    room: TrackableFolderRef,
    actor: AuthenticatedUser,
    fileId: string,
    dto: UpdateFileDto,
    ipAddress: string | null = null,
  ): Promise<RoomFileItem> {
    const folderId = room.id;
    if (dto.originalName === undefined && dto.description === undefined) {
      throw new BadRequestException(
        'At least one of originalName or description must be provided',
      );
    }

    const file = await this.fileRepository.findOne({
      where: { id: fileId, folderId, deletedAt: IsNull() },
      relations: { uploadedByUser: true },
    });
    if (!file) {
      throw new NotFoundException('File not found in this room');
    }

    const previousName = file.originalName;
    if (dto.originalName !== undefined) {
      file.originalName = sanitizeOriginalName(dto.originalName);
    }
    if (dto.description !== undefined) {
      file.description = dto.description;
    }

    const saved = await this.fileRepository.save(file);
    saved.uploadedByUser = file.uploadedByUser;

    await this.activitiesService.recordActivity(room, {
      action: 'FILE_UPDATED',
      actorUserId: actor.userId,
      actorEmail: actor.email,
      fileId: saved.id,
      ipAddress,
      metadata: {
        previousName,
        originalName: saved.originalName,
        descriptionUpdated: dto.description !== undefined,
      },
    });

    return toRoomFileItem(saved);
  }

  async deleteFile(
    room: TrackableFolderRef,
    actor: AuthenticatedUser,
    actorRole: RoomRole,
    fileId: string,
    permanent: boolean,
    ipAddress: string | null = null,
  ): Promise<DeleteFileResult> {
    const folderId = room.id;

    if (permanent) {
      if (actorRole !== 'OWNER') {
        throw new ForbiddenException(
          'Only the room owner can permanently delete files',
        );
      }

      const file = await this.fileRepository.findOne({
        where: { id: fileId, folderId },
      });
      if (!file) {
        throw new NotFoundException('File not found in this room');
      }

      const keys = collectFileStorageKeys([file]);
      if (keys.length > 0) {
        await this.storageProvider.deleteObjects(keys);
      }

      await this.fileRepository.delete({ id: file.id, folderId });

      try {
        await this.activitiesService.recordActivity(room, {
          action: 'FILE_DELETED',
          actorUserId: actor.userId,
          actorEmail: actor.email,
          fileId: null,
          ipAddress,
          metadata: {
            fileName: file.originalName,
            sizeBytes: file.sizeBytes,
            permanent: true,
          },
        });
      } catch (sideEffectError) {
        this.logger.error(
          `Post-permanent-delete activity write failed for file ${file.id}: ${
            sideEffectError instanceof Error
              ? sideEffectError.message
              : String(sideEffectError)
          }`,
        );
      }

      return {
        deleted: true,
        permanent: true,
        id: file.id,
        originalName: file.originalName,
      };
    }

    const file = await this.fileRepository.findOne({
      where: { id: fileId, folderId, deletedAt: IsNull() },
    });
    if (!file) {
      throw new NotFoundException('File not found in this room');
    }

    const retentionMinutes =
      this.configService.get('TRASH_RETENTION_MINUTES', { infer: true }) ??
      DEFAULT_TRASH_RETENTION_MINUTES;
    const now = new Date();
    const purgeAfter = computePurgeAfter(now, retentionMinutes);

    file.deletedAt = now;
    file.purgeAfter = purgeAfter;
    await this.fileRepository.save(file);

    try {
      await this.activitiesService.recordActivity(room, {
        action: 'FILE_DELETED',
        actorUserId: actor.userId,
        actorEmail: actor.email,
        fileId: file.id,
        ipAddress,
        metadata: {
          fileName: file.originalName,
          sizeBytes: file.sizeBytes,
          purgeAfter: purgeAfter.toISOString(),
        },
      });
    } catch (sideEffectError) {
      this.logger.error(
        `Post-delete activity write failed for file ${file.id}: ${
          sideEffectError instanceof Error
            ? sideEffectError.message
            : String(sideEffectError)
        }`,
      );
    }

    return {
      deleted: true,
      permanent: false,
      id: file.id,
      originalName: file.originalName,
      deletedAt: now.toISOString(),
      purgeAfter: purgeAfter.toISOString(),
    };
  }

  async restoreFile(
    room: TrackableFolderRef,
    actor: AuthenticatedUser,
    fileId: string,
    ipAddress: string | null = null,
  ): Promise<RestoreFileResult> {
    const folderId = room.id;

    const restoredFile = await this.dataSource.transaction(async (manager) => {
      const lockedRows = (await manager.query(
        'SELECT "id" FROM "folders" WHERE "id" = $1 AND "deleted_at" IS NULL FOR UPDATE',
        [folderId],
      )) as Array<{ id: string }>;
      if (lockedRows.length === 0) {
        throw new NotFoundException('Room not found');
      }

      const file = await manager.findOne(FileEntity, {
        where: { id: fileId, folderId },
      });
      if (!file) {
        throw new NotFoundException('File not found in this room');
      }
      if (!file.deletedAt) {
        throw new BadRequestException('File is not in Trash');
      }
      if (file.purgeAfter && file.purgeAfter.getTime() <= Date.now()) {
        throw new GoneException(
          'File retention window has expired and it can no longer be restored',
        );
      }

      const usage = await this.getRoomUsage(manager, folderId);
      if (usage.fileCount >= MAX_ACTIVE_FILES_PER_ROOM) {
        throw new PayloadTooLargeException(
          `Room already has the maximum of ${MAX_ACTIVE_FILES_PER_ROOM} active files`,
        );
      }

      file.deletedAt = null;
      file.purgeAfter = null;
      return manager.save(FileEntity, file);
    });

    try {
      await this.activitiesService.recordActivity(room, {
        action: 'FILE_RESTORED',
        actorUserId: actor.userId,
        actorEmail: actor.email,
        fileId: restoredFile.id,
        ipAddress,
        metadata: { fileName: restoredFile.originalName },
      });
    } catch (sideEffectError) {
      this.logger.error(
        `Post-restore activity write failed for file ${restoredFile.id}: ${
          sideEffectError instanceof Error
            ? sideEffectError.message
            : String(sideEffectError)
        }`,
      );
    }

    return {
      restored: true,
      id: restoredFile.id,
      originalName: restoredFile.originalName,
    };
  }

  async createDownloadUrl(
    room: TrackableFolderRef,
    actor: AuthenticatedUser,
    fileId: string,
    ipAddress: string | null = null,
  ): Promise<DownloadUrlResult> {
    const folderId = room.id;
    const file = await this.fileRepository.findOne({
      where: { id: fileId, folderId, deletedAt: IsNull() },
    });

    if (!file) {
      throw new NotFoundException('File not found');
    }

    assertFileVerifiedForAccess(file);

    if (!file.storageKey) {
      throw new NotFoundException('File content is no longer available');
    }

    const downloadUrl = await this.storageProvider.getDownloadUrl(
      file.storageKey,
      file.originalName,
      DOWNLOAD_URL_EXPIRES_IN_SECONDS,
    );

    await this.activitiesService.recordActivity(room, {
      action: 'FILE_DOWNLOADED',
      actorUserId: actor.userId,
      actorEmail: actor.email,
      fileId: file.id,
      ipAddress,
      metadata: {
        fileName: file.originalName,
        sizeBytes: file.sizeBytes,
      },
    });

    return {
      downloadUrl,
      expiresInSeconds: DOWNLOAD_URL_EXPIRES_IN_SECONDS,
    };
  }

  async getFilePreview(
    room: TrackableFolderRef,
    actor: AuthenticatedUser,
    fileId: string,
    ipAddress: string | null = null,
  ): Promise<FilePreviewResult> {
    const folderId = room.id;
    const file = await this.fileRepository.findOne({
      where: { id: fileId, folderId, deletedAt: IsNull() },
    });
    if (!file) {
      throw new NotFoundException('File not found');
    }

    assertFileVerifiedForAccess(file);

    const mime = normalizeMime(file.mimeType);
    const ext = path.extname(file.originalName.trim()).toLowerCase();
    const resolvedImageMime = resolveSafeImagePreviewMime(mime, ext);
    const isPdfPreview = mime === 'application/pdf' || ext === '.pdf';
    let result: FilePreviewResult;

    if (resolvedImageMime) {
      if (!file.storageKey) {
        throw new NotFoundException('File content is no longer available');
      }
      const [signedPreviewUrl, thumbnailUrl] = await Promise.all([
        this.storageProvider.getPreviewUrl(
          file.storageKey,
          resolvedImageMime,
          PREVIEW_URL_EXPIRES_IN_SECONDS,
        ),
        file.previewKey
          ? this.storageProvider.getPreviewUrl(
              file.previewKey,
              'image/webp',
              PREVIEW_URL_EXPIRES_IN_SECONDS,
            )
          : Promise.resolve(null),
      ]);
      result = {
        previewType: 'image',
        originalName: file.originalName,
        mimeType: resolvedImageMime,
        sha256: file.sha256 ?? null,
        signedPreviewUrl,
        thumbnailUrl,
        expiresInSeconds: PREVIEW_URL_EXPIRES_IN_SECONDS,
      };
    } else if (isPdfPreview) {
      if (!file.storageKey) {
        throw new NotFoundException('File content is no longer available');
      }
      const signedPreviewUrl = await this.storageProvider.getPreviewUrl(
        file.storageKey,
        'application/pdf',
        PREVIEW_URL_EXPIRES_IN_SECONDS,
      );
      result = {
        previewType: 'pdf',
        originalName: file.originalName,
        mimeType: 'application/pdf',
        sha256: file.sha256 ?? null,
        signedPreviewUrl,
        expiresInSeconds: PREVIEW_URL_EXPIRES_IN_SECONDS,
      };
    } else if (
      file.previewSnippet !== null ||
      TEXT_PREVIEW_EXT_SET.has(ext) ||
      TEXT_PREVIEW_MIME_SET.has(mime)
    ) {
      result = {
        previewType: 'text',
        originalName: file.originalName,
        mimeType: mime,
        sha256: file.sha256 ?? null,
        snippet: file.previewSnippet ?? '',
      };
    } else {
      result = {
        previewType: 'none',
        originalName: file.originalName,
        mimeType: mime,
        sha256: file.sha256 ?? null,
      };
    }

    await this.activitiesService.recordActivity(room, {
      action: 'FILE_PREVIEWED',
      actorUserId: actor.userId,
      actorEmail: actor.email,
      fileId: file.id,
      ipAddress,
      metadata: {
        fileName: file.originalName,
        previewType: result.previewType,
      },
    });

    return result;
  }

  async resolveLocalPreview(
    token: string | undefined,
  ): Promise<LocalPreviewFile> {
    const payload = this.verifyLocalFileToken<LocalPreviewTokenPayload>(
      token,
      'preview',
    );

    if (
      payload.purpose !== LOCAL_PREVIEW_TOKEN_PURPOSE ||
      typeof payload.storageKey !== 'string' ||
      !payload.storageKey ||
      typeof payload.contentType !== 'string' ||
      !SAFE_INLINE_PREVIEW_SET.has(payload.contentType)
    ) {
      throw new ForbiddenException('Unsafe or invalid preview token payload');
    }

    const { filePath, sizeBytes } = await this.resolveVerifiedLocalFile(
      payload.storageKey,
    );
    const frontendOrigin = (
      this.configService.get('FRONTEND_ORIGIN', { infer: true }) || ''
    ).replace(/\/+$/, '');
    return {
      filePath,
      contentType: payload.contentType,
      sizeBytes,
      frontendOrigin,
    };
  }

  async resolveLocalDownload(
    token: string | undefined,
  ): Promise<LocalDownloadFile> {
    const payload = this.verifyLocalFileToken<LocalDownloadTokenPayload>(
      token,
      'download',
    );

    if (
      payload.purpose !== LOCAL_DOWNLOAD_TOKEN_PURPOSE ||
      typeof payload.storageKey !== 'string' ||
      !payload.storageKey ||
      typeof payload.originalName !== 'string' ||
      !payload.originalName
    ) {
      throw new UnauthorizedException('Invalid download token payload');
    }

    const { filePath, sizeBytes } = await this.resolveVerifiedLocalFile(
      payload.storageKey,
    );

    return {
      filePath,
      contentDisposition: buildAttachmentContentDisposition(
        payload.originalName,
      ),
      sizeBytes,
    };
  }

  private verifyLocalFileToken<T extends object>(
    token: string | undefined,
    kind: 'download' | 'preview',
  ): T {
    const driver = this.configService.get('STORAGE_DRIVER', { infer: true });
    if (driver !== 'local') {
      throw new NotFoundException(`Local ${kind} endpoint is not enabled`);
    }

    if (typeof token !== 'string' || !token.trim()) {
      throw new UnauthorizedException(`Missing ${kind} token`);
    }

    try {
      return this.jwtService.verify<T>(token.trim());
    } catch {
      throw new UnauthorizedException(`Invalid or expired ${kind} token`);
    }
  }

  private async resolveVerifiedLocalFile(
    storageKey: string,
  ): Promise<{ filePath: string; sizeBytes: number }> {
    const storageDir = this.configService.get('LOCAL_STORAGE_DIR', {
      infer: true,
    });

    let targetPath: string;
    try {
      targetPath = resolveSafeLocalPath(storageDir, storageKey);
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
      sizeBytes: lstat.size,
    };
  }

  private async getRoomUsage(
    executor: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
    folderId: string,
  ): Promise<{ fileCount: number; usedStorageBytes: number }> {
    const rows = (await executor.query(
      `SELECT COUNT(*) FILTER (WHERE "deleted_at" IS NULL)::int AS file_count,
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

const IMAGE_PREVIEW_EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function resolveSafeImagePreviewMime(
  normalizedMime: string,
  ext: string,
): string | null {
  if (SAFE_IMAGE_SET.has(normalizedMime)) {
    return normalizedMime;
  }
  return IMAGE_PREVIEW_EXT_TO_MIME[ext] ?? null;
}

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import {
  BCRYPT_COST,
  MAX_FILE_SIZE_BYTES,
  MAX_FILES_PER_FOLDER,
} from '../common/constants';
import {
  sanitizeOriginalName,
  toSafeStorageSlug,
} from '../common/filename.sanitizer';
import { FileEntity } from '../database/entities/file.entity';
import { FolderEntity } from '../database/entities/folder.entity';
import {
  STORAGE_PROVIDER,
  StorageProvider,
} from '../storage/storage.interface';
import { CreateFolderDto } from './dto/create-folder.dto';

export interface CreateFolderResult {
  folderName: string;
  ttlMinutes: number;
  expiresAt: string;
  fileCount: number;
}

@Injectable()
export class FoldersService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(FolderEntity)
    private readonly folderRepository: Repository<FolderEntity>,
    @Inject(STORAGE_PROVIDER)
    private readonly storageProvider: StorageProvider,
  ) {}

  async createFolder(
    dto: CreateFolderDto,
    files: Express.Multer.File[],
  ): Promise<CreateFolderResult> {
    if (!files || files.length < 1 || files.length > MAX_FILES_PER_FOLDER) {
      throw new BadRequestException(
        `Must upload between 1 and ${MAX_FILES_PER_FOLDER} files`,
      );
    }

    for (const file of files) {
      if (!file.size || file.size <= 0 || file.size > MAX_FILE_SIZE_BYTES) {
        throw new BadRequestException(
          `Each file must be between 1 byte and ${MAX_FILE_SIZE_BYTES} bytes`,
        );
      }
    }

    const existing = await this.folderRepository.findOne({
      where: { name: dto.name },
      relations: { files: true },
    });

    if (existing) {
      const rows = (await this.dataSource.query(
        'SELECT ("expires_at" > NOW()) AS is_active FROM "folders" WHERE "id" = $1',
        [existing.id],
      )) as Array<{ is_active: boolean }>;

      if (rows[0]?.is_active) {
        throw new ConflictException('Folder name is already in use');
      }

      const oldKeys = (existing.files ?? []).map((f) => f.storageKey);
      if (oldKeys.length > 0) {
        await this.storageProvider.deleteObjects(oldKeys);
      }
      await this.folderRepository.delete(existing.id);
    }

    const folderId = randomUUID();
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_COST);
    const uploadedKeys: string[] = [];
    const preparedFiles: Array<{
      id: string;
      originalName: string;
      storageKey: string;
      mimeType: string;
      sizeBytes: number;
    }> = [];

    try {
      for (const file of files) {
        const fileId = randomUUID();
        const originalName = sanitizeOriginalName(file.originalname);
        const safeSlug = toSafeStorageSlug(originalName);
        const storageKey = `folders/${folderId}/${fileId}-${safeSlug}`;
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
        const expiryRows = (await manager.query(
          "SELECT NOW() + make_interval(mins => $1) AS expires_at",
          [dto.ttlMinutes],
        )) as Array<{ expires_at: Date | string }>;
        const expiresAt = new Date(expiryRows[0].expires_at);

        const folder = manager.create(FolderEntity, {
          id: folderId,
          name: dto.name,
          passwordHash,
          ttlMinutes: dto.ttlMinutes,
          expiresAt,
        });
        const persistedFolder = await manager.save(FolderEntity, folder);

        const fileEntities = preparedFiles.map((item) =>
          manager.create(FileEntity, {
            id: item.id,
            folderId: persistedFolder.id,
            originalName: item.originalName,
            storageKey: item.storageKey,
            mimeType: item.mimeType,
            sizeBytes: item.sizeBytes,
          }),
        );
        await manager.save(FileEntity, fileEntities);

        return persistedFolder;
      });

      return {
        folderName: savedFolder.name,
        ttlMinutes: savedFolder.ttlMinutes,
        expiresAt: new Date(savedFolder.expiresAt).toISOString(),
        fileCount: preparedFiles.length,
      };
    } catch (error) {
      if (uploadedKeys.length > 0) {
        try {
          await this.storageProvider.deleteObjects(uploadedKeys);
        } catch {
          // Preserve original failure after best-effort rollback
        }
      }

      const pgCode =
        (error as { code?: string; driverError?: { code?: string } })?.code ??
        (error as { driverError?: { code?: string } })?.driverError?.code;
      if (pgCode === '23505') {
        throw new ConflictException('Folder name is already in use');
      }

      throw error;
    }
  }
}

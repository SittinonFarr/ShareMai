import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import {
  BCRYPT_COST,
  MAX_FILE_SIZE_BYTES,
  MAX_FILES_PER_FOLDER,
  MIN_FOLDER_JWT_TTL_SECONDS,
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

export interface FolderExistsResult {
  exists: true;
  expiresAt: string;
}

export interface VerifyFolderResult {
  accessToken: string;
  expiresAt: string;
}

export interface FolderFileItem {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface FolderFilesResult {
  folderName: string;
  expiresAt: string;
  files: FolderFileItem[];
}

@Injectable()
export class FoldersService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(FolderEntity)
    private readonly folderRepository: Repository<FolderEntity>,
    @Inject(STORAGE_PROVIDER)
    private readonly storageProvider: StorageProvider,
    private readonly jwtService: JwtService,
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

  async checkFolderExists(name: string): Promise<FolderExistsResult> {
    const folder = await this.folderRepository
      .createQueryBuilder('folder')
      .select(['folder.id', 'folder.expiresAt'])
      .where('folder.name = :name', { name })
      .andWhere('folder.expires_at > NOW()')
      .getOne();

    if (!folder) {
      throw new NotFoundException('Folder not found or has expired');
    }

    return {
      exists: true,
      expiresAt: folder.expiresAt.toISOString(),
    };
  }

  async verifyFolderPassword(
    name: string,
    password: string,
  ): Promise<VerifyFolderResult> {
    const rows = (await this.dataSource.query(
      `SELECT "id", "name", "password_hash", "expires_at",
              GREATEST(EXTRACT(EPOCH FROM ("expires_at" - NOW())), 0) AS remaining_seconds
       FROM "folders"
       WHERE "name" = $1 AND "expires_at" > NOW()`,
      [name],
    )) as Array<{
      id: string;
      name: string;
      password_hash: string;
      expires_at: Date | string;
      remaining_seconds: number | string;
    }>;

    const folder = rows[0];
    if (!folder) {
      throw new NotFoundException('Folder not found or has expired');
    }

    const bcryptStartMs = Date.now();
    const passwordMatch = await bcrypt.compare(password, folder.password_hash);
    if (!passwordMatch) {
      throw new UnauthorizedException('Invalid password');
    }

    const elapsedSeconds = (Date.now() - bcryptStartMs) / 1000;
    const remainingSeconds = Math.floor(
      Number(folder.remaining_seconds) - elapsedSeconds,
    );
    const expiresIn = Math.max(MIN_FOLDER_JWT_TTL_SECONDS, remainingSeconds);
    const accessToken = this.jwtService.sign(
      {
        folderId: folder.id,
        folderName: folder.name,
      },
      { expiresIn },
    );

    return {
      accessToken,
      expiresAt: new Date(folder.expires_at).toISOString(),
    };
  }

  async getFolderFiles(
    folderId: string,
    name: string,
  ): Promise<FolderFilesResult> {
    const folder = await this.folderRepository
      .createQueryBuilder('folder')
      .leftJoinAndSelect('folder.files', 'file')
      .where('folder.id = :folderId', { folderId })
      .andWhere('folder.name = :name', { name })
      .andWhere('folder.expires_at > NOW()')
      .orderBy('file.createdAt', 'ASC')
      .addOrderBy('file.originalName', 'ASC')
      .getOne();

    if (!folder) {
      throw new NotFoundException('Folder not found or has expired');
    }

    return {
      folderName: folder.name,
      expiresAt: folder.expiresAt.toISOString(),
      files: (folder.files ?? []).map((file) => ({
        id: file.id,
        originalName: file.originalName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
      })),
    };
  }
}

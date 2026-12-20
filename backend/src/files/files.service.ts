import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { Repository } from 'typeorm';
import {
  DOWNLOAD_URL_EXPIRES_IN_SECONDS,
  LOCAL_DOWNLOAD_TOKEN_PURPOSE,
} from '../common/constants';
import { buildAttachmentContentDisposition } from '../common/filename.sanitizer';
import { EnvConfig } from '../config/env.validation';
import { FileEntity } from '../database/entities/file.entity';
import { resolveSafeLocalPath } from '../storage/local-path.util';
import {
  STORAGE_PROVIDER,
  StorageProvider,
} from '../storage/storage.interface';

export interface DownloadUrlResult {
  downloadUrl: string;
  expiresInSeconds: number;
}

export interface LocalDownloadFile {
  filePath: string;
  contentDisposition: string;
  sizeBytes: number;
}

interface LocalDownloadTokenPayload {
  storageKey?: unknown;
  originalName?: unknown;
  purpose?: unknown;
}

@Injectable()
export class FilesService {
  constructor(
    @InjectRepository(FileEntity)
    private readonly fileRepository: Repository<FileEntity>,
    @Inject(STORAGE_PROVIDER)
    private readonly storageProvider: StorageProvider,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<EnvConfig, true>,
  ) {}

  async createDownloadUrl(
    folderId: string,
    folderName: string,
    fileId: string,
  ): Promise<DownloadUrlResult> {
    const file = await this.fileRepository
      .createQueryBuilder('file')
      .innerJoin('file.folder', 'folder')
      .where('file.id = :fileId', { fileId })
      .andWhere('folder.id = :folderId', { folderId })
      .andWhere('folder.name = :folderName', { folderName })
      .andWhere('folder.expires_at > NOW()')
      .getOne();

    if (!file) {
      throw new NotFoundException('File not found or folder has expired');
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
}

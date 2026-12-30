import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression, SchedulerRegistry } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThanOrEqual, Not, Repository } from 'typeorm';
import { collectFileStorageKeys } from '../common/room-file.util';
import { EnvConfig } from '../config/env.validation';
import { FileEntity } from '../database/entities/file.entity';
import { FolderEntity } from '../database/entities/folder.entity';
import {
  STORAGE_PROVIDER,
  StorageProvider,
} from '../storage/storage.interface';

export interface CleanupResult {
  deletedFolders: number;
  deletedFiles: number;
}

export const LOCAL_CLEANUP_CRON_NAME = 'local-expired-folders-cleanup';

@Injectable()
export class CleanupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CleanupService.name);

  constructor(
    @InjectRepository(FolderEntity)
    private readonly folderRepository: Repository<FolderEntity>,
    @InjectRepository(FileEntity)
    private readonly fileRepository: Repository<FileEntity>,
    @Inject(STORAGE_PROVIDER)
    private readonly storageProvider: StorageProvider,
    private readonly configService: ConfigService<EnvConfig, true>,
    @Optional()
    private readonly schedulerRegistry?: SchedulerRegistry,
  ) {}

  onApplicationBootstrap(): void {
    const enabled = this.configService.get('ENABLE_LOCAL_CRON', {
      infer: true,
    });
    if (
      !enabled &&
      this.schedulerRegistry?.doesExist('cron', LOCAL_CLEANUP_CRON_NAME)
    ) {
      this.schedulerRegistry.getCronJob(LOCAL_CLEANUP_CRON_NAME).stop();
    }
  }

  /**
   * Automated Trash & Quarantine Sweeper:
   * 1. Purges trashed rooms past `purge_after` (deletes originals + preview thumbnails FIRST, then DB row CASCADE).
   * 2. Purges trashed files in active rooms past `purge_after` (storage FIRST, then DB row).
   * 3. Purges any `QUARANTINED` files with remaining storage/preview keys (storage FIRST, then DB row).
   */
  async cleanupExpiredFolders(): Promise<CleanupResult> {
    const now = new Date();
    let deletedFolders = 0;
    let deletedFiles = 0;

    // 1. Expired trashed rooms
    const expiredFolders = await this.folderRepository.find({
      where: {
        deletedAt: Not(IsNull()),
        purgeAfter: LessThanOrEqual(now),
      },
      relations: { files: true },
    });

    for (const folder of expiredFolders) {
      const files = folder.files ?? [];
      const keys = collectFileStorageKeys(files);
      try {
        if (keys.length > 0) {
          await this.storageProvider.deleteObjects(keys);
        }
        await this.folderRepository.delete({ id: folder.id });
        deletedFolders += 1;
        deletedFiles += files.length;
      } catch (error) {
        this.logger.error(
          `Failed to purge trashed room ${folder.id} (${folder.name}): ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    // 2. Expired trashed files inside active rooms
    const expiredFiles = await this.fileRepository.find({
      where: {
        deletedAt: Not(IsNull()),
        purgeAfter: LessThanOrEqual(now),
      },
    });

    for (const file of expiredFiles) {
      const keys = collectFileStorageKeys([file]);
      try {
        if (keys.length > 0) {
          await this.storageProvider.deleteObjects(keys);
        }
        await this.fileRepository.delete({ id: file.id });
        deletedFiles += 1;
      } catch (error) {
        this.logger.error(
          `Failed to purge trashed file ${file.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    // 3. QUARANTINED files that still have remaining storage or preview keys
    const quarantinedFiles = await this.fileRepository
      .createQueryBuilder('file')
      .where('file.scanStatus = :status', { status: 'QUARANTINED' })
      .andWhere("(file.storageKey <> '' OR file.previewKey IS NOT NULL)")
      .getMany();

    for (const file of quarantinedFiles) {
      const keys = collectFileStorageKeys([file]);
      try {
        if (keys.length > 0) {
          await this.storageProvider.deleteObjects(keys);
        }
        await this.fileRepository.delete({ id: file.id });
        deletedFiles += 1;
      } catch (error) {
        this.logger.error(
          `Failed to purge quarantined file ${file.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return { deletedFolders, deletedFiles };
  }

  @Cron(CronExpression.EVERY_MINUTE, { name: LOCAL_CLEANUP_CRON_NAME })
  async handleLocalCron(): Promise<void> {
    if (!this.configService.get('ENABLE_LOCAL_CRON', { infer: true })) {
      return;
    }

    try {
      const result = await this.cleanupExpiredFolders();
      if (result.deletedFolders > 0 || result.deletedFiles > 0) {
        this.logger.log(
          `Cleaned up ${result.deletedFolders} folder(s) and ${result.deletedFiles} file(s)`,
        );
      }
    } catch (error) {
      this.logger.error(
        'Local cleanup sweeper failed',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

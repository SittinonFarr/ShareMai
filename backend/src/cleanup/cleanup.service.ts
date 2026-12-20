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
import { Repository } from 'typeorm';
import { EnvConfig } from '../config/env.validation';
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

  async cleanupExpiredFolders(): Promise<CleanupResult> {
    const expiredFolders = await this.folderRepository
      .createQueryBuilder('folder')
      .leftJoinAndSelect('folder.files', 'file')
      .where('folder.expires_at <= NOW()')
      .getMany();

    let deletedFolders = 0;
    let deletedFiles = 0;

    for (const folder of expiredFolders) {
      const files = folder.files ?? [];
      const keys = files.map((file) => file.storageKey);

      if (keys.length > 0) {
        await this.storageProvider.deleteObjects(keys);
      }

      const result = await this.folderRepository.delete(folder.id);
      if (result.affected && result.affected > 0) {
        deletedFolders += 1;
        deletedFiles += files.length;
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
      if (result.deletedFolders > 0) {
        this.logger.log(
          `Cleaned up ${result.deletedFolders} expired folder(s) and ${result.deletedFiles} file(s)`,
        );
      }
    } catch (error) {
      this.logger.error(
        'Local expiration cleanup failed',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression, SchedulerRegistry } from '@nestjs/schedule';
import { EnvConfig } from '../config/env.validation';

export interface CleanupResult {
  deletedFolders: number;
  deletedFiles: number;
}

export const LOCAL_CLEANUP_CRON_NAME = 'local-expired-folders-cleanup';

@Injectable()
export class CleanupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CleanupService.name);

  constructor(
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
   * Permanent workspaces no longer auto-expire by TTL.
   * Ticket #13 expands this sweeper to purge Soft-Deleted Trash items past purge_after
   * and any QUARANTINED storage leftovers.
   */
  async cleanupExpiredFolders(): Promise<CleanupResult> {
    return { deletedFolders: 0, deletedFiles: 0 };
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

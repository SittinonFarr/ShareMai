import { Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CleanupAuthGuard } from '../common/guards/cleanup-auth.guard';
import { CleanupResult, CleanupService } from './cleanup.service';

@Controller('internal')
export class CleanupController {
  constructor(private readonly cleanupService: CleanupService) {}

  @Post('cleanup')
  @HttpCode(200)
  @UseGuards(CleanupAuthGuard)
  async runCleanup(): Promise<CleanupResult> {
    return this.cleanupService.cleanupExpiredFolders();
  }
}

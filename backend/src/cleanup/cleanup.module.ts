import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CleanupAuthGuard } from '../common/guards/cleanup-auth.guard';
import { FileEntity } from '../database/entities/file.entity';
import { FolderEntity } from '../database/entities/folder.entity';
import { StorageModule } from '../storage/storage.module';
import { CleanupController } from './cleanup.controller';
import { CleanupService } from './cleanup.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([FolderEntity, FileEntity]),
    StorageModule,
  ],
  controllers: [CleanupController],
  providers: [CleanupService, CleanupAuthGuard],
})
export class CleanupModule {}

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FileEntity } from '../database/entities/file.entity';
import { FolderMemberEntity } from '../database/entities/folder-member.entity';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { FileInspectionDispatcher } from './file-inspection.dispatcher';
import { FileScanProcessorService } from './file-scan-processor.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([FileEntity, FolderMemberEntity]),
    StorageModule,
    NotificationsModule,
  ],
  providers: [FileScanProcessorService, FileInspectionDispatcher],
  exports: [FileScanProcessorService, FileInspectionDispatcher],
})
export class MessagingModule {}

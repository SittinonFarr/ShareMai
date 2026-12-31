import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ActivitiesModule } from '../activities/activities.module';
import { AuthModule } from '../auth/auth.module';
import { RoomAccessGuard } from '../common/guards/room-access.guard';
import { FileEntity } from '../database/entities/file.entity';
import { FolderMemberEntity } from '../database/entities/folder-member.entity';
import { FolderEntity } from '../database/entities/folder.entity';
import { UserEntity } from '../database/entities/user.entity';
import { MessagingModule } from '../messaging/messaging.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { UsersModule } from '../users/users.module';
import { FoldersController } from './folders.controller';
import { FoldersService } from './folders.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      FolderEntity,
      FolderMemberEntity,
      FileEntity,
      UserEntity,
    ]),
    StorageModule,
    AuthModule,
    UsersModule,
    ActivitiesModule,
    NotificationsModule,
    MessagingModule,
  ],
  controllers: [FoldersController],
  providers: [FoldersService, RoomAccessGuard],
  exports: [FoldersService, RoomAccessGuard, TypeOrmModule],
})
export class FoldersModule {}

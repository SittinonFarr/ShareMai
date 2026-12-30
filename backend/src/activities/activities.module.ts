import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FolderActivityEntity } from '../database/entities/folder-activity.entity';
import { NotificationsModule } from '../notifications/notifications.module';
import { ActivitiesService } from './activities.service';

@Module({
  imports: [TypeOrmModule.forFeature([FolderActivityEntity]), NotificationsModule],
  providers: [ActivitiesService],
  exports: [ActivitiesService],
})
export class ActivitiesModule {}

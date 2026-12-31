import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ActivitiesModule } from '../activities/activities.module';
import { AuthModule } from '../auth/auth.module';
import { InternalSecretGuard } from '../common/guards/internal-secret.guard';
import { FileEntity } from '../database/entities/file.entity';
import { UserEntity } from '../database/entities/user.entity';
import { FoldersModule } from '../folders/folders.module';
import { MessagingModule } from '../messaging/messaging.module';
import { StorageModule } from '../storage/storage.module';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([FileEntity, UserEntity]),
    AuthModule,
    StorageModule,
    FoldersModule,
    ActivitiesModule,
    MessagingModule,
  ],
  controllers: [FilesController],
  providers: [FilesService, InternalSecretGuard],
})
export class FilesModule {}

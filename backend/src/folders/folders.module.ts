import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { FolderJwtGuard } from '../common/guards/folder-jwt.guard';
import { FileEntity } from '../database/entities/file.entity';
import { FolderEntity } from '../database/entities/folder.entity';
import { StorageModule } from '../storage/storage.module';
import { FoldersController } from './folders.controller';
import { FoldersService } from './folders.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([FolderEntity, FileEntity]),
    StorageModule,
    AuthModule,
  ],
  controllers: [FoldersController],
  providers: [FoldersService, FolderJwtGuard],
  exports: [FoldersService, FolderJwtGuard],
})
export class FoldersModule {}

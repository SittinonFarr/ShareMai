import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { FileEntity } from '../database/entities/file.entity';
import { UserEntity } from '../database/entities/user.entity';
import { FoldersModule } from '../folders/folders.module';
import { StorageModule } from '../storage/storage.module';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([FileEntity, UserEntity]),
    AuthModule,
    StorageModule,
    FoldersModule,
  ],
  controllers: [FilesController],
  providers: [FilesService],
})
export class FilesModule {}

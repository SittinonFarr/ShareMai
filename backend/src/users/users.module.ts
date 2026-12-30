import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FolderMemberEntity } from '../database/entities/folder-member.entity';
import { UserEntity } from '../database/entities/user.entity';
import { UsersService } from './users.service';

@Module({
  imports: [TypeOrmModule.forFeature([UserEntity, FolderMemberEntity])],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}

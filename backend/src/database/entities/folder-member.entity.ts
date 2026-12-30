import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { MemberRole } from '../../common/constants';
import { FolderEntity } from './folder.entity';
import { UserEntity } from './user.entity';

@Entity({ name: 'folder_members' })
@Unique('UQ_folder_members_folder_email', ['folderId', 'email'])
export class FolderMemberEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('idx_folder_members_folder_id')
  @Column({ name: 'folder_id', type: 'uuid' })
  folderId: string;

  @ManyToOne(() => FolderEntity, (folder) => folder.members, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'folder_id' })
  folder: FolderEntity;

  @Index('idx_folder_members_email')
  @Column({ type: 'varchar', length: 320 })
  email: string;

  @Index('idx_folder_members_user_id')
  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'user_id' })
  user: UserEntity | null;

  @Column({ type: 'varchar', length: 16 })
  role: MemberRole;

  @Column({ name: 'invited_by_user_id', type: 'uuid' })
  invitedByUserId: string;

  @ManyToOne(() => UserEntity)
  @JoinColumn({ name: 'invited_by_user_id' })
  invitedByUser: UserEntity;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ActivityAction } from '../../common/constants';
import { FileEntity } from './file.entity';
import { FolderEntity } from './folder.entity';
import { UserEntity } from './user.entity';

@Entity({ name: 'folder_activities' })
@Index('idx_folder_activities_folder_created_at', ['folderId', 'createdAt'])
export class FolderActivityEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('idx_folder_activities_folder_id')
  @Column({ name: 'folder_id', type: 'uuid' })
  folderId: string;

  @ManyToOne(() => FolderEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'folder_id' })
  folder: FolderEntity;

  @Column({ name: 'file_id', type: 'uuid', nullable: true })
  fileId: string | null;

  @ManyToOne(() => FileEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'file_id' })
  file: FileEntity | null;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId: string | null;

  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'actor_user_id' })
  actorUser: UserEntity | null;

  @Column({ name: 'actor_email', type: 'varchar', length: 320 })
  actorEmail: string;

  @Column({ type: 'varchar', length: 40 })
  action: ActivityAction;

  @Column({ name: 'ip_address', type: 'varchar', length: 64, nullable: true })
  ipAddress: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  metadata: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

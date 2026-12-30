import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { NotificationType } from '../../common/constants';
import { FolderEntity } from './folder.entity';

@Entity({ name: 'notifications' })
@Index('idx_notifications_recipient_created_at', [
  'recipientEmail',
  'createdAt',
])
export class NotificationEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('idx_notifications_recipient_email')
  @Column({ name: 'recipient_email', type: 'varchar', length: 320 })
  recipientEmail: string;

  @Column({ name: 'folder_id', type: 'uuid', nullable: true })
  folderId: string | null;

  @ManyToOne(() => FolderEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'folder_id' })
  folder: FolderEntity | null;

  @Column({ name: 'folder_name', type: 'varchar', length: 100, nullable: true })
  folderName: string | null;

  @Column({ type: 'varchar', length: 40 })
  type: NotificationType;

  @Column({ type: 'varchar', length: 160 })
  title: string;

  @Column({ type: 'varchar', length: 500 })
  message: string;

  @Column({ name: 'is_read', type: 'boolean', default: false })
  isRead: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

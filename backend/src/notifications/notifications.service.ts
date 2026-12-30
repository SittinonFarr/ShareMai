import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  DEFAULT_NOTIFICATION_LIMIT,
  NotificationType,
} from '../common/constants';
import { NotificationEntity } from '../database/entities/notification.entity';

export interface CreateNotificationInput {
  recipientEmail: string;
  folderId?: string | null;
  folderName?: string | null;
  type: NotificationType;
  title: string;
  message: string;
}

export interface NotificationItem {
  id: string;
  folderId: string | null;
  folderName: string | null;
  type: NotificationType;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface InboxListResult {
  items: NotificationItem[];
  unreadCount: number;
}

export interface MarkNotificationReadResult {
  notification: NotificationItem;
  unreadCount: number;
}

export interface MarkAllReadResult {
  updatedCount: number;
  unreadCount: number;
}

const MAX_TITLE_LENGTH = 160;
const MAX_MESSAGE_LENGTH = 500;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function toNotificationItem(entity: NotificationEntity): NotificationItem {
  return {
    id: entity.id,
    folderId: entity.folderId ?? null,
    folderName: entity.folderName ?? null,
    type: entity.type,
    title: entity.title,
    message: entity.message,
    isRead: entity.isRead,
    createdAt: new Date(entity.createdAt).toISOString(),
  };
}

@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(NotificationEntity)
    private readonly notificationRepository: Repository<NotificationEntity>,
  ) {}

  async createNotification(
    input: CreateNotificationInput,
  ): Promise<NotificationItem> {
    const entity = this.notificationRepository.create({
      recipientEmail: normalizeEmail(input.recipientEmail),
      folderId: input.folderId ?? null,
      folderName: input.folderName ?? null,
      type: input.type,
      title: input.title.trim().slice(0, MAX_TITLE_LENGTH),
      message: input.message.trim().slice(0, MAX_MESSAGE_LENGTH),
      isRead: false,
    });
    const saved = await this.notificationRepository.save(entity);
    return toNotificationItem(saved);
  }

  async createManyNotifications(
    inputs: CreateNotificationInput[],
  ): Promise<void> {
    if (inputs.length === 0) {
      return;
    }
    const entities = inputs.map((input) =>
      this.notificationRepository.create({
        recipientEmail: normalizeEmail(input.recipientEmail),
        folderId: input.folderId ?? null,
        folderName: input.folderName ?? null,
        type: input.type,
        title: input.title.trim().slice(0, MAX_TITLE_LENGTH),
        message: input.message.trim().slice(0, MAX_MESSAGE_LENGTH),
        isRead: false,
      }),
    );
    await this.notificationRepository.save(entities);
  }

  async listForUser(
    email: string,
    limit = DEFAULT_NOTIFICATION_LIMIT,
  ): Promise<InboxListResult> {
    const normalizedEmail = normalizeEmail(email);
    const take = Math.max(1, Math.min(limit, 100));

    const [rows, unreadCount] = await Promise.all([
      this.notificationRepository.find({
        where: { recipientEmail: normalizedEmail },
        order: { createdAt: 'DESC' },
        take,
      }),
      this.notificationRepository.count({
        where: { recipientEmail: normalizedEmail, isRead: false },
      }),
    ]);

    return {
      items: rows.map(toNotificationItem),
      unreadCount,
    };
  }

  async markAsRead(
    email: string,
    notificationId: string,
  ): Promise<MarkNotificationReadResult> {
    const normalizedEmail = normalizeEmail(email);
    const existing = await this.notificationRepository.findOne({
      where: { id: notificationId, recipientEmail: normalizedEmail },
    });
    if (!existing) {
      throw new NotFoundException('Notification not found');
    }

    if (!existing.isRead) {
      existing.isRead = true;
      await this.notificationRepository.save(existing);
    }

    const unreadCount = await this.notificationRepository.count({
      where: { recipientEmail: normalizedEmail, isRead: false },
    });

    return {
      notification: toNotificationItem(existing),
      unreadCount,
    };
  }

  async markAllAsRead(email: string): Promise<MarkAllReadResult> {
    const normalizedEmail = normalizeEmail(email);
    const result = await this.notificationRepository.update(
      { recipientEmail: normalizedEmail, isRead: false },
      { isRead: true },
    );

    return {
      updatedCount: result.affected ?? 0,
      unreadCount: 0,
    };
  }
}

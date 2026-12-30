import { NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { NotificationEntity } from '../database/entities/notification.entity';
import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  let repo: {
    create: jest.Mock;
    save: jest.Mock;
    find: jest.Mock;
    findOne: jest.Mock;
    count: jest.Mock;
    update: jest.Mock;
  };
  let service: NotificationsService;

  beforeEach(() => {
    repo = {
      create: jest.fn((data) => ({
        id: 'notif-1',
        isRead: false,
        createdAt: new Date('2026-12-30T10:00:00.000Z'),
        ...data,
      })),
      save: jest.fn(async (entity) => entity),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn().mockResolvedValue({ affected: 0 }),
    };

    service = new NotificationsService(
      repo as unknown as Repository<NotificationEntity>,
    );
  });

  it('normalizes recipientEmail to lowercase when creating notifications', async () => {
    const result = await service.createNotification({
      recipientEmail: ' Bob@ShareMai.local ',
      folderId: 'folder-1',
      folderName: 'design_room',
      type: 'ROOM_INVITE',
      title: 'Invited to design_room',
      message: 'Alice invited you as EDITOR.',
    });

    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientEmail: 'bob@sharemai.local',
        folderId: 'folder-1',
        folderName: 'design_room',
        type: 'ROOM_INVITE',
        isRead: false,
      }),
    );
    expect(result).toMatchObject({
      id: 'notif-1',
      folderName: 'design_room',
      type: 'ROOM_INVITE',
      isRead: false,
    });
  });

  it('lists notifications for the authenticated email with unreadCount', async () => {
    repo.find.mockResolvedValueOnce([
      {
        id: 'n-2',
        recipientEmail: 'bob@sharemai.local',
        folderId: 'f-1',
        folderName: 'alpha',
        type: 'ROLE_CHANGED',
        title: 'Role updated in alpha',
        message: 'Your role changed to EDITOR.',
        isRead: false,
        createdAt: new Date('2026-12-30T11:00:00.000Z'),
      },
      {
        id: 'n-1',
        recipientEmail: 'bob@sharemai.local',
        folderId: 'f-1',
        folderName: 'alpha',
        type: 'ROOM_INVITE',
        title: 'Invited to alpha',
        message: 'You were invited.',
        isRead: true,
        createdAt: new Date('2026-12-30T10:00:00.000Z'),
      },
    ]);
    repo.count.mockResolvedValueOnce(1);

    const res = await service.listForUser('Bob@ShareMai.local');

    expect(res.unreadCount).toBe(1);
    expect(res.items).toHaveLength(2);
    expect(res.items[0].type).toBe('ROLE_CHANGED');
    expect(repo.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { recipientEmail: 'bob@sharemai.local' },
      }),
    );
  });

  it('marks a single notification as read and throws 404 when not owned by user', async () => {
    repo.findOne.mockResolvedValueOnce(null);
    await expect(
      service.markAsRead('bob@sharemai.local', 'other-users-notif'),
    ).rejects.toThrow(NotFoundException);

    repo.findOne.mockResolvedValueOnce({
      id: 'n-1',
      recipientEmail: 'bob@sharemai.local',
      folderId: 'f-1',
      folderName: 'alpha',
      type: 'ROOM_INVITE',
      title: 'Invited',
      message: 'Invited to alpha',
      isRead: false,
      createdAt: new Date('2026-12-30T10:00:00.000Z'),
    });
    repo.count.mockResolvedValueOnce(0);

    const res = await service.markAsRead('Bob@ShareMai.local', 'n-1');
    expect(res.notification.isRead).toBe(true);
    expect(res.unreadCount).toBe(0);
    expect(repo.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'n-1', isRead: true }),
    );
  });

  it('marks all unread notifications as read for the user', async () => {
    repo.update.mockResolvedValueOnce({ affected: 3 });

    const res = await service.markAllAsRead('Alice@ShareMai.local');

    expect(repo.update).toHaveBeenCalledWith(
      { recipientEmail: 'alice@sharemai.local', isRead: false },
      { isRead: true },
    );
    expect(res).toEqual({ updatedCount: 3, unreadCount: 0 });
  });
});

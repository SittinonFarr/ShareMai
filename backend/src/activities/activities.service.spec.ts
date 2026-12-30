import { Repository } from 'typeorm';
import { FolderActivityEntity } from '../database/entities/folder-activity.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { ActivitiesService } from './activities.service';

describe('ActivitiesService', () => {
  let activityRepo: {
    create: jest.Mock;
    save: jest.Mock;
    find: jest.Mock;
  };
  let notificationsService: {
    createNotification: jest.Mock;
  };
  let service: ActivitiesService;

  beforeEach(() => {
    activityRepo = {
      create: jest.fn((data) => ({
        id: 'act-1',
        createdAt: new Date('2026-12-30T12:00:00.000Z'),
        ...data,
      })),
      save: jest.fn(async (entity) => entity),
      find: jest.fn().mockResolvedValue([]),
    };
    notificationsService = {
      createNotification: jest.fn().mockResolvedValue({}),
    };

    service = new ActivitiesService(
      activityRepo as unknown as Repository<FolderActivityEntity>,
      notificationsService as unknown as NotificationsService,
    );
  });

  it('records ZERO activity rows and ZERO notifications when trackActivity is false', async () => {
    const result = await service.recordActivity(
      {
        id: 'f-1',
        name: 'private_untracked',
        ownerId: 'u-owner',
        ownerEmail: 'alice@sharemai.local',
        trackActivity: false,
      },
      {
        action: 'FILE_DOWNLOADED',
        actorUserId: 'u-bob',
        actorEmail: 'bob@sharemai.local',
        fileId: 'file-1',
        ipAddress: '203.0.113.5',
        metadata: { fileName: 'secret.pdf' },
      },
    );

    expect(result).toBeNull();
    expect(activityRepo.create).not.toHaveBeenCalled();
    expect(activityRepo.save).not.toHaveBeenCalled();
    expect(notificationsService.createNotification).not.toHaveBeenCalled();
  });

  it('records activity with normalized email, IP, and metadata when trackActivity is true and notifies owner for non-owner actions', async () => {
    const result = await service.recordActivity(
      {
        id: 'f-1',
        name: 'audited_room',
        ownerId: 'u-owner',
        ownerEmail: 'alice@sharemai.local',
        trackActivity: true,
      },
      {
        action: 'FILE_DOWNLOADED',
        actorUserId: 'u-bob',
        actorEmail: 'Bob@ShareMai.local',
        fileId: 'file-1',
        ipAddress: '203.0.113.5',
        metadata: { fileName: 'report.pdf' },
      },
    );

    expect(result).toMatchObject({
      id: 'act-1',
      action: 'FILE_DOWNLOADED',
      actorEmail: 'bob@sharemai.local',
      fileId: 'file-1',
      ipAddress: '203.0.113.5',
      metadata: { fileName: 'report.pdf' },
    });
    expect(activityRepo.save).toHaveBeenCalledTimes(1);
    expect(notificationsService.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientEmail: 'alice@sharemai.local',
        folderId: 'f-1',
        folderName: 'audited_room',
        type: 'ROOM_ACTIVITY',
      }),
    );
  });

  it('does not send ROOM_ACTIVITY self-notifications when the owner performs the action', async () => {
    await service.recordActivity(
      {
        id: 'f-1',
        name: 'audited_room',
        ownerId: 'u-owner',
        ownerEmail: 'alice@sharemai.local',
        trackActivity: true,
      },
      {
        action: 'FILE_UPLOADED',
        actorUserId: 'u-owner',
        actorEmail: 'alice@sharemai.local',
        fileId: 'file-1',
        ipAddress: '127.0.0.1',
        metadata: { fileName: 'notes.txt' },
      },
    );

    expect(activityRepo.save).toHaveBeenCalledTimes(1);
    expect(notificationsService.createNotification).not.toHaveBeenCalled();
  });

  it('returns empty activities immediately when listing a room with trackActivity disabled', async () => {
    const res = await service.listFolderActivities({
      id: 'f-1',
      trackActivity: false,
    });

    expect(res).toEqual({ trackActivity: false, activities: [] });
    expect(activityRepo.find).not.toHaveBeenCalled();
  });

  it('lists newest-first activities for tracked rooms with clamped limit', async () => {
    activityRepo.find.mockResolvedValueOnce([
      {
        id: 'act-2',
        folderId: 'f-1',
        fileId: null,
        actorUserId: 'u-guest',
        actorEmail: 'guest@sharemai.local',
        action: 'GUEST_UNLOCKED',
        ipAddress: '198.51.100.7',
        metadata: { role: 'VIEWER' },
        createdAt: new Date('2026-12-30T12:05:00.000Z'),
      },
    ]);

    const res = await service.listFolderActivities(
      { id: 'f-1', trackActivity: true },
      500,
    );

    expect(res.trackActivity).toBe(true);
    expect(res.activities).toHaveLength(1);
    expect(res.activities[0]).toMatchObject({
      id: 'act-2',
      action: 'GUEST_UNLOCKED',
      actorEmail: 'guest@sharemai.local',
      ipAddress: '198.51.100.7',
    });
    expect(activityRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { folderId: 'f-1' },
        take: 200,
      }),
    );
  });
});

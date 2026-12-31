import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ActivitiesService } from '../activities/activities.service';
import { configureApp } from '../app.setup';
import { RoomAccessGuard } from '../common/guards/room-access.guard';
import {
  USER_SESSION_PURPOSE,
  UserJwtGuard,
} from '../common/guards/user-jwt.guard';
import { FileEntity } from '../database/entities/file.entity';
import { FolderMemberEntity } from '../database/entities/folder-member.entity';
import { FolderEntity } from '../database/entities/folder.entity';
import { UserEntity } from '../database/entities/user.entity';
import { FileInspectionDispatcher } from '../messaging/file-inspection.dispatcher';
import { NotificationsService } from '../notifications/notifications.service';
import { STORAGE_PROVIDER } from '../storage/storage.interface';
import { UsersService } from '../users/users.service';
import { FoldersController } from './folders.controller';
import { FoldersService } from './folders.service';

describe('FoldersController (trackActivity immutability & Owner-only Activity Log)', () => {
  let app: INestApplication;
  const jwtService = new JwtService({ secret: 'folders-ctrl-secret' });
  const folderRepo = {
    findOne: jest.fn(),
    find: jest.fn(),
    save: jest.fn(),
    delete: jest.fn(),
  };
  const memberRepo = {
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    delete: jest.fn(),
  };
  const activitiesService = {
    recordActivity: jest.fn().mockResolvedValue(null),
    listFolderActivities: jest.fn(),
  };

  function signUser(userId: string, email: string): string {
    return jwtService.sign(
      { sub: userId, email, purpose: USER_SESSION_PURPOSE },
      { expiresIn: 3600 },
    );
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [FoldersController],
      providers: [
        FoldersService,
        UserJwtGuard,
        RoomAccessGuard,
        { provide: JwtService, useValue: jwtService },
        {
          provide: DataSource,
          useValue: { query: jest.fn(), transaction: jest.fn() },
        },
        { provide: getRepositoryToken(FolderEntity), useValue: folderRepo },
        {
          provide: getRepositoryToken(FolderMemberEntity),
          useValue: memberRepo,
        },
        {
          provide: getRepositoryToken(FileEntity),
          useValue: { find: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: getRepositoryToken(UserEntity),
          useValue: { find: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: UsersService,
          useValue: { findByEmail: jest.fn().mockResolvedValue(null) },
        },
        {
          provide: STORAGE_PROVIDER,
          useValue: {
            upload: jest.fn(),
            readObject: jest.fn(),
            getDownloadUrl: jest.fn(),
            getPreviewUrl: jest.fn(),
            deleteObjects: jest.fn(),
          },
        },
        {
          provide: FileInspectionDispatcher,
          useValue: { dispatchFileUploaded: jest.fn() },
        },
        { provide: ActivitiesService, useValue: activitiesService },
        {
          provide: ConfigService,
          useValue: { get: () => 5 },
        },
        {
          provide: NotificationsService,
          useValue: {
            createNotification: jest.fn(),
            createManyNotifications: jest.fn(),
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app, 'http://localhost:5173');
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    folderRepo.findOne.mockResolvedValue({
      id: 'f-1',
      name: 'tracked_room',
      description: 'Audited workspace',
      ownerId: 'u-owner',
      owner: {
        id: 'u-owner',
        email: 'alice@sharemai.local',
        displayName: 'Alice',
        avatarUrl: null,
      },
      isSearchable: true,
      passwordHash: '$2a$10$hashvalue12345678901234',
      trackActivity: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    memberRepo.findOne.mockResolvedValue(null);
  });

  it('rejects attempts to mutate trackActivity via PATCH /api/folders/:name with 400', async () => {
    const ownerToken = signUser('u-owner', 'alice@sharemai.local');

    const res = await request(app.getHttpServer())
      .patch('/api/folders/tracked_room')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ description: 'Updated', trackActivity: false });

    expect(res.status).toBe(400);
    expect(folderRepo.save).not.toHaveBeenCalled();
  });

  it('allows only OWNER to read GET /api/folders/:name/activities and returns 403 to EDITOR, VIEWER, and outsiders', async () => {
    const ownerToken = signUser('u-owner', 'alice@sharemai.local');
    const editorToken = signUser('u-editor', 'bob@sharemai.local');
    const viewerToken = signUser('u-viewer', 'carol@sharemai.local');
    const outsiderToken = signUser('u-outsider', 'dave@sharemai.local');

    activitiesService.listFolderActivities.mockResolvedValueOnce({
      trackActivity: true,
      activities: [
        {
          id: 'act-1',
          folderId: 'f-1',
          fileId: null,
          actorUserId: 'u-owner',
          actorEmail: 'alice@sharemai.local',
          action: 'ROOM_CREATED',
          ipAddress: '127.0.0.1',
          metadata: {},
          createdAt: '2026-12-30T10:00:00.000Z',
        },
      ],
    });

    const ownerRes = await request(app.getHttpServer())
      .get('/api/folders/tracked_room/activities')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.trackActivity).toBe(true);
    expect(ownerRes.body.activities).toHaveLength(1);

    memberRepo.findOne.mockResolvedValueOnce({
      id: 'm-editor',
      folderId: 'f-1',
      userId: 'u-editor',
      email: 'bob@sharemai.local',
      role: 'EDITOR',
    });
    const editorRes = await request(app.getHttpServer())
      .get('/api/folders/tracked_room/activities')
      .set('Authorization', `Bearer ${editorToken}`);
    expect(editorRes.status).toBe(403);

    memberRepo.findOne.mockResolvedValueOnce({
      id: 'm-viewer',
      folderId: 'f-1',
      userId: 'u-viewer',
      email: 'carol@sharemai.local',
      role: 'VIEWER',
    });
    const viewerRes = await request(app.getHttpServer())
      .get('/api/folders/tracked_room/activities')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(viewerRes.status).toBe(403);

    const outsiderRes = await request(app.getHttpServer())
      .get('/api/folders/tracked_room/activities')
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(outsiderRes.status).toBe(403);
  });
});

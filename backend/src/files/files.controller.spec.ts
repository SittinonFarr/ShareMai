import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ActivitiesService } from '../activities/activities.service';
import { configureApp } from '../app.setup';
import { LOCAL_DOWNLOAD_TOKEN_PURPOSE } from '../common/constants';
import { InternalSecretGuard } from '../common/guards/internal-secret.guard';
import { RoomAccessGuard } from '../common/guards/room-access.guard';
import { USER_SESSION_PURPOSE, UserJwtGuard } from '../common/guards/user-jwt.guard';
import { EnvConfig } from '../config/env.validation';
import { FileEntity } from '../database/entities/file.entity';
import { FolderMemberEntity } from '../database/entities/folder-member.entity';
import { FolderEntity } from '../database/entities/folder.entity';
import { UserEntity } from '../database/entities/user.entity';
import { FileInspectionDispatcher } from '../messaging/file-inspection.dispatcher';
import { FileScanProcessorService } from '../messaging/file-scan-processor.service';
import { STORAGE_PROVIDER } from '../storage/storage.interface';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';

describe('FilesController (GCS mode & RBAC)', () => {
  let app: INestApplication;
  const jwtService = new JwtService({ secret: 'test-jwt-secret' });
  const folderRepo = { findOne: jest.fn() };
  const memberRepo = { findOne: jest.fn() };

  beforeAll(async () => {
    const configService = {
      get: (key: keyof EnvConfig) => {
        if (key === 'STORAGE_DRIVER') return 'gcs';
        if (key === 'JWT_SECRET') return 'test-jwt-secret';
        return undefined;
      },
    } as unknown as ConfigService<EnvConfig, true>;

    const moduleRef = await Test.createTestingModule({
      controllers: [FilesController],
      providers: [
        FilesService,
        UserJwtGuard,
        RoomAccessGuard,
        InternalSecretGuard,
        { provide: ConfigService, useValue: configService },
        { provide: JwtService, useValue: jwtService },
        {
          provide: DataSource,
          useValue: { query: jest.fn(), transaction: jest.fn() },
        },
        {
          provide: getRepositoryToken(FileEntity),
          useValue: { findOne: jest.fn(), save: jest.fn() },
        },
        {
          provide: getRepositoryToken(FolderEntity),
          useValue: folderRepo,
        },
        {
          provide: getRepositoryToken(FolderMemberEntity),
          useValue: memberRepo,
        },
        {
          provide: getRepositoryToken(UserEntity),
          useValue: { findOne: jest.fn() },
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
          provide: ActivitiesService,
          useValue: {
            recordActivity: jest.fn().mockResolvedValue(null),
          },
        },
        {
          provide: FileInspectionDispatcher,
          useValue: { dispatchFileUploaded: jest.fn() },
        },
        {
          provide: FileScanProcessorService,
          useValue: { applyScanResult: jest.fn() },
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

  it('returns 404 for GET /api/files/local-download when STORAGE_DRIVER=gcs', async () => {
    const validLocalToken = jwtService.sign(
      {
        storageKey: 'rooms/f1/file.txt',
        originalName: 'file.txt',
        purpose: LOCAL_DOWNLOAD_TOKEN_PURPOSE,
      },
      { expiresIn: 60 },
    );

    const res = await request(app.getHttpServer()).get(
      `/api/files/local-download?token=${encodeURIComponent(validLocalToken)}`,
    );

    expect(res.status).toBe(404);
  });

  it('returns 403 when a VIEWER attempts to upload or rename a file', async () => {
    const viewerToken = jwtService.sign(
      {
        sub: 'user-viewer',
        email: 'viewer@sharemai.local',
        purpose: USER_SESSION_PURPOSE,
      },
      { expiresIn: 3600 },
    );

    folderRepo.findOne.mockResolvedValue({
      id: 'f1',
      name: 'rbac_room',
      ownerId: 'user-owner',
      isSearchable: false,
      owner: { id: 'user-owner', email: 'owner@sharemai.local' },
    });
    memberRepo.findOne.mockResolvedValue({
      id: 'm1',
      folderId: 'f1',
      userId: 'user-viewer',
      email: 'viewer@sharemai.local',
      role: 'VIEWER',
    });

    const uploadRes = await request(app.getHttpServer())
      .post('/api/folders/rbac_room/files')
      .set('Authorization', `Bearer ${viewerToken}`)
      .attach('files', Buffer.from('hi'), 'hi.txt');
    expect(uploadRes.status).toBe(403);

    const renameRes = await request(app.getHttpServer())
      .patch(
        '/api/folders/rbac_room/files/00000000-0000-4000-8000-000000000001',
      )
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ originalName: 'hacked.txt' });
    expect(renameRes.status).toBe(403);
  });
});

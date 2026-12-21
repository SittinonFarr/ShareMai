import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { configureApp } from '../app.setup';
import { LOCAL_DOWNLOAD_TOKEN_PURPOSE } from '../common/constants';
import { EnvConfig } from '../config/env.validation';
import { FileEntity } from '../database/entities/file.entity';
import { STORAGE_PROVIDER } from '../storage/storage.interface';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';

describe('FilesController (GCS mode)', () => {
  let app: INestApplication;
  const jwtService = new JwtService({ secret: 'test-jwt-secret' });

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
        { provide: ConfigService, useValue: configService },
        { provide: JwtService, useValue: jwtService },
        {
          provide: getRepositoryToken(FileEntity),
          useValue: { createQueryBuilder: jest.fn() },
        },
        {
          provide: STORAGE_PROVIDER,
          useValue: {
            upload: jest.fn(),
            getDownloadUrl: jest.fn(),
            deleteObjects: jest.fn(),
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

  it('returns 404 for GET /api/files/local-download when STORAGE_DRIVER=gcs', async () => {
    const validLocalToken = jwtService.sign(
      {
        storageKey: 'folders/f1/file.txt',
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
});

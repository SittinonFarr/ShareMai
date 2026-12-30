import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { Repository } from 'typeorm';
import { configureApp } from '../app.setup';
import { DevOnlyGuard } from '../common/guards/dev-only.guard';
import { RoomAccessGuard } from '../common/guards/room-access.guard';
import { UserJwtGuard } from '../common/guards/user-jwt.guard';
import { EnvConfig } from '../config/env.validation';
import { FolderMemberEntity } from '../database/entities/folder-member.entity';
import { FolderEntity } from '../database/entities/folder.entity';
import { UserEntity } from '../database/entities/user.entity';
import { FoldersController } from '../folders/folders.controller';
import { FoldersService } from '../folders/folders.service';
import { UsersService } from '../users/users.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import {
  GOOGLE_TOKEN_VERIFIER,
  GoogleTokenVerifier,
} from './google-token-verifier.service';

const JWT_SECRET = 'auth_controller_test_secret_min_32_chars_12345';

async function createAuthTestApp(
  nodeEnv: 'development' | 'production' | 'staging',
  verifier: GoogleTokenVerifier,
): Promise<{ app: INestApplication; jwtService: JwtService }> {
  const rows: UserEntity[] = [];
  let seq = 1;
  const usersRepo = {
    findOne: jest.fn(async ({ where }: { where: Partial<UserEntity> }) => {
      return (
        rows.find((row) =>
          Object.entries(where).every(
            ([k, v]) => row[k as keyof UserEntity] === v,
          ),
        ) ?? null
      );
    }),
    create: jest.fn((data: Partial<UserEntity>) => {
      const now = new Date();
      return {
        id: `user-${seq++}`,
        googleSub: data.googleSub ?? '',
        email: data.email ?? '',
        displayName: data.displayName ?? '',
        avatarUrl: data.avatarUrl ?? null,
        createdAt: now,
        updatedAt: now,
      } as UserEntity;
    }),
    save: jest.fn(async (entity: UserEntity) => {
      const idx = rows.findIndex((row) => row.id === entity.id);
      entity.updatedAt = new Date();
      if (idx >= 0) {
        rows[idx] = entity;
      } else {
        rows.push(entity);
      }
      return entity;
    }),
  } as unknown as Repository<UserEntity>;

  const foldersServiceStub = {
    listDashboardRooms: jest.fn(),
    createFolder: jest.fn(),
    checkFolderExists: jest.fn().mockResolvedValue({
      exists: true,
      access: 'member',
      requiresPassword: false,
      role: 'OWNER',
    }),
    verifyFolderPassword: jest.fn(),
    getRoomDetails: jest.fn(),
  };

  const moduleRef = await Test.createTestingModule({
    imports: [JwtModule.register({ secret: JWT_SECRET })],
    controllers: [AuthController, FoldersController],
    providers: [
      AuthService,
      DevOnlyGuard,
      UserJwtGuard,
      RoomAccessGuard,
      {
        provide: getRepositoryToken(FolderEntity),
        useValue: { findOne: jest.fn() },
      },
      {
        provide: getRepositoryToken(FolderMemberEntity),
        useValue: { findOne: jest.fn() },
      },
      {
        provide: UsersService,
        useValue: new UsersService(usersRepo),
      },
      {
        provide: GOOGLE_TOKEN_VERIFIER,
        useValue: verifier,
      },
      {
        provide: ConfigService,
        useValue: {
          get: jest.fn((key: keyof EnvConfig) =>
            key === 'NODE_ENV' ? nodeEnv : 'test-google-client-id',
          ),
        },
      },
      {
        provide: FoldersService,
        useValue: foldersServiceStub,
      },
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  configureApp(app, 'http://localhost:5173');
  await app.init();

  return { app, jwtService: moduleRef.get(JwtService) };
}

describe('AuthController & Protected Folder Routes', () => {
  it('authenticates via /api/auth/dev-login in development and grants access to /api/auth/me and protected folder routes', async () => {
    const verifier: GoogleTokenVerifier = { verifyIdToken: jest.fn() };
    const { app } = await createAuthTestApp('development', verifier);

    try {
      const unauthMe = await request(app.getHttpServer()).get('/api/auth/me');
      expect(unauthMe.status).toBe(401);

      const unauthExists = await request(app.getHttpServer()).get(
        '/api/folders/team-room/exists',
      );
      expect(unauthExists.status).toBe(401);

      const unauthCreate = await request(app.getHttpServer()).post(
        '/api/folders',
      );
      expect(unauthCreate.status).toBe(401);

      const loginRes = await request(app.getHttpServer())
        .post('/api/auth/dev-login')
        .send({ email: 'alice@sharemai.local', displayName: 'Alice' });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.accessToken).toBeTruthy();
      expect(loginRes.body.user.email).toBe('alice@sharemai.local');

      const meRes = await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${loginRes.body.accessToken}`);
      expect(meRes.status).toBe(200);
      expect(meRes.body.user.email).toBe('alice@sharemai.local');

      const authedExists = await request(app.getHttpServer())
        .get('/api/folders/team-room/exists')
        .set('Authorization', `Bearer ${loginRes.body.accessToken}`);
      expect(authedExists.status).toBe(200);
      expect(authedExists.body.exists).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('returns 404 for /api/auth/dev-login in production while allowing /api/auth/google', async () => {
    const verifier: GoogleTokenVerifier = {
      verifyIdToken: jest.fn(async (credential: string) => {
        if (credential !== 'good-google-id-token') {
          throw new Error('bad token');
        }
        return {
          googleSub: 'google-sub-prod-1',
          email: 'prod@example.com',
          displayName: 'Prod User',
          avatarUrl: 'https://example.com/avatar.png',
        };
      }),
    };
    const { app } = await createAuthTestApp('production', verifier);

    try {
      const devRes = await request(app.getHttpServer())
        .post('/api/auth/dev-login')
        .send({ email: 'alice@sharemai.local' });
      expect(devRes.status).toBe(404);

      // Even invalid/empty payloads must return 404 (guard runs before ValidationPipe)
      const invalidPayloadDevRes = await request(app.getHttpServer())
        .post('/api/auth/dev-login')
        .send({});
      expect(invalidPayloadDevRes.status).toBe(404);

      const googleRes = await request(app.getHttpServer())
        .post('/api/auth/google')
        .send({ credential: 'good-google-id-token' });
      expect(googleRes.status).toBe(200);
      expect(googleRes.body.user.email).toBe('prod@example.com');
      expect(googleRes.body.accessToken).toBeTruthy();
    } finally {
      await app.close();
    }
  });

  it('returns 404 for /api/auth/dev-login on arbitrary non-dev NODE_ENV values', async () => {
    const verifier: GoogleTokenVerifier = { verifyIdToken: jest.fn() };
    const { app } = await createAuthTestApp('staging', verifier);

    try {
      const res = await request(app.getHttpServer())
        .post('/api/auth/dev-login')
        .send({});
      expect(res.status).toBe(404);
    } finally {
      await app.close();
    }
  });
});

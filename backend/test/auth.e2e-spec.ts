import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { configureApp } from '../src/app.setup';
import {
  GOOGLE_TOKEN_VERIFIER,
  GoogleTokenVerifier,
} from '../src/auth/google-token-verifier.service';
import { UserEntity } from '../src/database/entities/user.entity';

describe('Authentication (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let storageDir: string;
  let AppModuleClass: typeof import('../src/app.module').AppModule;
  const savedEnv = { ...process.env };

  const mockGoogleVerifier: GoogleTokenVerifier = {
    verifyIdToken: jest.fn(async (credential: string) => {
      if (credential === 'valid-google-token-alice') {
        return {
          googleSub: 'google-sub-e2e-alice',
          email: 'Alice.OAuth@Example.com',
          displayName: 'Alice OAuth',
          avatarUrl: 'https://lh3.googleusercontent.com/alice.png',
        };
      }
      throw new UnauthorizedException('Invalid Google ID token');
    }),
  };

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sharemai-auth-e2e-'));
    process.env.NODE_ENV = 'test';
    process.env.PORT = '3000';
    process.env.DB_HOST = process.env.TEST_DB_HOST || '127.0.0.1';
    process.env.DB_PORT = process.env.TEST_DB_PORT || '5433';
    process.env.DB_USERNAME = process.env.TEST_DB_USERNAME || 'sharemai';
    process.env.DB_PASSWORD =
      process.env.TEST_DB_PASSWORD || 'sharemai_dev_password';
    process.env.DB_NAME = process.env.TEST_DB_NAME || 'sharemai';
    process.env.DB_SOCKET_PATH = '';
    process.env.STORAGE_DRIVER = 'local';
    process.env.LOCAL_STORAGE_DIR = storageDir;
    process.env.GCS_BUCKET_NAME = '';
    process.env.JWT_SECRET = 'e2e_jwt_secret_value_for_testing_12345';
    process.env.CLEANUP_SECRET = 'e2e_cleanup_secret_value_for_testing';
    process.env.GOOGLE_CLIENT_ID = 'e2e-client.apps.googleusercontent.com';
    process.env.FRONTEND_ORIGIN = 'http://localhost:5173';
    process.env.PUBLIC_API_URL = 'http://localhost:3000';
    process.env.ENABLE_LOCAL_CRON = 'false';

    const mod = await import('../src/app.module');
    AppModuleClass = mod.AppModule;
  }, 15_000);

  afterAll(async () => {
    await fs.rm(storageDir, { recursive: true, force: true });
    process.env = { ...savedEnv };
  });

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModuleClass],
    })
      .overrideProvider(GOOGLE_TOKEN_VERIFIER)
      .useValue(mockGoogleVerifier)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app, 'http://localhost:5173');
    await app.init();

    dataSource = app.get(DataSource);
    await dataSource.query('DELETE FROM "users"');
  }, 15_000);

  afterEach(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query('DELETE FROM "users"');
    }
    if (app) {
      await app.close();
    }
  });

  it('authenticates via Google OAuth, upserts user idempotently, and rejects forged tokens', async () => {
    const badRes = await request(app.getHttpServer())
      .post('/api/auth/google')
      .send({ credential: 'forged-google-token' });
    expect(badRes.status).toBe(401);

    const first = await request(app.getHttpServer())
      .post('/api/auth/google')
      .send({ credential: 'valid-google-token-alice' });
    expect(first.status).toBe(200);
    expect(first.body.user.email).toBe('alice.oauth@example.com');
    expect(first.body.user.displayName).toBe('Alice OAuth');

    const second = await request(app.getHttpServer())
      .post('/api/auth/google')
      .send({ credential: 'valid-google-token-alice' });
    expect(second.status).toBe(200);
    expect(second.body.user.id).toBe(first.body.user.id);
    expect(await dataSource.getRepository(UserEntity).count()).toBe(1);

    const meRes = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${first.body.accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.id).toBe(first.body.user.id);
  });

  it('rejects unauthenticated requests to protected routes with 401 and supports offline Dev Login in test mode', async () => {
    expect((await request(app.getHttpServer()).get('/api/auth/me')).status).toBe(
      401,
    );
    expect(
      (await request(app.getHttpServer()).get('/api/folders/any/exists')).status,
    ).toBe(401);
    expect((await request(app.getHttpServer()).post('/api/folders')).status).toBe(
      401,
    );

    const devRes = await request(app.getHttpServer())
      .post('/api/auth/dev-login')
      .send({ email: 'bob@sharemai.local', displayName: 'Bob Dev' });
    expect(devRes.status).toBe(200);
    expect(devRes.body.user.email).toBe('bob@sharemai.local');
  });
});

import { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { configureApp } from '../src/app.setup';
import { LOCAL_CLEANUP_CRON_NAME } from '../src/cleanup/cleanup.service';

describe('Internal cleanup (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let storageDir: string;
  let AppModuleClass: typeof import('../src/app.module').AppModule;
  const savedEnv = { ...process.env };
  const cleanupSecret = 'e2e_cleanup_secret_value_for_testing';

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'sharemai-cleanup-e2e-'),
    );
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
    process.env.CLEANUP_SECRET = cleanupSecret;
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
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app, 'http://localhost:5173');
    await app.init();

    dataSource = app.get(DataSource);
    await dataSource.query('DELETE FROM "folders"');
    await dataSource.query('DELETE FROM "users"');
  }, 15_000);

  afterEach(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query('DELETE FROM "folders"');
      await dataSource.query('DELETE FROM "users"');
    }
    if (app) {
      await app.close();
    }
  });

  it('rejects missing, wrong-length, and same-length invalid X-Cleanup-Secret with 401', async () => {
    await request(app.getHttpServer()).post('/api/internal/cleanup').expect(401);

    await request(app.getHttpServer())
      .post('/api/internal/cleanup')
      .set('X-Cleanup-Secret', 'wrong')
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/internal/cleanup')
      .set('X-Cleanup-Secret', 'z'.repeat(cleanupSecret.length))
      .expect(401);
  });

  it('returns 200 idempotent zero counts for permanent workspaces', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/internal/cleanup')
      .set('X-Cleanup-Secret', cleanupSecret)
      .expect(200);

    expect(res.body).toEqual({ deletedFolders: 0, deletedFiles: 0 });
  });

  it('stops the local cron job on bootstrap when ENABLE_LOCAL_CRON is false', () => {
    const schedulerRegistry = app.get(SchedulerRegistry);
    const job = schedulerRegistry.getCronJob(LOCAL_CLEANUP_CRON_NAME);
    expect(job.running).toBe(false);
  });
});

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
import { FileEntity } from '../src/database/entities/file.entity';
import { FolderEntity } from '../src/database/entities/folder.entity';
import {
  STORAGE_PROVIDER,
  StorageProvider,
} from '../src/storage/storage.interface';
import { signInDevUser } from './e2e-auth.helper';

async function clearDirectory(dir: string): Promise<void> {
  const entries = await fs.readdir(dir);
  await Promise.all(
    entries.map((entry) =>
      fs.rm(path.join(dir, entry), { recursive: true, force: true }),
    ),
  );
}

async function listFilesRecursively(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listFilesRecursively(fullPath)));
    } else {
      results.push(fullPath);
    }
  }
  return results;
}

describe('Internal cleanup (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let storageDir: string;
  let userToken: string;
  let AppModuleClass: typeof import('../src/app.module').AppModule;
  const savedEnv = { ...process.env };
  const cleanupSecret = 'e2e_cleanup_secret_value_for_testing';

  async function createTestFolder(
    name: string,
    fileNames: string[],
  ): Promise<FolderEntity> {
    const req = request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', name)
      .field('password', 'pass1234')
      .field('ttlMinutes', '1');
    for (const fileName of fileNames) {
      req.attach('files', Buffer.from(`content of ${fileName}`), fileName);
    }
    const res = await req;
    expect(res.status).toBe(201);

    return dataSource.getRepository(FolderEntity).findOneOrFail({
      where: { name },
      relations: { files: true },
    });
  }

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
    await clearDirectory(storageDir);
    const moduleRef = await Test.createTestingModule({
      imports: [AppModuleClass],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app, 'http://localhost:5173');
    await app.init();

    dataSource = app.get(DataSource);
    await dataSource.query('DELETE FROM "folders"');
    await dataSource.query('DELETE FROM "users"');
    userToken = await signInDevUser(app);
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
    const missing = await request(app.getHttpServer()).post(
      '/api/internal/cleanup',
    );
    expect(missing.status).toBe(401);

    const short = await request(app.getHttpServer())
      .post('/api/internal/cleanup')
      .set('X-Cleanup-Secret', 'wrong');
    expect(short.status).toBe(401);

    const sameLength = await request(app.getHttpServer())
      .post('/api/internal/cleanup')
      .set('X-Cleanup-Secret', 'z'.repeat(cleanupSecret.length));
    expect(sameLength.status).toBe(401);
  });

  it('deletes expired folders and storage files while keeping active folders, and is idempotent', async () => {
    const active = await createTestFolder('active_keep', ['keep.txt']);
    await createTestFolder('expired_one', ['old1.txt', 'old2.txt']);
    await createTestFolder('expired_two', ['old3.txt']);

    expect(await listFilesRecursively(storageDir)).toHaveLength(4);

    await dataSource.query(
      `UPDATE "folders" SET "expires_at" = NOW() - interval '1 minute' WHERE "name" IN ($1, $2)`,
      ['expired_one', 'expired_two'],
    );

    const storageProvider = app.get<StorageProvider>(STORAGE_PROVIDER);
    const folderRepo = dataSource.getRepository(FolderEntity);
    const originalDeleteObjects =
      storageProvider.deleteObjects.bind(storageProvider);
    const originalDeleteRow = folderRepo.delete.bind(folderRepo);
    const events: string[] = [];
    const storageSpy = jest
      .spyOn(storageProvider, 'deleteObjects')
      .mockImplementation(async (keys) => {
        events.push('delete-storage');
        return originalDeleteObjects(keys);
      });
    const dbSpy = jest
      .spyOn(folderRepo, 'delete')
      .mockImplementation(async (criteria) => {
        events.push('delete-db');
        return originalDeleteRow(criteria);
      });

    const firstRun = await request(app.getHttpServer())
      .post('/api/internal/cleanup')
      .set('X-Cleanup-Secret', cleanupSecret);

    storageSpy.mockRestore();
    dbSpy.mockRestore();

    expect(firstRun.status).toBe(200);
    expect(firstRun.body).toEqual({ deletedFolders: 2, deletedFiles: 3 });
    expect(events).toEqual([
      'delete-storage',
      'delete-db',
      'delete-storage',
      'delete-db',
    ]);

    const remainingFolders = await dataSource.getRepository(FolderEntity).find();
    expect(remainingFolders.map((f) => f.name)).toEqual(['active_keep']);

    const remainingFiles = await dataSource.getRepository(FileEntity).find();
    expect(remainingFiles).toHaveLength(1);
    expect(remainingFiles[0].folderId).toBe(active.id);

    const remainingDiskFiles = await listFilesRecursively(storageDir);
    expect(remainingDiskFiles).toHaveLength(1);
    expect(remainingDiskFiles[0]).toContain('keep.txt');

    // Idempotent second execution
    const secondRun = await request(app.getHttpServer())
      .post('/api/internal/cleanup')
      .set('X-Cleanup-Secret', cleanupSecret);

    expect(secondRun.status).toBe(200);
    expect(secondRun.body).toEqual({ deletedFolders: 0, deletedFiles: 0 });
  });

  it('succeeds idempotently even if an expired physical file was already removed from disk', async () => {
    const expired = await createTestFolder('missing_disk_cleanup', [
      'gone.txt',
    ]);
    await fs.rm(path.join(storageDir, expired.files[0].storageKey), {
      force: true,
    });
    await dataSource.query(
      `UPDATE "folders" SET "expires_at" = NOW() - interval '1 minute' WHERE "id" = $1`,
      [expired.id],
    );

    const res = await request(app.getHttpServer())
      .post('/api/internal/cleanup')
      .set('X-Cleanup-Secret', cleanupSecret);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deletedFolders: 1, deletedFiles: 1 });
    expect(await dataSource.getRepository(FolderEntity).count()).toBe(0);
  });

  it('stops the local cron job on bootstrap when ENABLE_LOCAL_CRON is false', () => {
    const schedulerRegistry = app.get(SchedulerRegistry);
    const job = schedulerRegistry.getCronJob(LOCAL_CLEANUP_CRON_NAME);
    expect(job.running).toBe(false);
  });
});

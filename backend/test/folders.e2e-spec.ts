import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { configureApp } from '../src/app.setup';
import { MAX_FILE_SIZE_BYTES } from '../src/common/constants';
import { FolderEntity } from '../src/database/entities/folder.entity';
import { signInDevUser } from './e2e-auth.helper';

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

async function clearDirectory(dir: string): Promise<void> {
  const entries = await fs.readdir(dir);
  await Promise.all(
    entries.map((entry) =>
      fs.rm(path.join(dir, entry), { recursive: true, force: true }),
    ),
  );
}

describe('Folders creation (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let storageDir: string;
  let userToken: string;
  let AppModuleClass: typeof import('../src/app.module').AppModule;
  const savedEnv = { ...process.env };

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sharemai-e2e-'));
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
    process.env.FRONTEND_ORIGIN = 'http://localhost:5173';
    process.env.PUBLIC_API_URL = 'http://localhost:3000';
    process.env.ENABLE_LOCAL_CRON = 'false';

    // ConfigModule.forRoot runs validateEnv once at module import time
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

  it('creates a one-shot folder with bcrypt hash and persists files on disk', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', '  demo-folder_01  ')
      .field('password', 'pass1234')
      .field('ttlMinutes', '5')
      .attach('files', Buffer.from('hello world'), 'hello.txt')
      .attach('files', Buffer.from('second file'), 'second.txt');

    expect(res.status).toBe(201);
    expect(res.body.folderName).toBe('demo-folder_01');
    expect(res.body.ttlMinutes).toBe(5);
    expect(res.body.fileCount).toBe(2);
    expect(new Date(res.body.expiresAt).getTime()).toBeGreaterThan(Date.now());

    const folder = await dataSource.getRepository(FolderEntity).findOne({
      where: { name: 'demo-folder_01' },
      relations: { files: true },
    });
    expect(folder).not.toBeNull();
    expect(folder!.files).toHaveLength(2);
    expect(folder!.passwordHash).not.toBe('pass1234');
    expect(await bcrypt.compare('pass1234', folder!.passwordHash)).toBe(true);

    const diskFiles = await listFilesRecursively(storageDir);
    expect(diskFiles).toHaveLength(2);
  });

  it('rejects files larger than 5 MB with 413', async () => {
    const oversize = Buffer.alloc(MAX_FILE_SIZE_BYTES + 1, 1);

    const res = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', 'too_big_file')
      .field('password', 'pass1234')
      .field('ttlMinutes', '5')
      .attach('files', oversize, 'big.bin');

    expect(res.status).toBe(413);
    expect(await listFilesRecursively(storageDir)).toHaveLength(0);
  });

  it('rejects more than 5 files, 0 files, and 0-byte files', async () => {
    const sixFiles = request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', 'six_files_test')
      .field('password', 'pass1234')
      .field('ttlMinutes', '5');
    for (let i = 1; i <= 6; i++) {
      sixFiles.attach('files', Buffer.from(`f${i}`), `f${i}.txt`);
    }
    const sixRes = await sixFiles;
    expect(sixRes.status).toBe(400);

    const zeroFilesRes = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', 'zero_files_test')
      .field('password', 'pass1234')
      .field('ttlMinutes', '5');
    expect(zeroFilesRes.status).toBe(400);

    const emptyFileRes = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', 'empty_file_test')
      .field('password', 'pass1234')
      .field('ttlMinutes', '5')
      .attach('files', Buffer.alloc(0), 'empty.txt');
    expect(emptyFileRes.status).toBe(400);
  });

  it('rejects invalid TTL values outside 1, 2, 5, 10', async () => {
    for (const badTtl of ['3', '0', '15', 'abc']) {
      const res = await request(app.getHttpServer())
        .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
        .field('name', 'valid_name')
        .field('password', 'pass1234')
        .field('ttlMinutes', badTtl)
        .attach('files', Buffer.from('x'), 'a.txt');
      expect(res.status).toBe(400);
    }
  });

  it('rejects invalid folder names and short passwords', async () => {
    for (const badName of ['ab', 'bad name!', 'no/slash']) {
      const res = await request(app.getHttpServer())
        .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
        .field('name', badName)
        .field('password', 'pass1234')
        .field('ttlMinutes', '1')
        .attach('files', Buffer.from('x'), 'a.txt');
      expect(res.status).toBe(400);
    }

    const shortPassRes = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', 'valid_name')
      .field('password', '123')
      .field('ttlMinutes', '1')
      .attach('files', Buffer.from('x'), 'a.txt');
    expect(shortPassRes.status).toBe(400);
  });

  it('returns 409 for active duplicate name and allows reusing expired name after purge', async () => {
    const first = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', 'dup_name')
      .field('password', 'pass1234')
      .field('ttlMinutes', '1')
      .attach('files', Buffer.from('old content'), 'old.txt');
    expect(first.status).toBe(201);

    const oldDiskFiles = await listFilesRecursively(storageDir);
    expect(oldDiskFiles).toHaveLength(1);

    const activeDup = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', 'dup_name')
      .field('password', 'pass1234')
      .field('ttlMinutes', '1')
      .attach('files', Buffer.from('new content'), 'new.txt');
    expect(activeDup.status).toBe(409);

    // Expire existing folder in DB
    await dataSource.query(
      `UPDATE "folders" SET "expires_at" = NOW() - interval '1 minute' WHERE "name" = $1`,
      ['dup_name'],
    );

    const reuse = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', 'dup_name')
      .field('password', 'newpass')
      .field('ttlMinutes', '2')
      .attach('files', Buffer.from('fresh content'), 'fresh.txt');
    expect(reuse.status).toBe(201);

    const newDiskFiles = await listFilesRecursively(storageDir);
    expect(newDiskFiles).toHaveLength(1);
    expect(newDiskFiles[0]).not.toBe(oldDiskFiles[0]);
    expect(newDiskFiles[0]).toContain('fresh.txt');
  });

  it('rolls back uploaded storage files if the DB transaction fails', async () => {
    const spy = jest
      .spyOn(dataSource, 'transaction')
      .mockRejectedValueOnce(new Error('forced transaction failure'));

    const res = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', 'tx_rollback')
      .field('password', 'pass1234')
      .field('ttlMinutes', '5')
      .attach('files', Buffer.from('should vanish'), 'vanish.txt');

    expect(res.status).toBe(500);
    expect(await listFilesRecursively(storageDir)).toHaveLength(0);
    spy.mockRestore();
  });

  it('rate-limits POST /api/folders to 5 requests per minute per IP', async () => {
    const server = app.getHttpServer();
    for (let i = 1; i <= 5; i++) {
      const res = await request(server)
        .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
        .field('name', `rate_folder_${i}`)
        .field('password', 'pass1234')
        .field('ttlMinutes', '1')
        .attach('files', Buffer.from('ok'), 'ok.txt');
      expect(res.status).toBe(201);
    }

    const blocked = await request(server)
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', 'rate_folder_6')
      .field('password', 'pass1234')
      .field('ttlMinutes', '1')
      .attach('files', Buffer.from('ok'), 'ok.txt');
    expect(blocked.status).toBe(429);
  });
});

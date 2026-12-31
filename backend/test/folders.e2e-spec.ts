import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { configureApp } from '../src/app.setup';
import {
  MAX_ACTIVE_FILES_PER_ROOM,
  MAX_FILE_SIZE_BYTES,
  MAX_ROOM_STORAGE_BYTES,
} from '../src/common/constants';
import { FileEntity } from '../src/database/entities/file.entity';
import { FolderEntity } from '../src/database/entities/folder.entity';
import { FileInspectionDispatcher } from '../src/messaging/file-inspection.dispatcher';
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

describe('Permanent workspace creation & FinOps quotas (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let storageDir: string;
  let aliceToken: string;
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
    aliceToken = await signInDevUser(app, 'alice@sharemai.local', 'Alice');
  }, 15_000);

  afterEach(async () => {
    if (app) {
      await app.get(FileInspectionDispatcher).waitForPendingLocalInspections();
    }
    if (dataSource?.isInitialized) {
      await dataSource.query('DELETE FROM "notifications"');
      await dataSource.query('DELETE FROM "folders"');
      await dataSource.query('DELETE FROM "users"');
    }
    if (app) {
      await app.close();
    }
  });

  it('creates an empty private permanent room without password or files', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', '  empty-room_01  ')
      .field('description', 'Team workspace for sprint docs')
      .field('isSearchable', 'false');

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      name: 'empty-room_01',
      description: 'Team workspace for sprint docs',
      isSearchable: false,
      role: 'OWNER',
      fileCount: 0,
      usedStorageBytes: 0,
      maxStorageBytes: MAX_ROOM_STORAGE_BYTES,
    });

    const folder = await dataSource.getRepository(FolderEntity).findOneByOrFail({
      name: 'empty-room_01',
    });
    expect(folder.passwordHash).toBeNull();
    expect(await listFilesRecursively(storageDir)).toHaveLength(0);
  });

  it('creates a searchable room with hashed guest password, initial files, and initial members', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'demo-folder_01')
      .field('description', 'Shared docs')
      .field('isSearchable', 'true')
      .field('password', 'pass1234')
      .field(
        'members',
        JSON.stringify([{ email: 'bob@sharemai.local', role: 'EDITOR' }]),
      )
      .attach('files', Buffer.from('hello world'), 'hello.txt')
      .attach('files', Buffer.from('second file'), 'second.txt');

    expect(res.status).toBe(201);
    expect(res.body.name).toBe('demo-folder_01');
    expect(res.body.fileCount).toBe(2);
    expect(res.body.memberCount).toBe(1);
    expect(res.body.usedStorageBytes).toBe(22);

    const folder = await dataSource.getRepository(FolderEntity).findOne({
      where: { name: 'demo-folder_01' },
      relations: { files: true, members: true },
    });
    expect(folder).not.toBeNull();
    expect(folder!.files).toHaveLength(2);
    expect(folder!.members).toHaveLength(1);
    expect(folder!.passwordHash).not.toBe('pass1234');
    expect(await bcrypt.compare('pass1234', folder!.passwordHash!)).toBe(true);

    const diskFiles = await listFilesRecursively(storageDir);
    expect(diskFiles).toHaveLength(2);
  });

  it('returns 409 Conflict for duplicate room names', async () => {
    const first = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'dup_room')
      .field('isSearchable', 'false');
    expect(first.status).toBe(201);

    const duplicate = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'dup_room')
      .field('isSearchable', 'false');
    expect(duplicate.status).toBe(409);
  });

  it('rejects files larger than 10 MB with 413, more than 5 files and 0-byte files with 400', async () => {
    const oversize = Buffer.alloc(MAX_FILE_SIZE_BYTES + 1, 1);
    const bigRes = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'too_big_file')
      .field('isSearchable', 'false')
      .attach('files', oversize, 'big.bin');
    expect(bigRes.status).toBe(413);
    expect(await listFilesRecursively(storageDir)).toHaveLength(0);

    const sixFiles = request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'six_files_test')
      .field('isSearchable', 'false');
    for (let i = 1; i <= 6; i++) {
      sixFiles.attach('files', Buffer.from(`f${i}`), `f${i}.txt`);
    }
    expect((await sixFiles).status).toBe(400);

    const emptyFileRes = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'empty_file_test')
      .field('isSearchable', 'false')
      .attach('files', Buffer.alloc(0), 'empty.txt');
    expect(emptyFileRes.status).toBe(400);
  });

  it('enforces 50-file cap and 100 MB storage cap with 413 and remaining quota details', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'quota_room')
      .field('isSearchable', 'false');
    expect(created.status).toBe(201);

    const folder = await dataSource.getRepository(FolderEntity).findOneByOrFail({
      name: 'quota_room',
    });

    // Seed 10 synthetic file rows totaling 99.9 MB (leaving 100 KB)
    const fileRepo = dataSource.getRepository(FileEntity);
    const seedBytes = MAX_ROOM_STORAGE_BYTES - 1024;
    const perRow = Math.floor(seedBytes / 10);
    const remainder = seedBytes - perRow * 10;
    const seededFiles = Array.from({ length: 10 }, (_, idx) =>
      fileRepo.create({
        folderId: folder.id,
        uploadedByUserId: folder.ownerId,
        originalName: `seed-${idx}.bin`,
        description: '',
        storageKey: `rooms/${folder.id}/seed-${idx}.bin`,
        mimeType: 'application/octet-stream',
        sizeBytes: idx === 0 ? perRow + remainder : perRow,
      }),
    );
    await fileRepo.save(seededFiles);

    // Uploading 2048 bytes pushes past 100 MB -> 413 with remainingStorageBytes: 1024
    const capRes = await request(app.getHttpServer())
      .post('/api/folders/quota_room/files')
      .set('Authorization', `Bearer ${aliceToken}`)
      .attach('files', Buffer.alloc(2048, 65), 'overflow.bin');

    expect(capRes.status).toBe(413);
    expect(capRes.body.remainingStorageBytes).toBe(1024);
    expect(capRes.body.maxStorageBytes).toBe(MAX_ROOM_STORAGE_BYTES);
    expect(await listFilesRecursively(storageDir)).toHaveLength(0);

    // Replace with 50 tiny files -> next upload exceeds 50-file cap -> 413
    await fileRepo.delete({ folderId: folder.id });
    const fiftyFiles = Array.from({ length: MAX_ACTIVE_FILES_PER_ROOM }, (_, i) =>
      fileRepo.create({
        folderId: folder.id,
        uploadedByUserId: folder.ownerId,
        originalName: `tiny-${i}.txt`,
        description: '',
        storageKey: `rooms/${folder.id}/tiny-${i}.txt`,
        mimeType: 'text/plain',
        sizeBytes: 10,
      }),
    );
    await fileRepo.save(fiftyFiles);

    const fileCountCapRes = await request(app.getHttpServer())
      .post('/api/folders/quota_room/files')
      .set('Authorization', `Bearer ${aliceToken}`)
      .attach('files', Buffer.from('51st'), 'fifty-first.txt');

    expect(fileCountCapRes.status).toBe(413);
    expect(fileCountCapRes.body.remainingFileSlots).toBe(0);
    expect(await listFilesRecursively(storageDir)).toHaveLength(0);
  });

  it('rejects invalid room names and short/missing guest passwords on searchable rooms', async () => {
    for (const badName of ['ab', 'bad name!', 'no/slash']) {
      const res = await request(app.getHttpServer())
        .post('/api/folders')
        .set('Authorization', `Bearer ${aliceToken}`)
        .field('name', badName)
        .field('isSearchable', 'false');
      expect(res.status).toBe(400);
    }

    const shortPassRes = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'searchable_short')
      .field('isSearchable', 'true')
      .field('password', '123');
    expect(shortPassRes.status).toBe(400);
  });

  it('rolls back uploaded storage files if the DB transaction fails', async () => {
    const spy = jest
      .spyOn(dataSource, 'transaction')
      .mockRejectedValueOnce(new Error('forced transaction failure'));

    const res = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'tx_rollback')
      .field('isSearchable', 'false')
      .attach('files', Buffer.from('should vanish'), 'vanish.txt');

    expect(res.status).toBe(500);
    expect(await listFilesRecursively(storageDir)).toHaveLength(0);
    spy.mockRestore();
  });

  it('rate-limits POST /api/folders to 10 requests per minute per IP', async () => {
    const server = app.getHttpServer();
    for (let i = 1; i <= 10; i++) {
      const res = await request(server)
        .post('/api/folders')
        .set('Authorization', `Bearer ${aliceToken}`)
        .field('name', `rate_folder_${i}`)
        .field('isSearchable', 'false');
      expect(res.status).toBe(201);
    }

    const blocked = await request(server)
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'rate_folder_11')
      .field('isSearchable', 'false');
    expect(blocked.status).toBe(429);
  });
});

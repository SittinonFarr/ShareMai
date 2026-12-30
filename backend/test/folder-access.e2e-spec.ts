import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { configureApp } from '../src/app.setup';
import { FolderEntity } from '../src/database/entities/folder.entity';
import { signInDevUser } from './e2e-auth.helper';

async function clearDirectory(dir: string): Promise<void> {
  const entries = await fs.readdir(dir);
  await Promise.all(
    entries.map((entry) =>
      fs.rm(path.join(dir, entry), { recursive: true, force: true }),
    ),
  );
}

describe('Folder access (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let storageDir: string;
  let userToken: string;
  let AppModuleClass: typeof import('../src/app.module').AppModule;
  const savedEnv = { ...process.env };
  const jwtSecret = 'e2e_jwt_secret_value_for_testing_12345';
  const jwtService = new JwtService({ secret: jwtSecret });

  async function createTestFolder(
    name: string,
    password = 'secretPassword',
    ttlMinutes = '1',
    files: Array<{ name: string; content: string }> = [
      { name: 'hello.txt', content: 'hello world' },
    ],
  ) {
    const req = request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', name)
      .field('password', password)
      .field('ttlMinutes', ttlMinutes);
    for (const file of files) {
      req.attach('files', Buffer.from(file.content), file.name);
    }
    const res = await req;
    expect(res.status).toBe(201);
    return res.body;
  }

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'sharemai-access-e2e-'),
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
    process.env.JWT_SECRET = jwtSecret;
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

  describe('GET /api/folders/:name/exists', () => {
    it('returns 200 with strictly exists and expiresAt for an active folder', async () => {
      const created = await createTestFolder('active_folder');

      const res = await request(app.getHttpServer())
        .get('/api/folders/active_folder/exists')
        .set('Authorization', `Bearer ${userToken}`);

      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual(['exists', 'expiresAt']);
      expect(res.body.exists).toBe(true);
      expect(res.body.expiresAt).toBe(created.expiresAt);
    });

    it('returns 404 for a missing folder', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/folders/does_not_exist/exists')
        .set('Authorization', `Bearer ${userToken}`);

      expect(res.status).toBe(404);
    });

    it('returns 404 immediately when folder is logically expired', async () => {
      await createTestFolder('expired_exists');
      await dataSource.query(
        `UPDATE "folders" SET "expires_at" = NOW() - interval '1 second' WHERE "name" = $1`,
        ['expired_exists'],
      );

      const res = await request(app.getHttpServer())
        .get('/api/folders/expired_exists/exists')
        .set('Authorization', `Bearer ${userToken}`);

      expect(res.status).toBe(404);
    });
  });

  describe('POST /api/folders/:name/verify', () => {
    it('returns 404 for missing or logically expired folders', async () => {
      const missingRes = await request(app.getHttpServer())
        .post('/api/folders/missing_verify/verify')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ password: 'secretPassword' });
      expect(missingRes.status).toBe(404);

      await createTestFolder('expired_verify');
      await dataSource.query(
        `UPDATE "folders" SET "expires_at" = NOW() - interval '1 second' WHERE "name" = $1`,
        ['expired_verify'],
      );

      const expiredRes = await request(app.getHttpServer())
        .post('/api/folders/expired_verify/verify')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ password: 'secretPassword' });
      expect(expiredRes.status).toBe(404);
    });

    it('returns 401 for wrong password including short wrong password', async () => {
      await createTestFolder('pw_check', 'correctPass');

      const wrongRes = await request(app.getHttpServer())
        .post('/api/folders/pw_check/verify')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ password: 'wrongPassword' });
      expect(wrongRes.status).toBe(401);

      const shortWrongRes = await request(app.getHttpServer())
        .post('/api/folders/pw_check/verify')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ password: 'ab' });
      expect(shortWrongRes.status).toBe(401);
    });

    it('returns 200 with a folder-scoped JWT matching remaining folder lifetime', async () => {
      const created = await createTestFolder('unlock_ok', 'correctPass', '1');
      const folder = await dataSource.getRepository(FolderEntity).findOneByOrFail({
        name: 'unlock_ok',
      });

      const res = await request(app.getHttpServer())
        .post('/api/folders/unlock_ok/verify')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ password: 'correctPass' });

      expect(res.status).toBe(200);
      expect(res.body.expiresAt).toBe(created.expiresAt);
      expect(typeof res.body.accessToken).toBe('string');

      const payload = jwtService.verify<{
        folderId: string;
        folderName: string;
        iat: number;
        exp: number;
      }>(res.body.accessToken);
      expect(payload.folderId).toBe(folder.id);
      expect(payload.folderName).toBe('unlock_ok');
      const lifetime = payload.exp - payload.iat;
      expect(lifetime).toBeGreaterThanOrEqual(55);
      expect(lifetime).toBeLessThanOrEqual(65);
    });

    it('enforces a minimum 5-second JWT lifetime when folder is nearly expired', async () => {
      await createTestFolder('nearly_expired', 'correctPass', '1');
      await dataSource.query(
        `UPDATE "folders" SET "expires_at" = NOW() + interval '2 seconds' WHERE "name" = $1`,
        ['nearly_expired'],
      );

      const res = await request(app.getHttpServer())
        .post('/api/folders/nearly_expired/verify')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ password: 'correctPass' });

      expect(res.status).toBe(200);
      const payload = jwtService.verify<{ iat: number; exp: number }>(
        res.body.accessToken,
      );
      expect(payload.exp - payload.iat).toBeGreaterThanOrEqual(5);
    });

    it('rate-limits POST /api/folders/:name/verify to 10 requests per minute per IP', async () => {
      await createTestFolder('rate_verify', 'correctPass', '1');
      const server = app.getHttpServer();

      for (let i = 1; i <= 10; i++) {
        const res = await request(server)
          .post('/api/folders/rate_verify/verify')
        .set('Authorization', `Bearer ${userToken}`)
          .send({ password: `wrong_${i}` });
        expect(res.status).toBe(401);
      }

      const blocked = await request(server)
        .post('/api/folders/rate_verify/verify')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ password: 'wrong_11' });
      expect(blocked.status).toBe(429);
    });
  });

  describe('GET /api/folders/:name/files', () => {
    it('returns 401 when Bearer token is missing or invalid', async () => {
      await createTestFolder('files_auth_check', 'correctPass');

      const missingRes = await request(app.getHttpServer()).get(
        '/api/folders/files_auth_check/files',
      );
      expect(missingRes.status).toBe(401);

      const badTokenRes = await request(app.getHttpServer())
        .get('/api/folders/files_auth_check/files')
        .set('Authorization', 'Bearer not-a-valid-jwt');
      expect(badTokenRes.status).toBe(401);
    });

    it('rejects cross-folder JWT access with 403', async () => {
      await createTestFolder('folder_a', 'passA');
      await createTestFolder('folder_b', 'passB');

      const verifyRes = await request(app.getHttpServer())
        .post('/api/folders/folder_a/verify')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ password: 'passA' });
      expect(verifyRes.status).toBe(200);

      const res = await request(app.getHttpServer())
        .get('/api/folders/folder_b/files')
        .set('Authorization', `Bearer ${verifyRes.body.accessToken}`);
      expect(res.status).toBe(403);
    });

    it('returns 200 with sanitized file list for an active unlocked folder', async () => {
      const created = await createTestFolder('files_ok', 'correctPass', '2', [
        { name: 'first.txt', content: 'abc' },
        { name: 'second.txt', content: 'defgh' },
      ]);

      const verifyRes = await request(app.getHttpServer())
        .post('/api/folders/files_ok/verify')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ password: 'correctPass' });
      expect(verifyRes.status).toBe(200);

      const res = await request(app.getHttpServer())
        .get('/api/folders/files_ok/files')
        .set('Authorization', `Bearer ${verifyRes.body.accessToken}`);

      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual([
        'expiresAt',
        'files',
        'folderName',
      ]);
      expect(res.body.folderName).toBe('files_ok');
      expect(res.body.expiresAt).toBe(created.expiresAt);
      expect(res.body.files).toHaveLength(2);
      for (const file of res.body.files) {
        expect(Object.keys(file).sort()).toEqual([
          'id',
          'mimeType',
          'originalName',
          'sizeBytes',
        ]);
        expect(file.storageKey).toBeUndefined();
        expect(file.folderId).toBeUndefined();
      }
      expect(res.body.files.map((f: { originalName: string }) => f.originalName).sort()).toEqual([
        'first.txt',
        'second.txt',
      ]);
    });

    it('returns 404 immediately when folder expires even with a valid JWT', async () => {
      await createTestFolder('files_expired', 'correctPass');
      const verifyRes = await request(app.getHttpServer())
        .post('/api/folders/files_expired/verify')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ password: 'correctPass' });
      expect(verifyRes.status).toBe(200);

      await dataSource.query(
        `UPDATE "folders" SET "expires_at" = NOW() - interval '1 second' WHERE "name" = $1`,
        ['files_expired'],
      );

      const res = await request(app.getHttpServer())
        .get('/api/folders/files_expired/files')
        .set('Authorization', `Bearer ${verifyRes.body.accessToken}`);
      expect(res.status).toBe(404);
    });

    it('rejects old JWT with 404 after folder expires and name is reused', async () => {
      await createTestFolder('reused_name', 'oldPass', '1', [
        { name: 'old.txt', content: 'old' },
      ]);
      const oldVerify = await request(app.getHttpServer())
        .post('/api/folders/reused_name/verify')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ password: 'oldPass' });
      expect(oldVerify.status).toBe(200);

      await dataSource.query(
        `UPDATE "folders" SET "expires_at" = NOW() - interval '1 second' WHERE "name" = $1`,
        ['reused_name'],
      );

      await createTestFolder('reused_name', 'newPass', '1', [
        { name: 'new.txt', content: 'new' },
      ]);

      const res = await request(app.getHttpServer())
        .get('/api/folders/reused_name/files')
        .set('Authorization', `Bearer ${oldVerify.body.accessToken}`);
      expect(res.status).toBe(404);
    });
  });
});

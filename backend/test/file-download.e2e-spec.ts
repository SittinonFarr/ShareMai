import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { configureApp } from '../src/app.setup';
import { FileEntity } from '../src/database/entities/file.entity';
import { FileInspectionDispatcher } from '../src/messaging/file-inspection.dispatcher';
import { signInDevUser } from './e2e-auth.helper';

async function clearDirectory(dir: string): Promise<void> {
  const entries = await fs.readdir(dir);
  await Promise.all(
    entries.map((entry) =>
      fs.rm(path.join(dir, entry), { recursive: true, force: true }),
    ),
  );
}

describe('File download (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let storageDir: string;
  let aliceToken: string;
  let bobToken: string;
  let AppModuleClass: typeof import('../src/app.module').AppModule;
  const savedEnv = { ...process.env };
  const jwtSecret = 'e2e_jwt_secret_value_for_testing_12345';
  const jwtService = new JwtService({ secret: jwtSecret });

  async function createSearchableRoom(
    name: string,
    password = 'secretPassword',
    file: { name: string; content: string; contentType?: string } = {
      name: 'hello.txt',
      content: 'hello download world',
    },
  ): Promise<{
    guestToken: string;
    fileId: string;
    storageKey: string;
  }> {
    const created = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', name)
      .field('isSearchable', 'true')
      .field('password', password)
      .attach('files', Buffer.from(file.content), {
        filename: file.name,
        contentType: file.contentType ?? 'text/plain',
      });
    expect(created.status).toBe(201);
    await app.get(FileInspectionDispatcher).waitForPendingLocalInspections();

    const verified = await request(app.getHttpServer())
      .post(`/api/folders/${name}/verify`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ password });
    expect(verified.status).toBe(200);

    const roomRes = await request(app.getHttpServer())
      .get(`/api/folders/${name}`)
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(roomRes.status).toBe(200);

    const fileId = roomRes.body.files[0].id as string;
    const dbFile = await dataSource
      .getRepository(FileEntity)
      .findOneByOrFail({ id: fileId });

    return {
      guestToken: verified.body.roomAccessToken as string,
      fileId,
      storageKey: dbFile.storageKey,
    };
  }

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'sharemai-download-e2e-'),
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
    bobToken = await signInDevUser(app, 'bob@sharemai.local', 'Bob');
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

  describe('GET /api/folders/:name/files/:fileId/download', () => {
    it('enforces auth (401), cross-room guest token rejection (403), and allows owner & unlocked guest download', async () => {
      const roomA = await createSearchableRoom('dl_auth_a');
      const roomB = await createSearchableRoom('dl_auth_b');

      await request(app.getHttpServer())
        .get(`/api/folders/dl_auth_a/files/${roomA.fileId}/download`)
        .expect(401);

      // Guest token for roomA cannot access roomB
      await request(app.getHttpServer())
        .get(`/api/folders/dl_auth_b/files/${roomB.fileId}/download`)
        .set('Authorization', `Bearer ${bobToken}`)
        .set('X-Room-Token', roomA.guestToken)
        .expect(403);

      // Owner downloads directly without X-Room-Token
      const ownerRes = await request(app.getHttpServer())
        .get(`/api/folders/dl_auth_a/files/${roomA.fileId}/download`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(200);
      expect(ownerRes.body.expiresInSeconds).toBe(60);
      expect(ownerRes.body.downloadUrl).toContain('/api/files/local-download?token=');

      // Guest downloads with valid X-Room-Token
      const guestRes = await request(app.getHttpServer())
        .get(`/api/folders/dl_auth_a/files/${roomA.fileId}/download`)
        .set('Authorization', `Bearer ${bobToken}`)
        .set('X-Room-Token', roomA.guestToken)
        .expect(200);
      expect(guestRes.body.expiresInSeconds).toBe(60);
    });

    it('rejects downloading a fileId from another room or malformed UUID with 404', async () => {
      const roomA = await createSearchableRoom('dl_owner_a');
      const roomB = await createSearchableRoom('dl_owner_b');

      await request(app.getHttpServer())
        .get(`/api/folders/dl_owner_a/files/${roomB.fileId}/download`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(404);

      await request(app.getHttpServer())
        .get('/api/folders/dl_owner_a/files/not-a-uuid/download')
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(404);
    });
  });

  describe('GET /api/files/local-download', () => {
    it('streams exact bytes with attachment, nosniff, and octet-stream headers', async () => {
      const room = await createSearchableRoom('dl_stream', 'secret', {
        name: 'report.txt',
        content: 'ShareMai verified attachment payload',
        contentType: 'text/plain',
      });

      const urlRes = await request(app.getHttpServer())
        .get(`/api/folders/dl_stream/files/${room.fileId}/download`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(200);

      const parsed = new URL(urlRes.body.downloadUrl as string);
      const downloadRes = await request(app.getHttpServer())
        .get(`${parsed.pathname}${parsed.search}`)
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => callback(null, Buffer.concat(chunks)));
        });

      expect(downloadRes.status).toBe(200);
      expect(downloadRes.headers['content-disposition']).toContain(
        'attachment; filename="report.txt"',
      );
      expect(downloadRes.headers['x-content-type-options']).toBe('nosniff');
      expect(downloadRes.headers['content-type']).toBe(
        'application/octet-stream',
      );
      expect((downloadRes.body as Buffer).toString('utf8')).toBe(
        'ShareMai verified attachment payload',
      );
    });

    it('blocks path traversal outside storage directory with 403', async () => {
      const decoyName = `sharemai-decoy-${Date.now()}.txt`;
      const decoyPath = path.resolve(storageDir, '..', decoyName);
      await fs.writeFile(decoyPath, 'TOP SECRET DECOY');

      try {
        const traversalToken = jwtService.sign(
          {
            storageKey: `../${decoyName}`,
            originalName: 'decoy.txt',
            purpose: 'local-download',
          },
          { expiresIn: 60 },
        );

        const res = await request(app.getHttpServer()).get(
          `/api/files/local-download?token=${encodeURIComponent(traversalToken)}`,
        );

        expect(res.status).toBe(403);
        expect(res.text).not.toContain('TOP SECRET DECOY');
      } finally {
        await fs.rm(decoyPath, { force: true });
      }
    });
  });
});

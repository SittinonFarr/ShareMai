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
  let userToken: string;
  let AppModuleClass: typeof import('../src/app.module').AppModule;
  const savedEnv = { ...process.env };
  const jwtSecret = 'e2e_jwt_secret_value_for_testing_12345';
  const jwtService = new JwtService({ secret: jwtSecret });

  async function createAndUnlockFolder(
    name: string,
    password = 'secretPassword',
    file: { name: string; content: string; contentType?: string } = {
      name: 'hello.txt',
      content: 'hello download world',
    },
  ): Promise<{
    accessToken: string;
    fileId: string;
    storageKey: string;
  }> {
    const req = request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .field('name', name)
      .field('password', password)
      .field('ttlMinutes', '1')
      .attach('files', Buffer.from(file.content), {
        filename: file.name,
        contentType: file.contentType ?? 'text/plain',
      });
    const created = await req;
    expect(created.status).toBe(201);

    const verified = await request(app.getHttpServer())
      .post(`/api/folders/${name}/verify`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ password });
    expect(verified.status).toBe(200);

    const filesRes = await request(app.getHttpServer())
      .get(`/api/folders/${name}/files`)
      .set('Authorization', `Bearer ${verified.body.accessToken}`);
    expect(filesRes.status).toBe(200);

    const fileId = filesRes.body.files[0].id as string;
    const dbFile = await dataSource
      .getRepository(FileEntity)
      .findOneByOrFail({ id: fileId });

    return {
      accessToken: verified.body.accessToken as string,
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

  describe('GET /api/folders/:name/files/:fileId/download', () => {
    it('enforces Bearer auth (401) and cross-folder JWT rejection (403)', async () => {
      const folderA = await createAndUnlockFolder('dl_auth_a');
      const folderB = await createAndUnlockFolder('dl_auth_b');

      const noAuth = await request(app.getHttpServer()).get(
        `/api/folders/dl_auth_a/files/${folderA.fileId}/download`,
      );
      expect(noAuth.status).toBe(401);

      const crossFolder = await request(app.getHttpServer())
        .get(`/api/folders/dl_auth_b/files/${folderB.fileId}/download`)
        .set('Authorization', `Bearer ${folderA.accessToken}`);
      expect(crossFolder.status).toBe(403);
    });

    it('returns 200 with a 60-second signed local download URL for an owned file', async () => {
      const folder = await createAndUnlockFolder('dl_ok');

      const res = await request(app.getHttpServer())
        .get(`/api/folders/dl_ok/files/${folder.fileId}/download`)
        .set('Authorization', `Bearer ${folder.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.expiresInSeconds).toBe(60);
      expect(typeof res.body.downloadUrl).toBe('string');
      expect(res.body.downloadUrl).toContain('/api/files/local-download?token=');
    });

    it('rejects downloading a fileId that belongs to another folder with 404', async () => {
      const folderA = await createAndUnlockFolder('dl_owner_a');
      const folderB = await createAndUnlockFolder('dl_owner_b');

      const res = await request(app.getHttpServer())
        .get(`/api/folders/dl_owner_a/files/${folderB.fileId}/download`)
        .set('Authorization', `Bearer ${folderA.accessToken}`);

      expect(res.status).toBe(404);
    });

    it('returns 404 for unknown UUID or malformed fileId', async () => {
      const folder = await createAndUnlockFolder('dl_bad_id');

      const missingUuid = await request(app.getHttpServer())
        .get(
          '/api/folders/dl_bad_id/files/00000000-0000-4000-8000-000000000000/download',
        )
        .set('Authorization', `Bearer ${folder.accessToken}`);
      expect(missingUuid.status).toBe(404);

      const malformed = await request(app.getHttpServer())
        .get('/api/folders/dl_bad_id/files/not-a-uuid/download')
        .set('Authorization', `Bearer ${folder.accessToken}`);
      expect(malformed.status).toBe(404);
    });

    it('returns 404 immediately when folder is logically expired', async () => {
      const folder = await createAndUnlockFolder('dl_expired');

      await dataSource.query(
        `UPDATE "folders" SET "expires_at" = NOW() - interval '1 second' WHERE "name" = $1`,
        ['dl_expired'],
      );

      const res = await request(app.getHttpServer())
        .get(`/api/folders/dl_expired/files/${folder.fileId}/download`)
        .set('Authorization', `Bearer ${folder.accessToken}`);

      expect(res.status).toBe(404);
    });
  });

  describe('GET /api/files/local-download', () => {
    it('streams exact bytes with attachment, nosniff, and octet-stream headers', async () => {
      const folder = await createAndUnlockFolder('dl_stream', 'secret', {
        name: 'payload.html',
        content: '<script>alert(1)</script>',
        contentType: 'text/html',
      });

      const urlRes = await request(app.getHttpServer())
        .get(`/api/folders/dl_stream/files/${folder.fileId}/download`)
        .set('Authorization', `Bearer ${folder.accessToken}`);
      expect(urlRes.status).toBe(200);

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
        'attachment; filename="payload.html"',
      );
      expect(downloadRes.headers['x-content-type-options']).toBe('nosniff');
      expect(downloadRes.headers['content-type']).toBe(
        'application/octet-stream',
      );
      expect((downloadRes.body as Buffer).toString('utf8')).toBe(
        '<script>alert(1)</script>',
      );
    });

    it('rejects missing, invalid signature, expired, and wrong-purpose tokens with 401', async () => {
      const folder = await createAndUnlockFolder('dl_bad_tokens');

      const missing = await request(app.getHttpServer()).get(
        '/api/files/local-download',
      );
      expect(missing.status).toBe(401);

      const wrongSig = new JwtService({ secret: 'wrong-secret' }).sign(
        {
          storageKey: folder.storageKey,
          originalName: 'hello.txt',
          purpose: 'local-download',
        },
        { expiresIn: 60 },
      );
      expect(
        (
          await request(app.getHttpServer()).get(
            `/api/files/local-download?token=${encodeURIComponent(wrongSig)}`,
          )
        ).status,
      ).toBe(401);

      const expired = jwtService.sign(
        {
          storageKey: folder.storageKey,
          originalName: 'hello.txt',
          purpose: 'local-download',
        },
        { expiresIn: -1 },
      );
      expect(
        (
          await request(app.getHttpServer()).get(
            `/api/files/local-download?token=${encodeURIComponent(expired)}`,
          )
        ).status,
      ).toBe(401);

      expect(
        (
          await request(app.getHttpServer()).get(
            `/api/files/local-download?token=${encodeURIComponent(folder.accessToken)}`,
          )
        ).status,
      ).toBe(401);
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

    it('returns 404 when the physical file is missing from disk', async () => {
      const folder = await createAndUnlockFolder('dl_missing_disk');

      const urlRes = await request(app.getHttpServer())
        .get(`/api/folders/dl_missing_disk/files/${folder.fileId}/download`)
        .set('Authorization', `Bearer ${folder.accessToken}`);
      expect(urlRes.status).toBe(200);

      await fs.rm(path.join(storageDir, folder.storageKey), { force: true });

      const parsed = new URL(urlRes.body.downloadUrl as string);
      const res = await request(app.getHttpServer()).get(
        `${parsed.pathname}${parsed.search}`,
      );
      expect(res.status).toBe(404);
    });
  });
});

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { configureApp } from '../src/app.setup';
import { FileInspectionDispatcher } from '../src/messaging/file-inspection.dispatcher';
import { signInDevUser } from './e2e-auth.helper';

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function clearDirectory(dir: string): Promise<void> {
  const entries = await fs.readdir(dir);
  await Promise.all(
    entries.map((entry) =>
      fs.rm(path.join(dir, entry), { recursive: true, force: true }),
    ),
  );
}

describe('Async File Inspector, Quarantine, Callback & Safe Preview (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let dispatcher: FileInspectionDispatcher;
  let storageDir: string;
  let aliceToken: string;
  let AppModuleClass: typeof import('../src/app.module').AppModule;
  const savedEnv = { ...process.env };
  const internalSecret = 'e2e_internal_callback_secret_2026_test';

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'sharemai-inspector-e2e-'),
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
    process.env.CLEANUP_SECRET = 'e2e_cleanup_secret_value_for_testing';
    process.env.INTERNAL_CALLBACK_SECRET = internalSecret;
    process.env.INSPECTOR_MODE = 'local';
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
    dispatcher = app.get(FileInspectionDispatcher);
    await dataSource.query('DELETE FROM "notifications"');
    await dataSource.query('DELETE FROM "folder_activities"');
    await dataSource.query('DELETE FROM "folders"');
    await dataSource.query('DELETE FROM "users"');

    aliceToken = await signInDevUser(app, 'alice@sharemai.local', 'Alice');
  }, 15_000);

  afterEach(async () => {
    if (dispatcher) {
      await dispatcher.waitForPendingLocalInspections();
    }
    if (dataSource?.isInitialized) {
      await dataSource.query('DELETE FROM "notifications"');
      await dataSource.query('DELETE FROM "folder_activities"');
      await dataSource.query('DELETE FROM "folders"');
      await dataSource.query('DELETE FROM "users"');
    }
    if (app) {
      await app.close();
    }
  });

  it('verifies valid PNG, PDF, and TXT in local mode, serves safe inline previews & attachment downloads, and records FILE_PREVIEWED', async () => {
    const pngBuffer = await sharp({
      create: {
        width: 320,
        height: 240,
        channels: 4,
        background: { r: 29, g: 111, b: 184, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    const expectedPngSha = createHash('sha256').update(pngBuffer).digest('hex');
    const pdfBuffer = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');
    const txtBuffer = Buffer.from('Hello ShareMai safe text preview!', 'utf8');

    await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'preview_room')
      .field('isSearchable', 'false')
      .field('trackActivity', 'true')
      .attach('files', pngBuffer, { filename: 'diagram.png', contentType: 'image/png' })
      .attach('files', pdfBuffer, { filename: 'manual.pdf', contentType: 'application/pdf' })
      .attach('files', txtBuffer, { filename: 'readme.txt', contentType: 'text/plain' })
      .expect(201);

    await dispatcher.waitForPendingLocalInspections();

    const roomRes = await request(app.getHttpServer())
      .get('/api/folders/preview_room')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);

    const files = roomRes.body.files as Array<{
      id: string;
      originalName: string;
      scanStatus: string;
      sha256: string | null;
      hasPreviewImage: boolean;
      thumbnailUrl: string | null;
      previewSnippet: string | null;
    }>;
    const pngFile = files.find((f) => f.originalName === 'diagram.png')!;
    const pdfFile = files.find((f) => f.originalName === 'manual.pdf')!;
    const txtFile = files.find((f) => f.originalName === 'readme.txt')!;

    expect(pngFile.scanStatus).toBe('VERIFIED');
    expect(pngFile.sha256).toBe(expectedPngSha);
    expect(pngFile.hasPreviewImage).toBe(true);
    expect(pngFile.thumbnailUrl).toContain('/api/files/local-preview?token=');

    expect(pdfFile.scanStatus).toBe('VERIFIED');
    expect(txtFile.scanStatus).toBe('VERIFIED');
    expect(txtFile.previewSnippet).toBe('Hello ShareMai safe text preview!');

    // Preview Image -> returns signed inline signedPreviewUrl & thumbnailUrl; local-preview serves image/png inline + nosniff
    const imgPreview = await request(app.getHttpServer())
      .get(`/api/folders/preview_room/files/${pngFile.id}/preview`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(imgPreview.body.previewType).toBe('image');

    const parsedPreviewUrl = new URL(imgPreview.body.signedPreviewUrl as string);
    const localPreviewRes = await request(app.getHttpServer())
      .get(`${parsedPreviewUrl.pathname}${parsedPreviewUrl.search}`)
      .expect(200);
    expect(localPreviewRes.headers['content-type']).toContain('image/png');
    expect(localPreviewRes.headers['x-content-type-options']).toBe('nosniff');
    expect(localPreviewRes.headers['content-disposition']).toBe('inline');
    expect(localPreviewRes.headers['cross-origin-resource-policy']).toBe(
      'cross-origin',
    );
    expect(localPreviewRes.headers['x-frame-options']).toBeUndefined();
    expect(localPreviewRes.headers['content-security-policy']).toContain(
      "frame-ancestors 'self' http://localhost:5173",
    );

    // Preview PDF -> returns pdf signedPreviewUrl
    const pdfPreview = await request(app.getHttpServer())
      .get(`/api/folders/preview_room/files/${pdfFile.id}/preview`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(pdfPreview.body.previewType).toBe('pdf');
    expect(pdfPreview.body.signedPreviewUrl).toContain('/api/files/local-preview?token=');

    // Preview Text -> returns safe UTF-8 snippet
    const txtPreview = await request(app.getHttpServer())
      .get(`/api/folders/preview_room/files/${txtFile.id}/preview`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(txtPreview.body).toMatchObject({
      previewType: 'text',
      snippet: 'Hello ShareMai safe text preview!',
    });

    // Download verified file enforces attachment + nosniff
    const dlRes = await request(app.getHttpServer())
      .get(`/api/folders/preview_room/files/${txtFile.id}/download`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    const parsedDlUrl = new URL(dlRes.body.downloadUrl as string);
    const streamRes = await request(app.getHttpServer())
      .get(`${parsedDlUrl.pathname}${parsedDlUrl.search}`)
      .expect(200);
    expect(streamRes.headers['content-disposition']).toContain('attachment;');
    expect(streamRes.headers['x-content-type-options']).toBe('nosniff');

    // Activity Log recorded FILE_PREVIEWED
    const actRes = await request(app.getHttpServer())
      .get('/api/folders/preview_room/activities')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(
      (actRes.body.activities as Array<{ action: string }>).some(
        (a) => a.action === 'FILE_PREVIEWED',
      ),
    ).toBe(true);
  });

  it('quarantines spoofed fake.png containing HTML, deletes storage object immediately, blocks preview/download (403), emits FILE_QUARANTINED log, and validates internal callback auth', async () => {
    const warnSpy = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    try {
      await request(app.getHttpServer())
        .post('/api/folders')
        .set('Authorization', `Bearer ${aliceToken}`)
        .field('name', 'quarantine_room')
        .field('isSearchable', 'false')
        .attach('files', Buffer.from('<html><script>alert(1)</script></html>'), {
          filename: 'fake.png',
          contentType: 'image/png',
        })
        .expect(201);

      await dispatcher.waitForPendingLocalInspections();

      const roomRes = await request(app.getHttpServer())
        .get('/api/folders/quarantine_room')
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(200);
      const badFile = roomRes.body.files[0] as {
        id: string;
        scanStatus: string;
        scanReason: string;
      };
      expect(badFile.scanStatus).toBe('QUARANTINED');
      expect(badFile.scanReason).toBeTruthy();

      // Storage object deleted immediately (rooms/ directory has no files remaining)
      const roomFilesDir = path.join(storageDir, 'rooms', roomRes.body.id as string);
      if (await fileExists(roomFilesDir)) {
        const remaining = await fs.readdir(roomFilesDir);
        expect(remaining).toHaveLength(0);
      }

      // Download & Preview blocked with 403 Forbidden
      await request(app.getHttpServer())
        .get(`/api/folders/quarantine_room/files/${badFile.id}/download`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .get(`/api/folders/quarantine_room/files/${badFile.id}/preview`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(403);

      // Structured JSON log emitted with event FILE_QUARANTINED
      const hasQuarantineLog = warnSpy.mock.calls.some((call) => {
        const raw = String(call[0]);
        if (!raw.startsWith('{')) return false;
        try {
          const parsed = JSON.parse(raw) as { event?: string; severity?: string };
          return (
            parsed.severity === 'WARNING' && parsed.event === 'FILE_QUARANTINED'
          );
        } catch {
          return false;
        }
      });
      expect(hasQuarantineLog).toBe(true);

      // Inbox received FILE_QUARANTINED alert
      const inboxRes = await request(app.getHttpServer())
        .get('/api/notifications')
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(200);
      expect(
        inboxRes.body.items.some(
          (item: { type: string }) => item.type === 'FILE_QUARANTINED',
        ),
      ).toBe(true);

      // SCANNING state returns 409 Conflict on download & preview, and internal callback validates X-Internal-Secret
      await dataSource.query(
        `UPDATE "files" SET "scan_status" = 'SCANNING', "scanned_at" = NULL WHERE "id" = $1`,
        [badFile.id],
      );
      await request(app.getHttpServer())
        .get(`/api/folders/quarantine_room/files/${badFile.id}/download`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(409);
      await request(app.getHttpServer())
        .get(`/api/folders/quarantine_room/files/${badFile.id}/preview`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(409);

      // Missing / invalid X-Internal-Secret -> 401
      await request(app.getHttpServer())
        .post(`/api/internal/files/${badFile.id}/scan-result`)
        .send({ scanStatus: 'VERIFIED' })
        .expect(401);
      await request(app.getHttpServer())
        .post(`/api/internal/files/${badFile.id}/scan-result`)
        .set('X-Internal-Secret', 'wrong-secret')
        .send({ scanStatus: 'VERIFIED' })
        .expect(401);

      // Valid X-Internal-Secret -> 200 & idempotent on replay
      const cb1 = await request(app.getHttpServer())
        .post(`/api/internal/files/${badFile.id}/scan-result`)
        .set('X-Internal-Secret', internalSecret)
        .send({
          scanStatus: 'QUARANTINED',
          scanReason: 'Spoofed executable',
          sha256: 'b'.repeat(64),
          storageDeleted: true,
        })
        .expect(200);
      expect(cb1.body.updated).toBe(true);

      const cb2 = await request(app.getHttpServer())
        .post(`/api/internal/files/${badFile.id}/scan-result`)
        .set('X-Internal-Secret', internalSecret)
        .send({
          scanStatus: 'QUARANTINED',
          scanReason: 'Spoofed executable',
          sha256: 'b'.repeat(64),
          storageDeleted: true,
        })
        .expect(200);
      expect(cb2.body.updated).toBe(false);
    } finally {
      warnSpy.mockRestore();
    }
  });
});

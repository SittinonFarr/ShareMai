import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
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

describe('Soft-Delete Trash, Restore & Automated Sweeper (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let storageDir: string;
  let aliceToken: string;
  let bobToken: string;
  let charlieToken: string;
  let AppModuleClass: typeof import('../src/app.module').AppModule;
  const savedEnv = { ...process.env };
  const cleanupSecret = 'e2e_cleanup_secret_value_for_testing';

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sharemai-trash-e2e-'));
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
    process.env.TRASH_RETENTION_MINUTES = '5';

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
    await dataSource.query('DELETE FROM "notifications"');
    await dataSource.query('DELETE FROM "folder_activities"');
    await dataSource.query('DELETE FROM "folders"');
    await dataSource.query('DELETE FROM "users"');

    aliceToken = await signInDevUser(app, 'alice@sharemai.local', 'Alice');
    bobToken = await signInDevUser(app, 'bob@sharemai.local', 'Bob');
    charlieToken = await signInDevUser(
      app,
      'charlie@sharemai.local',
      'Charlie',
    );
  }, 15_000);

  afterEach(async () => {
    if (app) {
      await app.get(FileInspectionDispatcher).waitForPendingLocalInspections();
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

  it('enforces file soft-delete RBAC, hides trashed files while counting storage quota, restores, and reclaims quota on permanent delete', async () => {
    const payload = Buffer.alloc(4096, 'A');
    const createRes = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'trash_files_room')
      .field('isSearchable', 'false')
      .field('trackActivity', 'true')
      .field(
        'members',
        JSON.stringify([
          { email: 'bob@sharemai.local', role: 'EDITOR' },
          { email: 'charlie@sharemai.local', role: 'VIEWER' },
        ]),
      )
      .attach('files', payload, 'report.txt');
    expect(createRes.status).toBe(201);

    const roomBefore = await request(app.getHttpServer())
      .get('/api/folders/trash_files_room')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    const fileId = roomBefore.body.files[0].id as string;

    // VIEWER cannot delete files (403)
    await request(app.getHttpServer())
      .delete(`/api/folders/trash_files_room/files/${fileId}`)
      .set('Authorization', `Bearer ${charlieToken}`)
      .expect(403);

    // EDITOR cannot permanently delete files (403)
    await request(app.getHttpServer())
      .delete(`/api/folders/trash_files_room/files/${fileId}?permanent=true`)
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(403);

    // EDITOR soft-deletes file to Trash (200)
    const softDeleteRes = await request(app.getHttpServer())
      .delete(`/api/folders/trash_files_room/files/${fileId}`)
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(200);
    expect(softDeleteRes.body.permanent).toBe(false);
    expect(softDeleteRes.body.purgeAfter).toBeTruthy();

    // Hidden from active file list & download (404), but still counts toward 100 MB storage quota
    const roomWhileTrashed = await request(app.getHttpServer())
      .get('/api/folders/trash_files_room')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(roomWhileTrashed.body.files).toHaveLength(0);
    expect(roomWhileTrashed.body.fileCount).toBe(0);
    expect(roomWhileTrashed.body.usedStorageBytes).toBe(4096);

    await request(app.getHttpServer())
      .get(`/api/folders/trash_files_room/files/${fileId}/download`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(404);

    // Appears in Owner Dashboard Trash tab
    const ownerDash = await request(app.getHttpServer())
      .get('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(ownerDash.body.trashed.files).toHaveLength(1);
    expect(ownerDash.body.trashed.files[0]).toMatchObject({
      id: fileId,
      folderName: 'trash_files_room',
      originalName: 'report.txt',
      sizeBytes: 4096,
    });

    // EDITOR cannot restore (403); OWNER restores (200)
    await request(app.getHttpServer())
      .post(`/api/folders/trash_files_room/files/${fileId}/restore`)
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/folders/trash_files_room/files/${fileId}/restore`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);

    const roomAfterRestore = await request(app.getHttpServer())
      .get('/api/folders/trash_files_room')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(roomAfterRestore.body.files).toHaveLength(1);

    // Record storage key + add a fake preview file on disk to verify both are removed on permanent delete
    const fileRows = (await dataSource.query(
      'SELECT "storage_key" FROM "files" WHERE "id" = $1',
      [fileId],
    )) as Array<{ storage_key: string }>;
    const storagePath = path.join(storageDir, fileRows[0].storage_key);
    const previewKey = `previews/${createRes.body.id}/${fileId}.webp`;
    const previewPath = path.join(storageDir, previewKey);
    await fs.mkdir(path.dirname(previewPath), { recursive: true });
    await fs.writeFile(previewPath, Buffer.from('webp-thumb'));
    await dataSource.query('UPDATE "files" SET "preview_key" = $1 WHERE "id" = $2', [
      previewKey,
      fileId,
    ]);
    expect(await fileExists(storagePath)).toBe(true);
    expect(await fileExists(previewPath)).toBe(true);

    // OWNER permanent delete removes storage + preview + DB row and reclaims storage quota
    const permRes = await request(app.getHttpServer())
      .delete(`/api/folders/trash_files_room/files/${fileId}?permanent=true`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(permRes.body.permanent).toBe(true);
    expect(await fileExists(storagePath)).toBe(false);
    expect(await fileExists(previewPath)).toBe(false);

    const roomAfterPurge = await request(app.getHttpServer())
      .get('/api/folders/trash_files_room')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(roomAfterPurge.body.usedStorageBytes).toBe(0);
  });

  it('soft-deletes rooms, blocks duplicate name (409) until swept, purges expired Trash & QUARANTINED leftovers via /api/internal/cleanup, and allows name reuse', async () => {
    // 1. Create room with Bob as EDITOR
    const createRes = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'reusable_room')
      .field('isSearchable', 'true')
      .field('password', 'pass1234')
      .field(
        'members',
        JSON.stringify([{ email: 'bob@sharemai.local', role: 'EDITOR' }]),
      )
      .attach('files', Buffer.from('room file body'), 'doc.txt')
      .expect(201);
    const folderId = createRes.body.id as string;

    // EDITOR and VIEWER cannot delete active room (403)
    await request(app.getHttpServer())
      .delete('/api/folders/reusable_room')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(403);

    // OWNER moves room to Trash
    await request(app.getHttpServer())
      .delete('/api/folders/reusable_room')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);

    // Hidden from Search (404), Room GET (404), active Dashboard lists, and non-owner restore (404)
    await request(app.getHttpServer())
      .get('/api/folders/reusable_room/exists')
      .set('Authorization', `Bearer ${charlieToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .get('/api/folders/reusable_room')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .post('/api/folders/reusable_room/restore')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(404);

    const ownerDashAfterTrash = await request(app.getHttpServer())
      .get('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(ownerDashAfterTrash.body.owned).toHaveLength(0);
    expect(ownerDashAfterTrash.body.trashed.rooms).toHaveLength(1);
    expect(ownerDashAfterTrash.body.trashed.rooms[0].name).toBe(
      'reusable_room',
    );

    const bobDashAfterTrash = await request(app.getHttpServer())
      .get('/api/folders')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(200);
    expect(bobDashAfterTrash.body.sharedWithMe).toHaveLength(0);

    // Name still reserved (409 Conflict) while in Trash
    await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${charlieToken}`)
      .field('name', 'reusable_room')
      .field('isSearchable', 'false')
      .expect(409);

    // Member Bob received ROOM_TRASHED Inbox notification
    const bobInbox = await request(app.getHttpServer())
      .get('/api/notifications')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(200);
    expect(
      bobInbox.body.items.some(
        (item: { type: string }) => item.type === 'ROOM_TRASHED',
      ),
    ).toBe(true);

    // Unexpired Trash room is NOT purged by cleanup yet
    const earlySweep = await request(app.getHttpServer())
      .post(`/api/internal/cleanup?secret=${encodeURIComponent(cleanupSecret)}`)
      .expect(200);
    expect(earlySweep.body).toEqual({ deletedFolders: 0, deletedFiles: 0 });

    // Create a second active room and simulate a QUARANTINED file with leftover storage key
    const activeRoom = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'active_room_for_q')
      .field('isSearchable', 'false')
      .attach('files', Buffer.from('leftover bytes'), 'leftover.txt')
      .expect(201);
    await app.get(FileInspectionDispatcher).waitForPendingLocalInspections();
    const activeFiles = (await dataSource.query(
      'SELECT "id", "storage_key" FROM "files" WHERE "folder_id" = $1',
      [activeRoom.body.id],
    )) as Array<{ id: string; storage_key: string }>;
    await dataSource.query(
      `UPDATE "files" SET "scan_status" = 'QUARANTINED' WHERE "id" = $1`,
      [activeFiles[0].id],
    );

    // Fast-forward purge_after of trashed room into the past
    const trashedFiles = (await dataSource.query(
      'SELECT "id", "storage_key" FROM "files" WHERE "folder_id" = $1',
      [folderId],
    )) as Array<{ id: string; storage_key: string }>;
    const trashedFilePath = path.join(storageDir, trashedFiles[0].storage_key);
    const quarantinedPath = path.join(storageDir, activeFiles[0].storage_key);
    expect(await fileExists(trashedFilePath)).toBe(true);
    expect(await fileExists(quarantinedPath)).toBe(true);

    await dataSource.query(
      `UPDATE "folders" SET "purge_after" = NOW() - INTERVAL '1 minute' WHERE "id" = $1`,
      [folderId],
    );

    // Restoring past purge_after returns 410 Gone
    await request(app.getHttpServer())
      .post('/api/folders/reusable_room/restore')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(410);

    // Sweeper purges expired trashed room + quarantined file (storage + DB)
    const sweepRes = await request(app.getHttpServer())
      .post('/api/internal/cleanup')
      .set('X-Cleanup-Secret', cleanupSecret)
      .expect(200);
    expect(sweepRes.body).toEqual({ deletedFolders: 1, deletedFiles: 2 });
    expect(await fileExists(trashedFilePath)).toBe(false);
    expect(await fileExists(quarantinedPath)).toBe(false);

    // Room name is now available for reuse (201 Created), and quota in active_room_for_q was reclaimed
    const activeAfterSweep = await request(app.getHttpServer())
      .get('/api/folders/active_room_for_q')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(activeAfterSweep.body.usedStorageBytes).toBe(0);

    await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${charlieToken}`)
      .field('name', 'reusable_room')
      .field('isSearchable', 'false')
      .attach('files', Buffer.from('fresh'), 'fresh.txt')
      .expect(201);
    await app.get(FileInspectionDispatcher).waitForPendingLocalInspections();

    // Immediate permanent room delete (?permanent=true) removes DB + storage and frees name right away
    const permRoomDel = await request(app.getHttpServer())
      .delete('/api/folders/reusable_room?permanent=true')
      .set('Authorization', `Bearer ${charlieToken}`)
      .expect(200);
    expect(permRoomDel.body).toMatchObject({
      deleted: true,
      permanent: true,
      name: 'reusable_room',
      deletedFiles: 1,
    });

    await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'reusable_room')
      .field('isSearchable', 'false')
      .expect(201);
  });
});

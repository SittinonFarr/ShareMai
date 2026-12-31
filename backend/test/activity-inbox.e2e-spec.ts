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

async function clearDirectory(dir: string): Promise<void> {
  const entries = await fs.readdir(dir);
  await Promise.all(
    entries.map((entry) =>
      fs.rm(path.join(dir, entry), { recursive: true, force: true }),
    ),
  );
}

describe('Privacy-by-Design Activity Tracking & In-App Inbox (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let storageDir: string;
  let aliceToken: string;
  let bobToken: string;
  let charlieToken: string;
  let AppModuleClass: typeof import('../src/app.module').AppModule;
  const savedEnv = { ...process.env };

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'sharemai-activity-e2e-'),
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

  it('records ZERO folder_activities rows when trackActivity is disabled', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'untracked_room')
      .field('isSearchable', 'true')
      .field('password', 'secret123')
      .field('trackActivity', 'false')
      .attach('files', Buffer.from('hello'), 'hello.txt');
    expect(createRes.status).toBe(201);
    expect(createRes.body.trackActivity).toBe(false);
    await app.get(FileInspectionDispatcher).waitForPendingLocalInspections();

    // Trigger room view, wrong password, guest unlock, file download
    const detailsRes = await request(app.getHttpServer())
      .get('/api/folders/untracked_room')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(detailsRes.status).toBe(200);
    const fileId = detailsRes.body.files[0].id as string;

    const badPass = await request(app.getHttpServer())
      .post('/api/folders/untracked_room/verify')
      .set('Authorization', `Bearer ${charlieToken}`)
      .send({ password: 'wrong' });
    expect(badPass.status).toBe(401);

    const unlockRes = await request(app.getHttpServer())
      .post('/api/folders/untracked_room/verify')
      .set('Authorization', `Bearer ${charlieToken}`)
      .send({ password: 'secret123' });
    expect(unlockRes.status).toBe(200);

    const dlRes = await request(app.getHttpServer())
      .get(`/api/folders/untracked_room/files/${fileId}/download`)
      .set('Authorization', `Bearer ${charlieToken}`)
      .set('X-Room-Token', unlockRes.body.roomAccessToken);
    expect(dlRes.status).toBe(200);

    const rows = (await dataSource.query(
      'SELECT COUNT(*)::int AS count FROM "folder_activities" WHERE "folder_id" = $1',
      [createRes.body.id],
    )) as Array<{ count: number }>;
    expect(rows[0].count).toBe(0);

    const actRes = await request(app.getHttpServer())
      .get('/api/folders/untracked_room/activities')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(actRes.status).toBe(200);
    expect(actRes.body).toEqual({ trackActivity: false, activities: [] });
  });

  it('enforces trackActivity immutability, records full lifecycle activities, restricts log to OWNER, logs ACCESS_DENIED, and delivers Inbox notifications', async () => {
    const warnSpy = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    try {
      // 1. Create tracked searchable room with Bob invited as VIEWER
      const createRes = await request(app.getHttpServer())
        .post('/api/folders')
        .set('Authorization', `Bearer ${aliceToken}`)
        .field('name', 'audited_room')
        .field('description', 'Audit enabled')
        .field('isSearchable', 'true')
        .field('password', 'guest2026')
        .field('trackActivity', 'true')
        .field(
          'members',
          JSON.stringify([{ email: 'bob@sharemai.local', role: 'VIEWER' }]),
        );
      expect(createRes.status).toBe(201);
      expect(createRes.body.trackActivity).toBe(true);

      // 2. Attempting to change trackActivity via PATCH is rejected with 400
      const patchRes = await request(app.getHttpServer())
        .patch('/api/folders/audited_room')
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ trackActivity: false });
      expect(patchRes.status).toBe(400);

      // 3. Bob receives ROOM_INVITE in his Inbox
      const bobInbox1 = await request(app.getHttpServer())
        .get('/api/notifications')
        .set('Authorization', `Bearer ${bobToken}`);
      expect(bobInbox1.status).toBe(200);
      expect(bobInbox1.body.unreadCount).toBe(1);
      expect(bobInbox1.body.items[0]).toMatchObject({
        type: 'ROOM_INVITE',
        folderName: 'audited_room',
        isRead: false,
      });

      // 4. Owner fetches room details to get Bob's memberId, promotes Bob to EDITOR
      const ownerRoom = await request(app.getHttpServer())
        .get('/api/folders/audited_room')
        .set('Authorization', `Bearer ${aliceToken}`);
      expect(ownerRoom.status).toBe(200);
      expect(ownerRoom.body.trackActivity).toBe(true);
      const bobMemberId = ownerRoom.body.members[0].id as string;

      const roleRes = await request(app.getHttpServer())
        .patch(`/api/folders/audited_room/members/${bobMemberId}`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ role: 'EDITOR' });
      expect(roleRes.status).toBe(200);

      // Bob receives ROLE_CHANGED notification
      const bobInbox2 = await request(app.getHttpServer())
        .get('/api/notifications')
        .set('Authorization', `Bearer ${bobToken}`);
      expect(bobInbox2.body.unreadCount).toBe(2);
      expect(
        bobInbox2.body.items.some(
          (item: { type: string }) => item.type === 'ROLE_CHANGED',
        ),
      ).toBe(true);

      // 5. Bob uploads, renames, and downloads a file
      const uploadRes = await request(app.getHttpServer())
        .post('/api/folders/audited_room/files')
        .set('Authorization', `Bearer ${bobToken}`)
        .attach('files', Buffer.from('quarterly notes'), 'notes.txt');
      expect(uploadRes.status).toBe(201);
      await app.get(FileInspectionDispatcher).waitForPendingLocalInspections();
      const fileId = uploadRes.body.files[0].id as string;

      const renameRes = await request(app.getHttpServer())
        .patch(`/api/folders/audited_room/files/${fileId}`)
        .set('Authorization', `Bearer ${bobToken}`)
        .send({ originalName: 'q4-notes.txt', description: 'Final' });
      expect(renameRes.status).toBe(200);

      const dlRes = await request(app.getHttpServer())
        .get(`/api/folders/audited_room/files/${fileId}/download`)
        .set('Authorization', `Bearer ${bobToken}`);
      expect(dlRes.status).toBe(200);

      // 6. Charlie fails guest password once (emits ACCESS_DENIED log + activity), then unlocks
      const existsRes = await request(app.getHttpServer())
        .get('/api/folders/audited_room/exists')
        .set('Authorization', `Bearer ${charlieToken}`);
      expect(existsRes.status).toBe(200);
      expect(existsRes.body.trackActivity).toBe(true);

      const wrongPass = await request(app.getHttpServer())
        .post('/api/folders/audited_room/verify')
        .set('Authorization', `Bearer ${charlieToken}`)
        .send({ password: 'badpassword' });
      expect(wrongPass.status).toBe(401);

      const hasAccessDeniedLog = warnSpy.mock.calls.some((call) => {
        const raw = String(call[0]);
        if (!raw.startsWith('{')) {
          return false;
        }
        try {
          const parsed = JSON.parse(raw) as {
            severity?: string;
            event?: string;
          };
          return (
            parsed.severity === 'WARNING' && parsed.event === 'ACCESS_DENIED'
          );
        } catch {
          return false;
        }
      });
      expect(hasAccessDeniedLog).toBe(true);

      const unlockRes = await request(app.getHttpServer())
        .post('/api/folders/audited_room/verify')
        .set('Authorization', `Bearer ${charlieToken}`)
        .send({ password: 'guest2026' });
      expect(unlockRes.status).toBe(200);
      const guestToken = unlockRes.body.roomAccessToken as string;

      // 7. Activity Log RBAC: EDITOR (Bob), guest VIEWER (Charlie), and outsider get 403; OWNER gets 200
      const bobActRes = await request(app.getHttpServer())
        .get('/api/folders/audited_room/activities')
        .set('Authorization', `Bearer ${bobToken}`);
      expect(bobActRes.status).toBe(403);

      const guestActRes = await request(app.getHttpServer())
        .get('/api/folders/audited_room/activities')
        .set('Authorization', `Bearer ${charlieToken}`)
        .set('X-Room-Token', guestToken);
      expect(guestActRes.status).toBe(403);

      const outsiderActRes = await request(app.getHttpServer())
        .get('/api/folders/audited_room/activities')
        .set('Authorization', `Bearer ${charlieToken}`);
      expect(outsiderActRes.status).toBe(403);

      const ownerActRes = await request(app.getHttpServer())
        .get('/api/folders/audited_room/activities')
        .set('Authorization', `Bearer ${aliceToken}`);
      expect(ownerActRes.status).toBe(200);
      const actions = (
        ownerActRes.body.activities as Array<{ action: string }>
      ).map((item) => item.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'ROOM_CREATED',
          'MEMBER_INVITED',
          'ROOM_VIEWED',
          'MEMBER_ROLE_CHANGED',
          'FILE_UPLOADED',
          'FILE_UPDATED',
          'FILE_DOWNLOADED',
          'ACCESS_DENIED',
          'GUEST_UNLOCKED',
        ]),
      );

      // 8. Owner received ROOM_ACTIVITY notifications for non-owner actions
      const aliceInbox = await request(app.getHttpServer())
        .get('/api/notifications')
        .set('Authorization', `Bearer ${aliceToken}`);
      expect(aliceInbox.status).toBe(200);
      expect(aliceInbox.body.unreadCount).toBeGreaterThan(0);
      expect(
        aliceInbox.body.items.some(
          (item: { type: string }) => item.type === 'ROOM_ACTIVITY',
        ),
      ).toBe(true);

      // 9. Mark single notification read (and verify cross-user isolation) + mark all read
      const bobInboxBeforeMark = await request(app.getHttpServer())
        .get('/api/notifications')
        .set('Authorization', `Bearer ${bobToken}`);
      expect(bobInboxBeforeMark.status).toBe(200);
      const bobUnreadBefore = bobInboxBeforeMark.body.unreadCount as number;
      expect(bobUnreadBefore).toBeGreaterThanOrEqual(2);

      const firstBobNotifId = bobInboxBeforeMark.body.items[0].id as string;
      const crossUserMark = await request(app.getHttpServer())
        .patch(`/api/notifications/${firstBobNotifId}/read`)
        .set('Authorization', `Bearer ${charlieToken}`);
      expect(crossUserMark.status).toBe(404);

      const markOne = await request(app.getHttpServer())
        .patch(`/api/notifications/${firstBobNotifId}/read`)
        .set('Authorization', `Bearer ${bobToken}`);
      expect(markOne.status).toBe(200);
      expect(markOne.body.notification.isRead).toBe(true);
      expect(markOne.body.unreadCount).toBe(bobUnreadBefore - 1);

      const markAll = await request(app.getHttpServer())
        .patch('/api/notifications/read-all')
        .set('Authorization', `Bearer ${bobToken}`);
      expect(markAll.status).toBe(200);
      expect(markAll.body.unreadCount).toBe(0);
    } finally {
      warnSpy.mockRestore();
    }
  });
});

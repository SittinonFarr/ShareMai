import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { configureApp } from '../src/app.setup';
import { signInDevUser } from './e2e-auth.helper';

async function clearDirectory(dir: string): Promise<void> {
  const entries = await fs.readdir(dir);
  await Promise.all(
    entries.map((entry) =>
      fs.rm(path.join(dir, entry), { recursive: true, force: true }),
    ),
  );
}

describe('Workspace Dashboard, Dual-Track Access & RBAC (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let storageDir: string;
  let aliceToken: string;
  let bobToken: string;
  let AppModuleClass: typeof import('../src/app.module').AppModule;
  const savedEnv = { ...process.env };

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
    bobToken = await signInDevUser(app, 'bob@sharemai.local', 'Bob');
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

  it('matches pre-signup email invitations on first login and separates My Rooms vs Shared with Me', async () => {
    // Alice invites charlie@sharemai.local BEFORE Charlie has ever signed in
    const createRes = await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'pre_signup_room')
      .field('description', 'Onboarding docs')
      .field('isSearchable', 'false')
      .field(
        'members',
        JSON.stringify([{ email: 'Charlie@ShareMai.local', role: 'VIEWER' }]),
      )
      .attach('files', Buffer.from('welcome'), 'welcome.txt');
    expect(createRes.status).toBe(201);

    // Charlie signs in for the very first time
    const charlieToken = await signInDevUser(
      app,
      'charlie@sharemai.local',
      'Charlie',
    );

    // Charlie sees the room in Shared with Me (not My Rooms)
    const charlieDash = await request(app.getHttpServer())
      .get('/api/folders')
      .set('Authorization', `Bearer ${charlieToken}`);
    expect(charlieDash.status).toBe(200);
    expect(charlieDash.body.owned).toHaveLength(0);
    expect(charlieDash.body.sharedWithMe).toHaveLength(1);
    expect(charlieDash.body.sharedWithMe[0]).toMatchObject({
      name: 'pre_signup_room',
      role: 'VIEWER',
      fileCount: 1,
      usedStorageBytes: 7,
      owner: { email: 'alice@sharemai.local', displayName: 'Alice' },
    });

    // Charlie enters private room directly without password
    const existsRes = await request(app.getHttpServer())
      .get('/api/folders/pre_signup_room/exists')
      .set('Authorization', `Bearer ${charlieToken}`);
    expect(existsRes.status).toBe(200);
    expect(existsRes.body).toEqual({
      exists: true,
      access: 'member',
      requiresPassword: false,
      role: 'VIEWER',
      trackActivity: false,
    });

    const roomRes = await request(app.getHttpServer())
      .get('/api/folders/pre_signup_room')
      .set('Authorization', `Bearer ${charlieToken}`);
    expect(roomRes.status).toBe(200);
    expect(roomRes.body.role).toBe('VIEWER');
    expect(roomRes.body.files).toHaveLength(1);

    // Alice sees it in My Rooms
    const aliceDash = await request(app.getHttpServer())
      .get('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(aliceDash.body.owned).toHaveLength(1);
    expect(aliceDash.body.sharedWithMe).toHaveLength(0);
  });

  it('enforces Private (404 to outsiders) vs Searchable + Guest Password (401/200 VIEWER)', async () => {
    await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'private_vault')
      .field('isSearchable', 'false')
      .expect(201);

    // Non-member Bob gets 404 everywhere on private room
    await request(app.getHttpServer())
      .get('/api/folders/private_vault/exists')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .get('/api/folders/private_vault')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(404);

    // Create searchable room
    await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'open_library')
      .field('isSearchable', 'true')
      .field('password', 'guest1234')
      .attach('files', Buffer.from('public info'), 'readme.txt')
      .expect(201);

    // Bob discovers searchable room
    const existsRes = await request(app.getHttpServer())
      .get('/api/folders/open_library/exists')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(200);
    expect(existsRes.body).toEqual({
      exists: true,
      access: 'guest',
      requiresPassword: true,
      trackActivity: false,
    });

    // Wrong password -> 401
    await request(app.getHttpServer())
      .post('/api/folders/open_library/verify')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ password: 'wrong' })
      .expect(401);

    // Correct password -> 200 guest VIEWER token
    const verifyRes = await request(app.getHttpServer())
      .post('/api/folders/open_library/verify')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ password: 'guest1234' })
      .expect(200);
    expect(verifyRes.body.role).toBe('VIEWER');
    const guestToken = verifyRes.body.roomAccessToken as string;

    // Without X-Room-Token -> 403
    await request(app.getHttpServer())
      .get('/api/folders/open_library')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(403);

    // With X-Room-Token -> 200 strictly as VIEWER (members hidden from guests)
    const roomRes = await request(app.getHttpServer())
      .get('/api/folders/open_library')
      .set('Authorization', `Bearer ${bobToken}`)
      .set('X-Room-Token', guestToken)
      .expect(200);
    expect(roomRes.body.role).toBe('VIEWER');
    expect(roomRes.body.accessType).toBe('guest');
    expect(roomRes.body.members).toEqual([]);

    // Guest cannot upload -> 403
    await request(app.getHttpServer())
      .post('/api/folders/open_library/files')
      .set('Authorization', `Bearer ${bobToken}`)
      .set('X-Room-Token', guestToken)
      .attach('files', Buffer.from('nope'), 'nope.txt')
      .expect(403);

    // Owner rotates Guest Password -> old guest token is immediately revoked (403)
    await request(app.getHttpServer())
      .patch('/api/folders/open_library')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ password: 'newpassword99' })
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/folders/open_library')
      .set('Authorization', `Bearer ${bobToken}`)
      .set('X-Room-Token', guestToken)
      .expect(403);

    // Unlocking with the rotated password grants a fresh valid VIEWER token
    const refreshedVerify = await request(app.getHttpServer())
      .post('/api/folders/open_library/verify')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ password: 'newpassword99' })
      .expect(200);
    const refreshedGuestToken = refreshedVerify.body.roomAccessToken as string;
    await request(app.getHttpServer())
      .get('/api/folders/open_library')
      .set('Authorization', `Bearer ${bobToken}`)
      .set('X-Room-Token', refreshedGuestToken)
      .expect(200);

    // Owner switches room back to Private -> guest token immediately invalidated (404)
    await request(app.getHttpServer())
      .patch('/api/folders/open_library')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ isSearchable: false })
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/folders/open_library')
      .set('Authorization', `Bearer ${bobToken}`)
      .set('X-Room-Token', refreshedGuestToken)
      .expect(404);
  });

  it('enforces full OWNER / EDITOR / VIEWER RBAC boundaries and member leave flow', async () => {
    await request(app.getHttpServer())
      .post('/api/folders')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('name', 'rbac_workspace')
      .field('isSearchable', 'false')
      .attach('files', Buffer.from('initial'), 'init.txt')
      .expect(201);

    // OWNER invites Bob as VIEWER
    const inviteRes = await request(app.getHttpServer())
      .post('/api/folders/rbac_workspace/members')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ email: 'bob@sharemai.local', role: 'VIEWER' })
      .expect(201);
    const bobMemberId = inviteRes.body.id as string;

    const initialRoom = await request(app.getHttpServer())
      .get('/api/folders/rbac_workspace')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(200);
    const initFileId = initialRoom.body.files[0].id as string;

    // VIEWER cannot upload, rename, update room settings, or invite members (all 403)
    await request(app.getHttpServer())
      .post('/api/folders/rbac_workspace/files')
      .set('Authorization', `Bearer ${bobToken}`)
      .attach('files', Buffer.from('blocked'), 'blocked.txt')
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/api/folders/rbac_workspace/files/${initFileId}`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ originalName: 'renamed.txt' })
      .expect(403);
    await request(app.getHttpServer())
      .patch('/api/folders/rbac_workspace')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ description: 'hacked' })
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/folders/rbac_workspace/members')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ email: 'charlie@sharemai.local', role: 'VIEWER' })
      .expect(403);

    // OWNER promotes Bob to EDITOR
    await request(app.getHttpServer())
      .patch(`/api/folders/rbac_workspace/members/${bobMemberId}`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ role: 'EDITOR' })
      .expect(200);

    // EDITOR can upload and rename/edit description
    const editorUpload = await request(app.getHttpServer())
      .post('/api/folders/rbac_workspace/files')
      .set('Authorization', `Bearer ${bobToken}`)
      .attach('files', Buffer.from('from editor'), 'editor.txt')
      .expect(201);
    const editorFileId = editorUpload.body.files[0].id as string;

    const editRes = await request(app.getHttpServer())
      .patch(`/api/folders/rbac_workspace/files/${editorFileId}`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({
        originalName: 'editor-renamed.txt',
        description: 'Added by Bob',
      })
      .expect(200);
    expect(editRes.body.originalName).toBe('editor-renamed.txt');
    expect(editRes.body.description).toBe('Added by Bob');

    // EDITOR still gets 403 on room settings and all member management routes
    await request(app.getHttpServer())
      .patch('/api/folders/rbac_workspace')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ description: 'nope' })
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/folders/rbac_workspace/members')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ email: 'charlie@sharemai.local', role: 'VIEWER' })
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/api/folders/rbac_workspace/members/${bobMemberId}`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ role: 'VIEWER' })
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/api/folders/rbac_workspace/members/${bobMemberId}`)
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(403);

    // OWNER demotes Bob back to VIEWER -> Bob can no longer upload (403)
    await request(app.getHttpServer())
      .patch(`/api/folders/rbac_workspace/members/${bobMemberId}`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ role: 'VIEWER' })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/folders/rbac_workspace/files')
      .set('Authorization', `Bearer ${bobToken}`)
      .attach('files', Buffer.from('demoted'), 'demoted.txt')
      .expect(403);

    // OWNER invites Charlie then removes Charlie via DELETE /members/:memberId
    const charlieToken = await signInDevUser(
      app,
      'charlie@sharemai.local',
      'Charlie',
    );
    const charlieInvite = await request(app.getHttpServer())
      .post('/api/folders/rbac_workspace/members')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ email: 'charlie@sharemai.local', role: 'VIEWER' })
      .expect(201);
    const charlieMemberId = charlieInvite.body.id as string;

    await request(app.getHttpServer())
      .get('/api/folders/rbac_workspace')
      .set('Authorization', `Bearer ${charlieToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/folders/rbac_workspace/members/${charlieMemberId}`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/folders/rbac_workspace')
      .set('Authorization', `Bearer ${charlieToken}`)
      .expect(404);

    // OWNER cannot leave their own room -> 400
    await request(app.getHttpServer())
      .post('/api/folders/rbac_workspace/leave')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(400);

    // Invited member Bob leaves the room -> 200, then gets 404 on private room
    await request(app.getHttpServer())
      .post('/api/folders/rbac_workspace/leave')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/folders/rbac_workspace')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(404);
  });
});

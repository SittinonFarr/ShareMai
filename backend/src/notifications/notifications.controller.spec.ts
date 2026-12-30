import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../app.setup';
import {
  USER_SESSION_PURPOSE,
  UserJwtGuard,
} from '../common/guards/user-jwt.guard';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

describe('NotificationsController', () => {
  let app: INestApplication;
  const jwtService = new JwtService({ secret: 'notif-ctrl-secret' });
  const notificationsService = {
    listForUser: jest.fn(),
    markAsRead: jest.fn(),
    markAllAsRead: jest.fn(),
  };

  function signUser(email: string): string {
    return jwtService.sign(
      { sub: 'u-1', email, purpose: USER_SESSION_PURPOSE },
      { expiresIn: 3600 },
    );
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [NotificationsController],
      providers: [
        UserJwtGuard,
        { provide: JwtService, useValue: jwtService },
        { provide: NotificationsService, useValue: notificationsService },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app, 'http://localhost:5173');
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await request(app.getHttpServer()).get('/api/notifications');
    expect(res.status).toBe(401);
  });

  it('lists notifications, marks single notification read, and marks all read for the authenticated user', async () => {
    const token = signUser('bob@sharemai.local');
    const notifId = '00000000-0000-4000-8000-000000000010';

    notificationsService.listForUser.mockResolvedValueOnce({
      unreadCount: 1,
      items: [
        {
          id: notifId,
          folderId: 'f-1',
          folderName: 'team_room',
          type: 'ROOM_INVITE',
          title: 'Invited to team_room',
          message: 'alice@sharemai.local invited you as EDITOR.',
          isRead: false,
          createdAt: '2026-12-30T10:00:00.000Z',
        },
      ],
    });

    const listRes = await request(app.getHttpServer())
      .get('/api/notifications')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.unreadCount).toBe(1);
    expect(listRes.body.items[0].folderName).toBe('team_room');

    notificationsService.markAsRead.mockResolvedValueOnce({
      notification: {
        id: notifId,
        folderId: 'f-1',
        folderName: 'team_room',
        type: 'ROOM_INVITE',
        title: 'Invited to team_room',
        message: 'alice@sharemai.local invited you as EDITOR.',
        isRead: true,
        createdAt: '2026-12-30T10:00:00.000Z',
      },
      unreadCount: 0,
    });

    const singleRes = await request(app.getHttpServer())
      .patch(`/api/notifications/${notifId}/read`)
      .set('Authorization', `Bearer ${token}`);
    expect(singleRes.status).toBe(200);
    expect(singleRes.body.notification.isRead).toBe(true);
    expect(singleRes.body.unreadCount).toBe(0);

    notificationsService.markAllAsRead.mockResolvedValueOnce({
      updatedCount: 2,
      unreadCount: 0,
    });

    const allRes = await request(app.getHttpServer())
      .patch('/api/notifications/read-all')
      .set('Authorization', `Bearer ${token}`);
    expect(allRes.status).toBe(200);
    expect(allRes.body).toEqual({ updatedCount: 2, unreadCount: 0 });
  });

  it('returns 404 for malformed notification UUIDs', async () => {
    const token = signUser('bob@sharemai.local');
    const res = await request(app.getHttpServer())
      .patch('/api/notifications/not-a-uuid/read')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });
});

import {
  BadRequestException,
  ConflictException,
  GoneException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { DataSource, Repository } from 'typeorm';
import { ActivitiesService } from '../activities/activities.service';
import {
  MAX_ROOM_STORAGE_BYTES,
  ROOM_GUEST_TOKEN_PURPOSE,
} from '../common/constants';
import { RoomAccessContext } from '../common/guards/room-access.guard';
import { AuthenticatedUser } from '../common/guards/user-jwt.guard';
import { EnvConfig } from '../config/env.validation';
import { FileEntity } from '../database/entities/file.entity';
import { FolderMemberEntity } from '../database/entities/folder-member.entity';
import { FolderEntity } from '../database/entities/folder.entity';
import { UserEntity } from '../database/entities/user.entity';
import { FileInspectionDispatcher } from '../messaging/file-inspection.dispatcher';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageProvider } from '../storage/storage.interface';
import { UsersService } from '../users/users.service';
import { FoldersService } from './folders.service';

function makeFile(name: string, content = 'data'): Express.Multer.File {
  const buffer = Buffer.from(content);
  return {
    fieldname: 'files',
    originalname: name,
    encoding: '7bit',
    mimetype: 'text/plain',
    size: buffer.length,
    buffer,
    stream: undefined as never,
    destination: '',
    filename: '',
    path: '',
  };
}

describe('FoldersService', () => {
  const ownerUser: AuthenticatedUser = {
    userId: 'user-owner',
    email: 'alice@sharemai.local',
  };
  const jwtService = new JwtService({ secret: 'unit-test-secret' });

  let storageProvider: jest.Mocked<StorageProvider>;
  let folderRepo: {
    findOne: jest.Mock;
    find: jest.Mock;
    save: jest.Mock;
    delete: jest.Mock;
  };
  let memberRepo: {
    findOne: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    delete: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let fileRepo: { find: jest.Mock };
  let userRepo: { find: jest.Mock };
  let usersService: { findByEmail: jest.Mock };
  let activitiesService: {
    recordActivity: jest.Mock;
    listFolderActivities: jest.Mock;
  };
  let notificationsService: {
    createNotification: jest.Mock;
    createManyNotifications: jest.Mock;
  };
  let fileInspectionDispatcher: {
    dispatchFileUploaded: jest.Mock;
  };
  let dataSource: {
    transaction: jest.Mock;
    query: jest.Mock;
  };
  let service: FoldersService;

  beforeEach(() => {
    storageProvider = {
      upload: jest.fn().mockResolvedValue(undefined),
      readObject: jest.fn(),
      getDownloadUrl: jest.fn(),
      getPreviewUrl: jest.fn().mockResolvedValue('http://localhost:3000/api/files/local-preview?token=thumb'),
      deleteObjects: jest.fn().mockResolvedValue(undefined),
    };
    folderRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (entity) => entity),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    memberRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((data) => ({
        id: 'member-1',
        createdAt: new Date(),
        ...data,
      })),
      save: jest.fn(async (entity) => entity),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(),
    };
    fileRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    userRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    usersService = {
      findByEmail: jest.fn().mockResolvedValue(null),
    };
    activitiesService = {
      recordActivity: jest.fn().mockResolvedValue(null),
      listFolderActivities: jest
        .fn()
        .mockResolvedValue({ trackActivity: false, activities: [] }),
    };
    notificationsService = {
      createNotification: jest.fn().mockResolvedValue({}),
      createManyNotifications: jest.fn().mockResolvedValue(undefined),
    };
    fileInspectionDispatcher = {
      dispatchFileUploaded: jest.fn().mockResolvedValue(undefined),
    };
    dataSource = {
      query: jest.fn().mockResolvedValue([]),
      transaction: jest.fn(
        async (cb: (manager: unknown) => Promise<unknown>) => {
          const manager = {
            create: jest.fn((_entity, data) => ({
              createdAt: new Date(),
              updatedAt: new Date(),
              ...data,
            })),
            save: jest.fn(async (_target, entity) => entity),
          };
          return cb(manager);
        },
      ),
    };

    const configService = {
      get: (key: keyof EnvConfig) =>
        key === 'TRASH_RETENTION_MINUTES' ? 5 : undefined,
    } as unknown as ConfigService<EnvConfig, true>;

    service = new FoldersService(
      dataSource as unknown as DataSource,
      folderRepo as unknown as Repository<FolderEntity>,
      memberRepo as unknown as Repository<FolderMemberEntity>,
      fileRepo as unknown as Repository<FileEntity>,
      userRepo as unknown as Repository<UserEntity>,
      usersService as unknown as UsersService,
      storageProvider,
      jwtService,
      activitiesService as unknown as ActivitiesService,
      notificationsService as unknown as NotificationsService,
      configService,
      fileInspectionDispatcher as unknown as FileInspectionDispatcher,
    );
  });

  describe('createFolder', () => {
    it('creates an empty permanent private room without requiring a password or files', async () => {
      const result = await service.createFolder(
        ownerUser,
        {
          name: 'empty_room',
          description: 'Project docs',
          isSearchable: false,
        },
        [],
      );

      expect(result.name).toBe('empty_room');
      expect(result.description).toBe('Project docs');
      expect(result.isSearchable).toBe(false);
      expect(result.role).toBe('OWNER');
      expect(result.fileCount).toBe(0);
      expect(result.usedStorageBytes).toBe(0);
      expect(result.maxStorageBytes).toBe(MAX_ROOM_STORAGE_BYTES);
      expect(storageProvider.upload).not.toHaveBeenCalled();
    });

    it('rejects searchable room creation without a >= 4 char guest password', async () => {
      await expect(
        service.createFolder(
          ownerUser,
          { name: 'public_room', isSearchable: true, password: '123' },
          [],
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createFolder(
          ownerUser,
          { name: 'public_room', isSearchable: true },
          [],
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('creates a room with pre-signup and existing invited members', async () => {
      userRepo.find.mockResolvedValueOnce([
        { id: 'user-bob', email: 'bob@sharemai.local' },
      ]);

      const savedEntities: unknown[] = [];
      dataSource.transaction.mockImplementationOnce(
        async (cb: (manager: unknown) => Promise<unknown>) => {
          const manager = {
            create: jest.fn((_entity, data) => ({
              createdAt: new Date(),
              ...data,
            })),
            save: jest.fn(async (_target, entity) => {
              savedEntities.push(entity);
              return entity;
            }),
          };
          return cb(manager);
        },
      );

      const result = await service.createFolder(
        ownerUser,
        {
          name: 'team_workspace',
          isSearchable: false,
          members: JSON.stringify([
            { email: 'Bob@ShareMai.local', role: 'EDITOR' },
            { email: 'newcomer@sharemai.local' },
          ]),
        },
        [makeFile('spec.txt', 'hello')],
      );

      expect(result.memberCount).toBe(2);
      expect(result.fileCount).toBe(1);
      expect(storageProvider.upload).toHaveBeenCalledTimes(1);
      expect(storageProvider.upload.mock.calls[0][0]).toMatch(/^rooms\//);

      const savedMembers = savedEntities[1] as Array<Partial<FolderMemberEntity>>;
      expect(savedMembers).toHaveLength(2);
      expect(savedMembers[0]).toMatchObject({
        email: 'bob@sharemai.local',
        userId: 'user-bob',
        role: 'EDITOR',
      });
      expect(savedMembers[1]).toMatchObject({
        email: 'newcomer@sharemai.local',
        userId: null,
        role: 'VIEWER',
      });
      expect(notificationsService.createManyNotifications).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            recipientEmail: 'bob@sharemai.local',
            folderName: 'team_workspace',
            type: 'ROOM_INVITE',
          }),
          expect.objectContaining({
            recipientEmail: 'newcomer@sharemai.local',
            folderName: 'team_workspace',
            type: 'ROOM_INVITE',
          }),
        ]),
      );
    });

    it('throws ConflictException when room name already exists', async () => {
      folderRepo.findOne.mockResolvedValueOnce({ id: 'existing-id' });

      await expect(
        service.createFolder(
          ownerUser,
          { name: 'taken_name', isSearchable: false },
          [makeFile('a.txt')],
        ),
      ).rejects.toThrow(ConflictException);

      expect(storageProvider.upload).not.toHaveBeenCalled();
    });

    it('rolls back already-uploaded storage objects when upload or DB transaction fails', async () => {
      storageProvider.upload
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('disk full'));

      await expect(
        service.createFolder(
          ownerUser,
          { name: 'rollback_upload', isSearchable: false },
          [makeFile('one.txt'), makeFile('two.txt')],
        ),
      ).rejects.toThrow('disk full');

      expect(storageProvider.deleteObjects).toHaveBeenCalledTimes(1);
      expect(storageProvider.deleteObjects.mock.calls[0][0]).toHaveLength(1);
      expect(storageProvider.deleteObjects.mock.calls[0][0][0]).toContain(
        'one.txt',
      );

      storageProvider.upload.mockResolvedValue(undefined);
      storageProvider.deleteObjects.mockClear();
      dataSource.transaction.mockRejectedValueOnce(new Error('db write failed'));

      await expect(
        service.createFolder(
          ownerUser,
          { name: 'rollback_db', isSearchable: false },
          [makeFile('first.txt'), makeFile('second.txt')],
        ),
      ).rejects.toThrow('db write failed');

      expect(storageProvider.deleteObjects).toHaveBeenCalledTimes(1);
      expect(storageProvider.deleteObjects.mock.calls[0][0]).toHaveLength(2);
    });

    it('does NOT delete already-committed storage objects if post-commit notification/activity write fails', async () => {
      notificationsService.createManyNotifications.mockRejectedValueOnce(
        new Error('notification store down'),
      );

      const result = await service.createFolder(
        ownerUser,
        {
          name: 'post_commit_safe',
          isSearchable: false,
          members: JSON.stringify([
            { email: 'bob@sharemai.local', role: 'VIEWER' },
          ]),
        },
        [makeFile('keep-me.txt', 'data')],
      );

      expect(result.name).toBe('post_commit_safe');
      expect(storageProvider.upload).toHaveBeenCalledTimes(1);
      expect(storageProvider.deleteObjects).not.toHaveBeenCalled();
    });
  });

  describe('checkFolderExists & verifyFolderPassword', () => {
    it('returns 404 for Private room to non-members and member direct access to OWNER/invited members', async () => {
      folderRepo.findOne.mockResolvedValue({
        id: 'f1',
        name: 'private_room',
        ownerId: 'user-owner',
        isSearchable: false,
        trackActivity: false,
      });

      await expect(
        service.checkFolderExists(
          { userId: 'user-outsider', email: 'outsider@sharemai.local' },
          'private_room',
        ),
      ).rejects.toThrow(NotFoundException);

      await expect(
        service.checkFolderExists(ownerUser, 'private_room'),
      ).resolves.toEqual({
        exists: true,
        access: 'member',
        requiresPassword: false,
        role: 'OWNER',
        trackActivity: false,
      });

      memberRepo.findOne.mockResolvedValueOnce({ id: 'm1', role: 'EDITOR' });
      await expect(
        service.checkFolderExists(
          { userId: 'user-bob', email: 'bob@sharemai.local' },
          'private_room',
        ),
      ).resolves.toEqual({
        exists: true,
        access: 'member',
        requiresPassword: false,
        role: 'EDITOR',
        trackActivity: false,
      });
    });

    it('allows outsiders to discover searchable rooms and unlock strictly as VIEWER', async () => {
      const passwordHash = await bcrypt.hash('guestpass', 4);
      folderRepo.findOne.mockResolvedValue({
        id: 'f1',
        name: 'searchable_room',
        ownerId: 'user-owner',
        owner: { email: 'alice@sharemai.local' },
        isSearchable: true,
        trackActivity: true,
        passwordHash,
      });

      const guest = { userId: 'user-guest', email: 'guest@sharemai.local' };

      await expect(
        service.checkFolderExists(guest, 'searchable_room'),
      ).resolves.toEqual({
        exists: true,
        access: 'guest',
        requiresPassword: true,
        trackActivity: true,
      });

      await expect(
        service.verifyFolderPassword(guest, 'searchable_room', 'wrong', '10.0.0.9'),
      ).rejects.toThrow(UnauthorizedException);

      expect(activitiesService.recordActivity).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'f1', trackActivity: true }),
        expect.objectContaining({
          action: 'ACCESS_DENIED',
          actorEmail: 'guest@sharemai.local',
          ipAddress: '10.0.0.9',
        }),
      );

      const verified = await service.verifyFolderPassword(
        guest,
        'searchable_room',
        'guestpass',
        '10.0.0.9',
      );
      expect(activitiesService.recordActivity).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'f1', trackActivity: true }),
        expect.objectContaining({
          action: 'GUEST_UNLOCKED',
          actorEmail: 'guest@sharemai.local',
          ipAddress: '10.0.0.9',
        }),
      );
      expect(verified.role).toBe('VIEWER');
      const payload = jwtService.verify<{
        purpose: string;
        userId: string;
        folderId: string;
        folderName: string;
        role: string;
        pwdVersion: string;
      }>(verified.roomAccessToken);
      expect(payload).toMatchObject({
        purpose: ROOM_GUEST_TOKEN_PURPOSE,
        userId: 'user-guest',
        folderId: 'f1',
        folderName: 'searchable_room',
        role: 'VIEWER',
      });
      expect(typeof payload.pwdVersion).toBe('string');
      expect(payload.pwdVersion).toHaveLength(16);
    });
  });

  describe('updateRoomSettings & member lifecycle', () => {
    function makeOwnerAccess(overrides: Partial<FolderEntity> = {}): RoomAccessContext {
      return {
        folder: {
          id: 'f1',
          name: 'demo_room',
          description: 'Old',
          ownerId: 'user-owner',
          owner: {
            id: 'user-owner',
            email: 'alice@sharemai.local',
            displayName: 'Alice',
            avatarUrl: null,
          } as UserEntity,
          isSearchable: false,
          passwordHash: null,
          trackActivity: false,
          deletedAt: null,
          purgeAfter: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          files: [],
          members: [],
          ...overrides,
        },
        role: 'OWNER',
        accessType: 'owner',
        memberId: null,
      };
    }

    it('requires a password when toggling Private -> Searchable and clears passwordHash when toggling back to Private', async () => {
      const access = makeOwnerAccess({ isSearchable: false, passwordHash: null });

      await expect(
        service.updateRoomSettings(access, { isSearchable: true }),
      ).rejects.toThrow(BadRequestException);

      const enabled = await service.updateRoomSettings(access, {
        isSearchable: true,
        password: 'open-sesame',
        description: 'Updated description',
      });
      expect(enabled.isSearchable).toBe(true);
      expect(enabled.description).toBe('Updated description');
      expect(access.folder.passwordHash).toBeTruthy();

      const disabled = await service.updateRoomSettings(access, {
        isSearchable: false,
      });
      expect(disabled.isSearchable).toBe(false);
      expect(access.folder.passwordHash).toBeNull();
    });

    it('supports pre-signup invite, blocks owner self-invite, and blocks owner leaving own room', async () => {
      const access = makeOwnerAccess({ trackActivity: true });

      await expect(
        service.inviteMember(access, ownerUser, {
          email: 'ALICE@sharemai.local',
          role: 'EDITOR',
        }),
      ).rejects.toThrow(BadRequestException);

      const invited = await service.inviteMember(
        access,
        ownerUser,
        {
          email: 'NewUser@ShareMai.local',
          role: 'EDITOR',
        },
        '203.0.113.1',
      );
      expect(invited.email).toBe('newuser@sharemai.local');
      expect(invited.userId).toBeNull();
      expect(invited.role).toBe('EDITOR');
      expect(notificationsService.createNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          recipientEmail: 'newuser@sharemai.local',
          folderId: 'f1',
          folderName: 'demo_room',
          type: 'ROOM_INVITE',
        }),
      );
      expect(activitiesService.recordActivity).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'f1', trackActivity: true }),
        expect.objectContaining({
          action: 'MEMBER_INVITED',
          ipAddress: '203.0.113.1',
          metadata: { targetEmail: 'newuser@sharemai.local', role: 'EDITOR' },
        }),
      );

      await expect(service.leaveRoom(access, ownerUser)).rejects.toThrow(
        BadRequestException,
      );

      const memberUser: AuthenticatedUser = {
        userId: 'user-member',
        email: 'member@sharemai.local',
      };
      const memberAccess: RoomAccessContext = {
        ...access,
        role: 'VIEWER',
        accessType: 'member',
        memberId: 'member-1',
      };
      await expect(
        service.leaveRoom(memberAccess, memberUser, '203.0.113.2'),
      ).resolves.toEqual({
        left: true,
      });
      expect(memberRepo.delete).toHaveBeenCalledWith({
        id: 'member-1',
        folderId: 'f1',
      });
      expect(activitiesService.recordActivity).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'f1', trackActivity: true }),
        expect.objectContaining({
          action: 'MEMBER_LEFT',
          actorEmail: 'member@sharemai.local',
          ipAddress: '203.0.113.2',
        }),
      );
    });

    it('updates member role (EDITOR <-> VIEWER), notifies member, removes members, and throws 404 when missing', async () => {
      const access = makeOwnerAccess({ trackActivity: true });
      const existingMember = {
        id: 'member-2',
        folderId: 'f1',
        email: 'bob@sharemai.local',
        userId: 'user-bob',
        role: 'EDITOR',
        createdAt: new Date(),
        user: { displayName: 'Bob', avatarUrl: null },
      };
      memberRepo.findOne.mockResolvedValueOnce(existingMember);

      const demoted = await service.updateMemberRole(
        access,
        ownerUser,
        'member-2',
        { role: 'VIEWER' },
        '203.0.113.3',
      );
      expect(demoted.role).toBe('VIEWER');
      expect(notificationsService.createNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          recipientEmail: 'bob@sharemai.local',
          folderId: 'f1',
          folderName: 'demo_room',
          type: 'ROLE_CHANGED',
        }),
      );
      expect(activitiesService.recordActivity).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'f1', trackActivity: true }),
        expect.objectContaining({
          action: 'MEMBER_ROLE_CHANGED',
          metadata: {
            targetEmail: 'bob@sharemai.local',
            previousRole: 'EDITOR',
            newRole: 'VIEWER',
          },
        }),
      );

      memberRepo.findOne.mockResolvedValueOnce(existingMember);
      memberRepo.delete.mockResolvedValueOnce({ affected: 1 });
      await expect(
        service.removeMember(access, ownerUser, 'member-2', '203.0.113.3'),
      ).resolves.toEqual({
        removed: true,
        memberId: 'member-2',
      });
      expect(activitiesService.recordActivity).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'f1', trackActivity: true }),
        expect.objectContaining({
          action: 'MEMBER_REMOVED',
          metadata: {
            targetEmail: 'bob@sharemai.local',
            previousRole: 'VIEWER',
          },
        }),
      );

      memberRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.removeMember(access, ownerUser, 'missing-id'),
      ).rejects.toThrow(NotFoundException);
    });

    it('soft-deletes rooms to Trash, restores before purgeAfter, rejects restore after expiry, and purges storage before DB on permanent delete', async () => {
      const access = makeOwnerAccess({ trackActivity: true });
      memberRepo.find.mockResolvedValueOnce([{ email: 'bob@sharemai.local' }]);

      const trashed = await service.deleteRoom(
        access,
        ownerUser,
        false,
        '203.0.113.5',
      );
      expect(trashed.permanent).toBe(false);
      expect(access.folder.deletedAt).toBeInstanceOf(Date);
      expect(access.folder.purgeAfter).toBeInstanceOf(Date);
      expect(storageProvider.deleteObjects).not.toHaveBeenCalled();
      expect(notificationsService.createManyNotifications).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            recipientEmail: 'bob@sharemai.local',
            type: 'ROOM_TRASHED',
          }),
        ]),
      );

      // Restoring before purgeAfter succeeds
      const restored = await service.restoreRoom(access, ownerUser);
      expect(restored).toEqual({ restored: true, id: 'f1', name: 'demo_room' });
      expect(access.folder.deletedAt).toBeNull();
      expect(access.folder.purgeAfter).toBeNull();

      // Restoring past purgeAfter throws 410 Gone
      const expiredAccess = makeOwnerAccess({
        deletedAt: new Date(Date.now() - 600_000),
        purgeAfter: new Date(Date.now() - 1_000),
      });
      await expect(
        service.restoreRoom(expiredAccess, ownerUser),
      ).rejects.toThrow(GoneException);

      // Permanent delete removes originals + previews BEFORE DB delete
      const order: string[] = [];
      fileRepo.find.mockResolvedValueOnce([
        {
          id: 'file-1',
          storageKey: 'rooms/f1/a.png',
          previewKey: 'previews/f1/file-1.webp',
        },
      ]);
      storageProvider.deleteObjects.mockImplementationOnce(async (keys) => {
        order.push(`storage:${keys.join(',')}`);
      });
      folderRepo.delete.mockImplementationOnce(async () => {
        order.push('db:folder');
        return { affected: 1 };
      });

      const purged = await service.deleteRoom(expiredAccess, ownerUser, true);
      expect(purged).toEqual({
        deleted: true,
        permanent: true,
        id: 'f1',
        name: 'demo_room',
        deletedFiles: 1,
      });
      expect(order).toEqual([
        'storage:rooms/f1/a.png,previews/f1/file-1.webp',
        'db:folder',
      ]);
    });
  });
});

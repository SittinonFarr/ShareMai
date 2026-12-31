import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DataSource, Repository } from 'typeorm';
import { ActivitiesService } from '../activities/activities.service';
import {
  LOCAL_DOWNLOAD_TOKEN_PURPOSE,
  MAX_ACTIVE_FILES_PER_ROOM,
  MAX_FILE_SIZE_BYTES,
  MAX_ROOM_STORAGE_BYTES,
} from '../common/constants';
import { EnvConfig } from '../config/env.validation';
import { FileEntity } from '../database/entities/file.entity';
import { UserEntity } from '../database/entities/user.entity';
import { FileInspectionDispatcher } from '../messaging/file-inspection.dispatcher';
import { StorageProvider } from '../storage/storage.interface';
import { FilesService } from './files.service';

function makeFile(name: string, size: number): Express.Multer.File {
  return {
    fieldname: 'files',
    originalname: name,
    encoding: '7bit',
    mimetype: 'text/plain',
    size,
    buffer: Buffer.alloc(Math.min(size, 16), 65),
    stream: undefined as never,
    destination: '',
    filename: '',
    path: '',
  };
}

describe('FilesService', () => {
  const jwtService = new JwtService({ secret: 'test-secret' });
  let storageDir: string;
  let storageProvider: jest.Mocked<StorageProvider>;
  let fileRepo: {
    findOne: jest.Mock;
    save: jest.Mock;
    delete: jest.Mock;
  };
  let userRepo: {
    findOne: jest.Mock;
  };
  let dataSource: {
    query: jest.Mock;
    transaction: jest.Mock;
  };
  let activitiesService: {
    recordActivity: jest.Mock;
  };
  let fileInspectionDispatcher: {
    dispatchFileUploaded: jest.Mock;
  };

  function makeService(driver: 'local' | 'gcs' = 'local'): FilesService {
    const configService = {
      get: (key: keyof EnvConfig) => {
        if (key === 'STORAGE_DRIVER') return driver;
        if (key === 'LOCAL_STORAGE_DIR') return storageDir;
        if (key === 'TRASH_RETENTION_MINUTES') return 5;
        return undefined;
      },
    } as unknown as ConfigService<EnvConfig, true>;

    return new FilesService(
      dataSource as unknown as DataSource,
      fileRepo as unknown as Repository<FileEntity>,
      userRepo as unknown as Repository<UserEntity>,
      storageProvider,
      jwtService,
      configService,
      activitiesService as unknown as ActivitiesService,
      fileInspectionDispatcher as unknown as FileInspectionDispatcher,
    );
  }

  function signDownloadToken(
    storageKey: string,
    originalName = 'a.txt',
    expiresIn = 60,
    signer: JwtService = jwtService,
  ): string {
    return signer.sign(
      {
        storageKey,
        originalName,
        purpose: LOCAL_DOWNLOAD_TOKEN_PURPOSE,
      },
      { expiresIn },
    );
  }

  beforeEach(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sharemai-files-'));
    storageProvider = {
      upload: jest.fn().mockResolvedValue(undefined),
      readObject: jest.fn(),
      getDownloadUrl: jest.fn(),
      getPreviewUrl: jest.fn(),
      deleteObjects: jest.fn().mockResolvedValue(undefined),
    };
    fileRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (entity) => entity),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    userRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 'u1',
        email: 'alice@sharemai.local',
        displayName: 'Alice',
        avatarUrl: null,
      }),
    };
    dataSource = {
      query: jest.fn().mockResolvedValue([{ file_count: 0, used_storage_bytes: 0 }]),
      transaction: jest.fn(),
    };
    activitiesService = {
      recordActivity: jest.fn().mockResolvedValue(null),
    };
    fileInspectionDispatcher = {
      dispatchFileUploaded: jest.fn().mockResolvedValue(undefined),
    };
  });

  afterEach(async () => {
    await fs.rm(storageDir, { recursive: true, force: true });
  });

  describe('uploadRoomFiles & FinOps quota', () => {
    const user = { userId: 'u1', email: 'alice@sharemai.local' };
    const untrackedRoom = {
      id: 'f1',
      name: 'workspace',
      ownerId: 'u1',
      ownerEmail: 'alice@sharemai.local',
      trackActivity: false,
    };

    it('rejects files > 10 MB with 413 before touching storage', async () => {
      const service = makeService('local');
      await expect(
        service.uploadRoomFiles(untrackedRoom, user, [
          makeFile('giant.bin', MAX_FILE_SIZE_BYTES + 1),
        ]),
      ).rejects.toThrow(PayloadTooLargeException);

      expect(storageProvider.upload).not.toHaveBeenCalled();
    });

    it('rejects uploads pushing room past 50 active files with 413 before touching storage', async () => {
      dataSource.query.mockResolvedValueOnce([
        { file_count: MAX_ACTIVE_FILES_PER_ROOM, used_storage_bytes: 1024 },
      ]);
      const service = makeService('local');

      await expect(
        service.uploadRoomFiles(untrackedRoom, user, [
          makeFile('extra.txt', 100),
        ]),
      ).rejects.toThrow(PayloadTooLargeException);

      expect(storageProvider.upload).not.toHaveBeenCalled();
    });

    it('rejects uploads pushing room past 100 MB cap with 413 and remaining quota details', async () => {
      const used = MAX_ROOM_STORAGE_BYTES - 1000;
      dataSource.query.mockResolvedValueOnce([
        { file_count: 10, used_storage_bytes: used },
      ]);
      const service = makeService('local');

      let caught: unknown;
      try {
        await service.uploadRoomFiles(untrackedRoom, user, [
          makeFile('overflow.bin', 1001),
        ]);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(PayloadTooLargeException);
      const body = (caught as PayloadTooLargeException).getResponse() as Record<
        string,
        unknown
      >;
      expect(body.remainingStorageBytes).toBe(1000);
      expect(body.maxStorageBytes).toBe(MAX_ROOM_STORAGE_BYTES);
      expect(storageProvider.upload).not.toHaveBeenCalled();
    });

    it('rolls back uploaded storage objects if transactional re-check detects a concurrent 100 MB breach', async () => {
      // Pre-flight sees plenty of room, then inside locked transaction another request filled it
      dataSource.query.mockResolvedValueOnce([
        { file_count: 5, used_storage_bytes: 50_000_000 },
      ]);
      dataSource.transaction.mockImplementationOnce(
        async (cb: (manager: unknown) => Promise<unknown>) => {
          const manager = {
            query: jest
              .fn()
              .mockResolvedValueOnce([{ id: 'f1' }])
              .mockResolvedValueOnce([
                { file_count: 10, used_storage_bytes: MAX_ROOM_STORAGE_BYTES - 100 },
              ]),
            create: jest.fn(),
            save: jest.fn(),
          };
          return cb(manager);
        },
      );

      const service = makeService('local');
      await expect(
        service.uploadRoomFiles(untrackedRoom, user, [
          makeFile('raced.bin', 500),
        ]),
      ).rejects.toThrow(PayloadTooLargeException);

      expect(storageProvider.upload).toHaveBeenCalledTimes(1);
      expect(storageProvider.deleteObjects).toHaveBeenCalledTimes(1);
      expect(storageProvider.deleteObjects.mock.calls[0][0][0]).toContain(
        'raced.bin',
      );
    });
  });

  describe('updateFileMetadata & download activity recording', () => {
    const actor = { userId: 'u1', email: 'alice@sharemai.local' };

    it('updates sanitized originalName and description, records FILE_UPDATED, and rejects empty payloads', async () => {
      const service = makeService('local');
      const trackedRoom = {
        id: 'f1',
        name: 'audited_room',
        ownerId: 'u1',
        ownerEmail: 'alice@sharemai.local',
        trackActivity: true,
      };

      await expect(
        service.updateFileMetadata(trackedRoom, actor, 'file-1', {}),
      ).rejects.toThrow(BadRequestException);

      fileRepo.findOne.mockResolvedValueOnce({
        id: 'file-1',
        folderId: 'f1',
        originalName: 'old.txt',
        description: '',
        mimeType: 'text/plain',
        sizeBytes: 12,
        uploadedByUserId: 'u1',
        uploadedByUser: {
          id: 'u1',
          email: 'alice@sharemai.local',
          displayName: 'Alice',
          avatarUrl: null,
        },
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const updated = await service.updateFileMetadata(
        trackedRoom,
        actor,
        'file-1',
        {
          originalName: '../renamed.txt',
          description: 'Final draft',
        },
        '203.0.113.10',
      );

      expect(updated.originalName).toBe('renamed.txt');
      expect(updated.description).toBe('Final draft');
      expect(activitiesService.recordActivity).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'f1', trackActivity: true }),
        expect.objectContaining({
          action: 'FILE_UPDATED',
          fileId: 'file-1',
          ipAddress: '203.0.113.10',
          metadata: {
            previousName: 'old.txt',
            originalName: 'renamed.txt',
            descriptionUpdated: true,
          },
        }),
      );
    });

    it('records FILE_DOWNLOADED when creating a signed download URL', async () => {
      const service = makeService('local');
      const trackedRoom = {
        id: 'f1',
        name: 'audited_room',
        ownerId: 'u-owner',
        ownerEmail: 'alice@sharemai.local',
        trackActivity: true,
      };
      fileRepo.findOne.mockResolvedValueOnce({
        id: 'file-2',
        folderId: 'f1',
        originalName: 'report.pdf',
        storageKey: 'rooms/f1/report.pdf',
        sizeBytes: 2048,
        scanStatus: 'VERIFIED',
      });
      storageProvider.getDownloadUrl.mockResolvedValueOnce(
        'http://localhost:3000/api/files/local-download?token=abc',
      );

      const res = await service.createDownloadUrl(
        trackedRoom,
        { userId: 'u-bob', email: 'bob@sharemai.local' },
        'file-2',
        '198.51.100.2',
      );

      expect(res.downloadUrl).toContain('local-download');
      expect(activitiesService.recordActivity).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'f1', trackActivity: true }),
        expect.objectContaining({
          action: 'FILE_DOWNLOADED',
          actorEmail: 'bob@sharemai.local',
          fileId: 'file-2',
          ipAddress: '198.51.100.2',
          metadata: { fileName: 'report.pdf', sizeBytes: 2048 },
        }),
      );
    });

    it('blocks EDITOR from permanent file delete (403) while allowing soft-delete, and purges storage before DB for OWNER', async () => {
      const service = makeService('local');
      const trackedRoom = {
        id: 'f1',
        name: 'audited_room',
        ownerId: 'u-owner',
        ownerEmail: 'alice@sharemai.local',
        trackActivity: true,
      };
      const editor = { userId: 'u-editor', email: 'bob@sharemai.local' };

      await expect(
        service.deleteFile(trackedRoom, editor, 'EDITOR', 'file-1', true),
      ).rejects.toThrow(ForbiddenException);

      fileRepo.findOne.mockResolvedValueOnce({
        id: 'file-1',
        folderId: 'f1',
        originalName: 'notes.txt',
        storageKey: 'rooms/f1/notes.txt',
        previewKey: 'previews/f1/file-1.webp',
        sizeBytes: 100,
        deletedAt: null,
        purgeAfter: null,
      });

      const softRes = await service.deleteFile(
        trackedRoom,
        editor,
        'EDITOR',
        'file-1',
        false,
      );
      expect(softRes.permanent).toBe(false);
      expect(storageProvider.deleteObjects).not.toHaveBeenCalled();

      // OWNER permanent delete removes storage + preview BEFORE DB row
      const order: string[] = [];
      fileRepo.findOne.mockResolvedValueOnce({
        id: 'file-1',
        folderId: 'f1',
        originalName: 'notes.txt',
        storageKey: 'rooms/f1/notes.txt',
        previewKey: 'previews/f1/file-1.webp',
        deletedAt: new Date(),
      });
      storageProvider.deleteObjects.mockImplementationOnce(async (keys) => {
        order.push(`storage:${keys.join(',')}`);
      });
      fileRepo.delete.mockImplementationOnce(async () => {
        order.push('db:file');
        return { affected: 1 };
      });

      const permRes = await service.deleteFile(
        trackedRoom,
        actor,
        'OWNER',
        'file-1',
        true,
      );
      expect(permRes).toEqual({
        deleted: true,
        permanent: true,
        id: 'file-1',
        originalName: 'notes.txt',
      });
      expect(order).toEqual([
        'storage:rooms/f1/notes.txt,previews/f1/file-1.webp',
        'db:file',
      ]);
    });

    it('enforces VERIFIED-only downloads and previews (409 while SCANNING, 403 when QUARANTINED)', async () => {
      const service = makeService('local');
      const trackedRoom = {
        id: 'f1',
        name: 'audited_room',
        ownerId: 'u-owner',
        ownerEmail: 'alice@sharemai.local',
        trackActivity: true,
      };

      fileRepo.findOne.mockResolvedValue({
        id: 'file-scan',
        folderId: 'f1',
        originalName: 'pending.pdf',
        storageKey: 'rooms/f1/pending.pdf',
        mimeType: 'application/pdf',
        scanStatus: 'SCANNING',
      });
      await expect(
        service.createDownloadUrl(trackedRoom, actor, 'file-scan'),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.getFilePreview(trackedRoom, actor, 'file-scan'),
      ).rejects.toThrow(ConflictException);

      fileRepo.findOne.mockResolvedValue({
        id: 'file-bad',
        folderId: 'f1',
        originalName: 'fake.png',
        storageKey: '',
        mimeType: 'image/png',
        scanStatus: 'QUARANTINED',
        scanReason: 'Blocked active HTML',
      });
      await expect(
        service.createDownloadUrl(trackedRoom, actor, 'file-bad'),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.getFilePreview(trackedRoom, actor, 'file-bad'),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('resolveLocalDownload', () => {
    it('throws NotFoundException when STORAGE_DRIVER is not local', async () => {
      const token = signDownloadToken('rooms/f1/a.txt');

      await expect(makeService('gcs').resolveLocalDownload(token)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws UnauthorizedException for missing, invalid, expired, or wrong-purpose tokens', async () => {
      const service = makeService('local');

      await expect(service.resolveLocalDownload(undefined)).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(service.resolveLocalDownload('')).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(service.resolveLocalDownload('bad-token')).rejects.toThrow(
        UnauthorizedException,
      );

      const wrongSecret = new JwtService({ secret: 'different-secret' });
      await expect(
        service.resolveLocalDownload(
          signDownloadToken('rooms/f1/a.txt', 'a.txt', 60, wrongSecret),
        ),
      ).rejects.toThrow(UnauthorizedException);

      await expect(
        service.resolveLocalDownload(
          signDownloadToken('rooms/f1/a.txt', 'a.txt', -1),
        ),
      ).rejects.toThrow(UnauthorizedException);

      const guestJwt = jwtService.sign(
        {
          purpose: 'room-guest',
          userId: 'u1',
          folderId: 'folder-1',
          folderName: 'demo',
          role: 'VIEWER',
        },
        { expiresIn: 60 },
      );
      await expect(service.resolveLocalDownload(guestJwt)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('throws ForbiddenException when signed storageKey attempts path traversal', async () => {
      const service = makeService('local');

      for (const key of ['../outside.txt', 'rooms/../../outside.txt']) {
        await expect(
          service.resolveLocalDownload(signDownloadToken(key, 'outside.txt')),
        ).rejects.toThrow(ForbiddenException);
      }
    });

    it('throws NotFoundException when file does not exist on disk', async () => {
      const service = makeService('local');
      await expect(
        service.resolveLocalDownload(
          signDownloadToken('rooms/f1/missing.txt', 'missing.txt'),
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('returns resolved path, attachment header, and size for a valid local file', async () => {
      const relKey = 'rooms/f1/hello.txt';
      const fullPath = path.join(storageDir, relKey);
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, 'hello local download');

      const service = makeService('local');
      const result = await service.resolveLocalDownload(
        signDownloadToken(relKey, 'hello.txt'),
      );
      expect(result.filePath).toBe(await fs.realpath(fullPath));
      expect(result.sizeBytes).toBe(20);
      expect(result.contentDisposition.startsWith('attachment; filename=')).toBe(
        true,
      );
      expect(result.contentDisposition).toContain('"hello.txt"');
    });
  });
});

import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { EnvConfig } from '../config/env.validation';
import { FileEntity } from '../database/entities/file.entity';
import { FolderEntity } from '../database/entities/folder.entity';
import { StorageProvider } from '../storage/storage.interface';
import { CleanupService } from './cleanup.service';

describe('CleanupService (Trash & Quarantine Sweeper)', () => {
  let folderRepo: {
    find: jest.Mock;
    delete: jest.Mock;
  };
  let fileRepo: {
    find: jest.Mock;
    delete: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let quarantineQb: {
    where: jest.Mock;
    andWhere: jest.Mock;
    getMany: jest.Mock;
  };
  let storageProvider: jest.Mocked<StorageProvider>;

  function makeService(enableLocalCron = false): CleanupService {
    const configService = {
      get: (key: keyof EnvConfig) =>
        key === 'ENABLE_LOCAL_CRON' ? enableLocalCron : undefined,
    } as unknown as ConfigService<EnvConfig, true>;

    return new CleanupService(
      folderRepo as unknown as Repository<FolderEntity>,
      fileRepo as unknown as Repository<FileEntity>,
      storageProvider,
      configService,
    );
  }

  beforeEach(() => {
    folderRepo = {
      find: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    quarantineQb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    fileRepo = {
      find: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn().mockReturnValue(quarantineQb),
    };
    storageProvider = {
      upload: jest.fn(),
      readObject: jest.fn(),
      getDownloadUrl: jest.fn(),
      getPreviewUrl: jest.fn(),
      deleteObjects: jest.fn().mockResolvedValue(undefined),
    };
  });

  it('returns zero counts when no trashed or quarantined items are due for purge', async () => {
    const result = await makeService().cleanupExpiredFolders();
    expect(result).toEqual({ deletedFolders: 0, deletedFiles: 0 });
    expect(storageProvider.deleteObjects).not.toHaveBeenCalled();
  });

  it('deletes originals and preview thumbnails from storage BEFORE deleting DB rows for expired trashed rooms, trashed files, and quarantined leftovers', async () => {
    const callOrder: string[] = [];

    folderRepo.find.mockResolvedValueOnce([
      {
        id: 'folder-1',
        name: 'old_room',
        files: [
          {
            id: 'f-1',
            storageKey: 'rooms/folder-1/f-1-pic.png',
            previewKey: 'previews/folder-1/f-1.webp',
          },
        ],
      },
    ]);
    fileRepo.find.mockResolvedValueOnce([
      {
        id: 'f-2',
        storageKey: 'rooms/active-room/f-2-doc.pdf',
        previewKey: null,
      },
    ]);
    quarantineQb.getMany.mockResolvedValueOnce([
      {
        id: 'f-3',
        storageKey: 'rooms/active-room/f-3-spoof.png',
        previewKey: 'previews/active-room/f-3.webp',
        scanStatus: 'QUARANTINED',
      },
    ]);

    storageProvider.deleteObjects.mockImplementation(async (keys) => {
      callOrder.push(`storage:${keys.join(',')}`);
    });
    folderRepo.delete.mockImplementation(async ({ id }) => {
      callOrder.push(`db-folder:${id}`);
      return { affected: 1 };
    });
    fileRepo.delete.mockImplementation(async ({ id }) => {
      callOrder.push(`db-file:${id}`);
      return { affected: 1 };
    });

    const result = await makeService().cleanupExpiredFolders();

    expect(result).toEqual({ deletedFolders: 1, deletedFiles: 3 });
    expect(callOrder).toEqual([
      'storage:rooms/folder-1/f-1-pic.png,previews/folder-1/f-1.webp',
      'db-folder:folder-1',
      'storage:rooms/active-room/f-2-doc.pdf',
      'db-file:f-2',
      'storage:rooms/active-room/f-3-spoof.png,previews/active-room/f-3.webp',
      'db-file:f-3',
    ]);
  });

  it('preserves DB rows when storage deletion fails so the next sweep retries safely', async () => {
    folderRepo.find.mockResolvedValueOnce([
      {
        id: 'folder-fail',
        name: 'retry_room',
        files: [{ id: 'f-1', storageKey: 'rooms/folder-fail/a.txt', previewKey: null }],
      },
    ]);
    storageProvider.deleteObjects.mockRejectedValueOnce(new Error('GCS timeout'));

    const result = await makeService().cleanupExpiredFolders();

    expect(result).toEqual({ deletedFolders: 0, deletedFiles: 0 });
    expect(folderRepo.delete).not.toHaveBeenCalled();
  });

  it('skips running when ENABLE_LOCAL_CRON is false and runs safely when true', async () => {
    const disabled = makeService(false);
    const disabledSpy = jest.spyOn(disabled, 'cleanupExpiredFolders');
    await disabled.handleLocalCron();
    expect(disabledSpy).not.toHaveBeenCalled();

    const enabled = makeService(true);
    const enabledSpy = jest.spyOn(enabled, 'cleanupExpiredFolders');
    await enabled.handleLocalCron();
    expect(enabledSpy).toHaveBeenCalledTimes(1);
  });
});

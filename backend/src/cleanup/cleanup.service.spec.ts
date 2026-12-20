import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { EnvConfig } from '../config/env.validation';
import { FolderEntity } from '../database/entities/folder.entity';
import { StorageProvider } from '../storage/storage.interface';
import { CleanupService } from './cleanup.service';

describe('CleanupService', () => {
  let storageProvider: jest.Mocked<StorageProvider>;
  let folderRepo: {
    createQueryBuilder: jest.Mock;
    delete: jest.Mock;
  };
  let queryBuilder: {
    leftJoinAndSelect: jest.Mock;
    where: jest.Mock;
    getMany: jest.Mock;
  };

  function makeService(enableLocalCron = false): CleanupService {
    const configService = {
      get: (key: keyof EnvConfig) =>
        key === 'ENABLE_LOCAL_CRON' ? enableLocalCron : undefined,
    } as unknown as ConfigService<EnvConfig, true>;

    return new CleanupService(
      folderRepo as unknown as Repository<FolderEntity>,
      storageProvider,
      configService,
    );
  }

  beforeEach(() => {
    storageProvider = {
      upload: jest.fn(),
      getDownloadUrl: jest.fn(),
      deleteObjects: jest.fn().mockResolvedValue(undefined),
    };
    queryBuilder = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    folderRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
  });

  it('deletes storage objects BEFORE deleting folder DB rows and returns counts', async () => {
    const events: string[] = [];
    queryBuilder.getMany.mockResolvedValueOnce([
      {
        id: 'f1',
        files: [
          { storageKey: 'folders/f1/1-a.txt' },
          { storageKey: 'folders/f1/2-b.txt' },
        ],
      },
      {
        id: 'f2',
        files: [{ storageKey: 'folders/f2/3-c.txt' }],
      },
    ]);
    storageProvider.deleteObjects.mockImplementation(async (keys) => {
      const folderId = keys[0].split('/')[1];
      events.push(`delete-storage:${folderId}`);
    });
    folderRepo.delete.mockImplementation(async (id: string) => {
      events.push(`delete-db:${id}`);
      return { affected: 1 };
    });

    const result = await makeService().cleanupExpiredFolders();

    expect(events).toEqual([
      'delete-storage:f1',
      'delete-db:f1',
      'delete-storage:f2',
      'delete-db:f2',
    ]);
    expect(storageProvider.deleteObjects).toHaveBeenNthCalledWith(1, [
      'folders/f1/1-a.txt',
      'folders/f1/2-b.txt',
    ]);
    expect(storageProvider.deleteObjects).toHaveBeenNthCalledWith(2, [
      'folders/f2/3-c.txt',
    ]);
    expect(result).toEqual({ deletedFolders: 2, deletedFiles: 3 });
  });

  it('propagates error and skips DB deletion if storage delete fails', async () => {
    queryBuilder.getMany.mockResolvedValueOnce([
      {
        id: 'f1',
        files: [{ storageKey: 'folders/f1/1-a.txt' }],
      },
    ]);
    storageProvider.deleteObjects.mockRejectedValueOnce(
      new Error('storage failure'),
    );

    await expect(makeService().cleanupExpiredFolders()).rejects.toThrow(
      'storage failure',
    );
    expect(folderRepo.delete).not.toHaveBeenCalled();
  });

  it('returns zeroes when no expired folders exist', async () => {
    queryBuilder.getMany.mockResolvedValueOnce([]);

    const result = await makeService().cleanupExpiredFolders();

    expect(result).toEqual({ deletedFolders: 0, deletedFiles: 0 });
    expect(storageProvider.deleteObjects).not.toHaveBeenCalled();
    expect(folderRepo.delete).not.toHaveBeenCalled();
  });

  it('handles expired folder with 0 files without calling deleteObjects', async () => {
    queryBuilder.getMany.mockResolvedValueOnce([{ id: 'empty-f', files: [] }]);

    const result = await makeService().cleanupExpiredFolders();

    expect(storageProvider.deleteObjects).not.toHaveBeenCalled();
    expect(folderRepo.delete).toHaveBeenCalledWith('empty-f');
    expect(result).toEqual({ deletedFolders: 1, deletedFiles: 0 });
  });

  it('does not run cleanup in handleLocalCron when ENABLE_LOCAL_CRON is false', async () => {
    await makeService(false).handleLocalCron();

    expect(folderRepo.createQueryBuilder).not.toHaveBeenCalled();
    expect(storageProvider.deleteObjects).not.toHaveBeenCalled();
  });

  it('runs cleanup in handleLocalCron when ENABLE_LOCAL_CRON is true', async () => {
    queryBuilder.getMany.mockResolvedValueOnce([
      { id: 'cron-f1', files: [{ storageKey: 'folders/cron-f1/a.txt' }] },
    ]);

    await makeService(true).handleLocalCron();

    expect(storageProvider.deleteObjects).toHaveBeenCalledWith([
      'folders/cron-f1/a.txt',
    ]);
    expect(folderRepo.delete).toHaveBeenCalledWith('cron-f1');
  });

  it('catches and does not rethrow errors inside handleLocalCron', async () => {
    queryBuilder.getMany.mockRejectedValueOnce(new Error('db unavailable'));

    await expect(makeService(true).handleLocalCron()).resolves.toBeUndefined();
  });
});

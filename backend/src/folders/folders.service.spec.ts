import { ConflictException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DataSource, Repository } from 'typeorm';
import { FolderEntity } from '../database/entities/folder.entity';
import { StorageProvider } from '../storage/storage.interface';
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
  let storageProvider: jest.Mocked<StorageProvider>;
  let folderRepo: {
    findOne: jest.Mock;
    delete: jest.Mock;
  };
  let dataSource: {
    transaction: jest.Mock;
    query: jest.Mock;
  };
  let service: FoldersService;

  beforeEach(() => {
    storageProvider = {
      upload: jest.fn().mockResolvedValue(undefined),
      getDownloadUrl: jest.fn(),
      deleteObjects: jest.fn().mockResolvedValue(undefined),
    };
    folderRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    dataSource = {
      query: jest.fn(),
      transaction: jest.fn(),
    };

    service = new FoldersService(
      dataSource as unknown as DataSource,
      folderRepo as unknown as Repository<FolderEntity>,
      storageProvider,
      new JwtService({ secret: 'unit-test-secret' }),
    );
  });

  it('rolls back already-uploaded storage objects when a subsequent upload fails', async () => {
    storageProvider.upload
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('disk full'));

    await expect(
      service.createFolder(
        { name: 'rollback_test', password: 'secret', ttlMinutes: 5 },
        [makeFile('one.txt'), makeFile('two.txt')],
      ),
    ).rejects.toThrow('disk full');

    expect(storageProvider.upload).toHaveBeenCalledTimes(2);
    expect(storageProvider.deleteObjects).toHaveBeenCalledTimes(1);
    const deletedKeys = storageProvider.deleteObjects.mock.calls[0][0];
    expect(deletedKeys).toHaveLength(1);
    expect(deletedKeys[0]).toContain('one.txt');
  });

  it('rolls back all uploaded storage objects when DB transaction fails', async () => {
    dataSource.transaction.mockRejectedValueOnce(new Error('db write failed'));

    await expect(
      service.createFolder(
        { name: 'db_fail_test', password: 'secret', ttlMinutes: 2 },
        [makeFile('first.txt'), makeFile('second.txt')],
      ),
    ).rejects.toThrow('db write failed');

    expect(storageProvider.upload).toHaveBeenCalledTimes(2);
    expect(storageProvider.deleteObjects).toHaveBeenCalledTimes(1);
    const deletedKeys = storageProvider.deleteObjects.mock.calls[0][0];
    expect(deletedKeys).toHaveLength(2);
  });

  it('throws ConflictException when an active folder with the same name exists', async () => {
    folderRepo.findOne.mockResolvedValueOnce({
      id: 'existing-id',
      name: 'taken_name',
      files: [],
    });
    dataSource.query.mockResolvedValueOnce([{ is_active: true }]);

    await expect(
      service.createFolder(
        { name: 'taken_name', password: 'secret', ttlMinutes: 5 },
        [makeFile('a.txt')],
      ),
    ).rejects.toThrow(ConflictException);

    expect(storageProvider.upload).not.toHaveBeenCalled();
    expect(storageProvider.deleteObjects).not.toHaveBeenCalled();
  });

  it('purges expired folder storage objects BEFORE deleting its DB row', async () => {
    const events: string[] = [];

    folderRepo.findOne.mockResolvedValueOnce({
      id: 'old-id',
      name: 'reuse_name',
      files: [
        { storageKey: 'folders/old-id/1-old.txt' },
        { storageKey: 'folders/old-id/2-old.pdf' },
      ],
    });
    dataSource.query.mockResolvedValueOnce([{ is_active: false }]);

    storageProvider.deleteObjects.mockImplementationOnce(async () => {
      events.push('delete-storage');
    });
    folderRepo.delete.mockImplementationOnce(async () => {
      events.push('delete-db');
      return { affected: 1 };
    });

    const expiresAt = new Date(Date.now() + 60_000);
    dataSource.transaction.mockImplementationOnce(
      async (cb: (manager: unknown) => Promise<unknown>) => {
        const manager = {
          query: jest.fn().mockResolvedValueOnce([{ expires_at: expiresAt }]),
          create: jest.fn((_entity, data) => ({ id: 'new-id', ...data })),
          save: jest.fn(async (_target, entity) => entity),
        };
        return cb(manager);
      },
    );

    const result = await service.createFolder(
      { name: 'reuse_name', password: 'secret', ttlMinutes: 1 },
      [makeFile('fresh.txt')],
    );

    expect(events).toEqual(['delete-storage', 'delete-db']);
    expect(storageProvider.deleteObjects).toHaveBeenCalledWith([
      'folders/old-id/1-old.txt',
      'folders/old-id/2-old.pdf',
    ]);
    expect(folderRepo.delete).toHaveBeenCalledWith('old-id');
    expect(result.folderName).toBe('reuse_name');
    expect(result.ttlMinutes).toBe(1);
    expect(result.fileCount).toBe(1);
    expect(result.expiresAt).toBe(expiresAt.toISOString());
  });
});

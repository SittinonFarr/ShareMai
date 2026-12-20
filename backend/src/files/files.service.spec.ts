import {
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Repository } from 'typeorm';
import { LOCAL_DOWNLOAD_TOKEN_PURPOSE } from '../common/constants';
import { EnvConfig } from '../config/env.validation';
import { FileEntity } from '../database/entities/file.entity';
import { StorageProvider } from '../storage/storage.interface';
import { FilesService } from './files.service';

describe('FilesService.resolveLocalDownload', () => {
  const jwtService = new JwtService({ secret: 'test-secret' });
  let storageDir: string;
  let storageProvider: jest.Mocked<StorageProvider>;
  let fileRepo: jest.Mocked<Repository<FileEntity>>;

  function makeService(driver: 'local' | 'gcs' = 'local'): FilesService {
    const configService = {
      get: (key: keyof EnvConfig) => {
        if (key === 'STORAGE_DRIVER') return driver;
        if (key === 'LOCAL_STORAGE_DIR') return storageDir;
        return undefined;
      },
    } as unknown as ConfigService<EnvConfig, true>;

    return new FilesService(
      fileRepo,
      storageProvider,
      jwtService,
      configService,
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
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tempdrive-files-'));
    storageProvider = {
      upload: jest.fn(),
      getDownloadUrl: jest.fn(),
      deleteObjects: jest.fn(),
    };
    fileRepo = {
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<FileEntity>>;
  });

  afterEach(async () => {
    await fs.rm(storageDir, { recursive: true, force: true });
  });

  it('throws NotFoundException when STORAGE_DRIVER is not local', async () => {
    const token = signDownloadToken('folders/f1/a.txt');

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
        signDownloadToken('folders/f1/a.txt', 'a.txt', 60, wrongSecret),
      ),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      service.resolveLocalDownload(signDownloadToken('folders/f1/a.txt', 'a.txt', -1)),
    ).rejects.toThrow(UnauthorizedException);

    const folderJwt = jwtService.sign(
      { folderId: 'folder-1', folderName: 'demo' },
      { expiresIn: 60 },
    );
    await expect(service.resolveLocalDownload(folderJwt)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('throws ForbiddenException when signed storageKey attempts path traversal', async () => {
    const service = makeService('local');

    for (const key of ['../outside.txt', 'folders/../../outside.txt']) {
      await expect(
        service.resolveLocalDownload(signDownloadToken(key, 'outside.txt')),
      ).rejects.toThrow(ForbiddenException);
    }
  });

  it('throws NotFoundException when file does not exist on disk', async () => {
    const service = makeService('local');
    await expect(
      service.resolveLocalDownload(
        signDownloadToken('folders/f1/missing.txt', 'missing.txt'),
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('returns resolved path, attachment header, and size for a valid local file', async () => {
    const relKey = 'folders/f1/hello.txt';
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

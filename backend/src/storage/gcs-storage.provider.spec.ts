import { Storage } from '@google-cloud/storage';
import { GcsStorageProvider } from './gcs-storage.provider';

function createMockStorage() {
  const fileMocks = new Map<
    string,
    { save: jest.Mock; download: jest.Mock; getSignedUrl: jest.Mock; delete: jest.Mock }
  >();
  const getFileMock = (key: string) => {
    let entry = fileMocks.get(key);
    if (!entry) {
      entry = {
        save: jest.fn().mockResolvedValue(undefined),
        download: jest.fn().mockResolvedValue([Buffer.from('downloaded-bytes')]),
        getSignedUrl: jest.fn().mockResolvedValue(['https://storage.googleapis.com/signed']),
        delete: jest.fn().mockResolvedValue(undefined),
      };
      fileMocks.set(key, entry);
    }
    return entry;
  };
  const bucketMock = {
    file: jest.fn((key: string) => getFileMock(key)),
  };
  const storageMock = {
    bucket: jest.fn(() => bucketMock),
  };

  return {
    storage: storageMock as unknown as Storage,
    storageMock,
    bucketMock,
    getFileMock,
  };
}

describe('GcsStorageProvider', () => {
  const bucketName = 'sharemai-files-test';

  it('uploads buffer to the configured bucket with key, contentType, and resumable disabled', async () => {
    const { storage, storageMock, bucketMock, getFileMock } = createMockStorage();
    const provider = new GcsStorageProvider(bucketName, storage);
    const key = 'folders/folder-1/file-1-report.pdf';
    const content = Buffer.from('pdf-bytes');

    await provider.upload(key, content, 'application/pdf');

    expect(storageMock.bucket).toHaveBeenCalledWith(bucketName);
    expect(bucketMock.file).toHaveBeenCalledWith(key);
    expect(getFileMock(key).save).toHaveBeenCalledWith(content, {
      contentType: 'application/pdf',
      resumable: false,
    });
  });

  it('generates a 60s V4 signed read URL with sanitized attachment responseDisposition', async () => {
    const fixedNow = 1_700_000_000_000;
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(fixedNow);
    try {
      const { storage, bucketMock, getFileMock } = createMockStorage();
      const provider = new GcsStorageProvider(bucketName, storage);
      const key = 'folders/folder-1/file-1-evil.html';
      getFileMock(key).getSignedUrl.mockResolvedValue([
        'https://storage.googleapis.com/sharemai-files-test/signed-url',
      ]);

      const url = await provider.getDownloadUrl(
        key,
        '../../"evil";\n.html',
        60,
      );

      expect(url).toBe(
        'https://storage.googleapis.com/sharemai-files-test/signed-url',
      );
      expect(bucketMock.file).toHaveBeenCalledWith(key);
      expect(getFileMock(key).getSignedUrl).toHaveBeenCalledWith({
        version: 'v4',
        action: 'read',
        expires: fixedNow + 60_000,
        responseDisposition:
          "attachment; filename=\"evil.html\"; filename*=UTF-8''evil.html",
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('encodes non-ASCII Thai filenames using RFC 5987 in responseDisposition', async () => {
    const fixedNow = 1_700_000_000_000;
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(fixedNow);
    try {
      const { storage, getFileMock } = createMockStorage();
      const provider = new GcsStorageProvider(bucketName, storage);
      const key = 'folders/folder-1/file-2-report.pdf';
      const thaiName = 'รายงาน.pdf';

      await provider.getDownloadUrl(key, thaiName, 60);

      expect(getFileMock(key).getSignedUrl).toHaveBeenCalledWith({
        version: 'v4',
        action: 'read',
        expires: fixedNow + 60_000,
        responseDisposition: `attachment; filename="______.pdf"; filename*=UTF-8''${encodeURIComponent(thaiName)}`,
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('deletes all provided keys with ignoreNotFound and ignores thrown 404 errors', async () => {
    const { storage, bucketMock, getFileMock } = createMockStorage();
    const provider = new GcsStorageProvider(bucketName, storage);
    const keyOk = 'folders/f1/ok.txt';
    const key404Num = 'folders/f1/missing-num.txt';
    const key404Str = 'folders/f1/missing-str.txt';

    getFileMock(key404Num).delete.mockRejectedValueOnce(
      Object.assign(new Error('No such object'), { code: 404 }),
    );
    getFileMock(key404Str).delete.mockRejectedValueOnce(
      Object.assign(new Error('Not found'), { code: '404' }),
    );

    await expect(
      provider.deleteObjects([keyOk, key404Num, key404Str]),
    ).resolves.toBeUndefined();

    expect(bucketMock.file).toHaveBeenCalledTimes(3);
    expect(getFileMock(keyOk).delete).toHaveBeenCalledWith({
      ignoreNotFound: true,
    });
    expect(getFileMock(key404Num).delete).toHaveBeenCalledWith({
      ignoreNotFound: true,
    });
    expect(getFileMock(key404Str).delete).toHaveBeenCalledWith({
      ignoreNotFound: true,
    });
  });

  it('does nothing when deleteObjects receives an empty array', async () => {
    const { storage, bucketMock } = createMockStorage();
    const provider = new GcsStorageProvider(bucketName, storage);

    await provider.deleteObjects([]);

    expect(bucketMock.file).not.toHaveBeenCalled();
  });

  it('rethrows non-404 errors from deleteObjects so DB rows are not removed', async () => {
    const { storage, getFileMock } = createMockStorage();
    const provider = new GcsStorageProvider(bucketName, storage);
    const key = 'folders/f1/forbidden.txt';

    getFileMock(key).delete.mockRejectedValueOnce(
      Object.assign(new Error('Permission denied'), { code: 403 }),
    );

    await expect(provider.deleteObjects([key])).rejects.toThrow(
      'Permission denied',
    );
  });

  it('downloads object bytes via readObject', async () => {
    const { storage, getFileMock } = createMockStorage();
    const provider = new GcsStorageProvider(bucketName, storage);
    const key = 'folders/f1/sample.txt';

    const buf = await provider.readObject(key);
    expect(buf.toString('utf8')).toBe('downloaded-bytes');
    expect(getFileMock(key).download).toHaveBeenCalledTimes(1);
  });

  it('generates an inline signed preview URL for whitelisted MIME types and rejects HTML/SVG', async () => {
    const fixedNow = 1_700_000_000_000;
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(fixedNow);
    try {
      const { storage, getFileMock } = createMockStorage();
      const provider = new GcsStorageProvider(bucketName, storage);
      const key = 'previews/folder-1/file-1.webp';

      const url = await provider.getPreviewUrl(key, 'image/webp', 120);
      expect(url).toBe('https://storage.googleapis.com/signed');
      expect(getFileMock(key).getSignedUrl).toHaveBeenCalledWith({
        version: 'v4',
        action: 'read',
        expires: fixedNow + 120_000,
        responseDisposition: 'inline',
        responseType: 'image/webp',
      });

      await expect(
        provider.getPreviewUrl('folders/f1/evil.html', 'text/html', 120),
      ).rejects.toThrow(/Unsafe inline preview MIME type/i);
      await expect(
        provider.getPreviewUrl('folders/f1/evil.svg', 'image/svg+xml', 120),
      ).rejects.toThrow(/Unsafe inline preview MIME type/i);
    } finally {
      nowSpy.mockRestore();
    }
  });
});

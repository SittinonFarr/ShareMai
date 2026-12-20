import { JwtService } from '@nestjs/jwt';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { LocalStorageProvider } from './local-storage.provider';

const JWT_SECRET = 'test_jwt_secret_for_local_storage_123456';
const PUBLIC_API_URL = 'http://localhost:3000';

describe('LocalStorageProvider', () => {
  let tempDir: string;
  let jwtService: JwtService;
  let provider: LocalStorageProvider;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tempdrive-storage-'));
    jwtService = new JwtService({ secret: JWT_SECRET });
    provider = new LocalStorageProvider(tempDir, PUBLIC_API_URL, jwtService);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('uploads bytes to nested directories under LOCAL_STORAGE_DIR', async () => {
    const key = 'folders/folder-1/file-1-hello.txt';
    const content = Buffer.from('hello tempdrive');

    await provider.upload(key, content, 'text/plain');

    const stored = await fs.readFile(path.join(tempDir, key));
    expect(stored.equals(content)).toBe(true);
  });

  it('rejects path traversal keys on upload and deleteObjects', async () => {
    await expect(
      provider.upload('../outside.txt', Buffer.from('bad'), 'text/plain'),
    ).rejects.toThrow(/Invalid storage key/i);

    await expect(provider.deleteObjects(['../../outside.txt'])).rejects.toThrow(
      /Invalid storage key/i,
    );
  });

  it('signs a 60s local-download JWT URL containing storageKey and originalName', async () => {
    const urlStr = await provider.getDownloadUrl(
      'folders/f1/file1-doc.pdf',
      'doc.pdf',
      60,
    );
    const parsed = new URL(urlStr);

    expect(`${parsed.origin}${parsed.pathname}`).toBe(
      `${PUBLIC_API_URL}/api/files/local-download`,
    );
    const token = parsed.searchParams.get('token');
    expect(token).toBeTruthy();

    const payload = jwtService.verify<{
      storageKey: string;
      originalName: string;
      purpose: string;
      iat: number;
      exp: number;
    }>(token!);
    expect(payload.storageKey).toBe('folders/f1/file1-doc.pdf');
    expect(payload.originalName).toBe('doc.pdf');
    expect(payload.purpose).toBe('local-download');
    expect(payload.exp - payload.iat).toBe(60);
  });

  it('deletes existing objects and ignores missing objects idempotently', async () => {
    const key = 'folders/f1/a.txt';
    await provider.upload(key, Buffer.from('abc'), 'text/plain');

    await provider.deleteObjects([key, 'folders/f1/does-not-exist.txt']);

    await expect(fs.access(path.join(tempDir, key))).rejects.toThrow();
  });
});

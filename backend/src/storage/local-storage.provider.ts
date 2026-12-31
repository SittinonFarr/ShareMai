import { JwtService } from '@nestjs/jwt';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import {
  LOCAL_DOWNLOAD_TOKEN_PURPOSE,
  LOCAL_PREVIEW_TOKEN_PURPOSE,
} from '../common/constants';
import { sanitizeOriginalName } from '../common/filename.sanitizer';
import { resolveSafeLocalPath } from './local-path.util';
import { normalizeSafePreviewMimeType } from './preview-mime.util';
import { StorageProvider } from './storage.interface';

export class LocalStorageProvider implements StorageProvider {
  private readonly rootDir: string;
  private readonly publicApiUrl: string;

  constructor(
    storageDir: string,
    publicApiUrl: string,
    private readonly jwtService: JwtService,
  ) {
    this.rootDir = path.resolve(storageDir);
    this.publicApiUrl = publicApiUrl.replace(/\/+$/, '');
  }

  public resolveSafePath(key: string): string {
    return resolveSafeLocalPath(this.rootDir, key);
  }

  async upload(key: string, buffer: Buffer, _mimeType: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, buffer);
  }

  async readObject(key: string): Promise<Buffer> {
    const targetPath = this.resolveSafePath(key);
    return fs.readFile(targetPath);
  }

  async getDownloadUrl(
    key: string,
    originalName: string,
    expiresInSeconds: number,
  ): Promise<string> {
    this.resolveSafePath(key);
    const token = this.jwtService.sign(
      {
        storageKey: key,
        originalName: sanitizeOriginalName(originalName),
        purpose: LOCAL_DOWNLOAD_TOKEN_PURPOSE,
      },
      { expiresIn: expiresInSeconds },
    );
    return `${this.publicApiUrl}/api/files/local-download?token=${encodeURIComponent(token)}`;
  }

  async getPreviewUrl(
    key: string,
    contentType: string,
    expiresInSeconds: number,
  ): Promise<string> {
    const normalizedType = normalizeSafePreviewMimeType(contentType);
    this.resolveSafePath(key);
    const token = this.jwtService.sign(
      {
        storageKey: key,
        contentType: normalizedType,
        purpose: LOCAL_PREVIEW_TOKEN_PURPOSE,
      },
      { expiresIn: expiresInSeconds },
    );
    return `${this.publicApiUrl}/api/files/local-preview?token=${encodeURIComponent(token)}`;
  }

  async deleteObjects(keys: string[]): Promise<void> {
    for (const key of keys) {
      const targetPath = this.resolveSafePath(key);
      try {
        await fs.unlink(targetPath);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'ENOENT') {
          throw err;
        }
      }
    }
  }
}

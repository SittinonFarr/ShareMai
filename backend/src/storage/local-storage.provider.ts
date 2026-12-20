import { JwtService } from '@nestjs/jwt';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { sanitizeOriginalName } from '../common/filename.sanitizer';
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
    if (!key || path.isAbsolute(key)) {
      throw new Error(`Invalid storage key: "${key}"`);
    }
    const resolved = path.resolve(this.rootDir, key);
    if (!resolved.startsWith(`${this.rootDir}${path.sep}`)) {
      throw new Error(`Invalid storage key: "${key}"`);
    }
    return resolved;
  }

  async upload(key: string, buffer: Buffer, _mimeType: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, buffer);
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
        purpose: 'local-download',
      },
      { expiresIn: expiresInSeconds },
    );
    return `${this.publicApiUrl}/api/files/local-download?token=${encodeURIComponent(token)}`;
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

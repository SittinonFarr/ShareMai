import { Bucket, Storage } from '@google-cloud/storage';
import { SAFE_INLINE_PREVIEW_MIME_TYPES } from '../common/constants';
import { buildAttachmentContentDisposition } from '../common/filename.sanitizer';
import { StorageProvider } from './storage.interface';

const SAFE_PREVIEW_SET = new Set<string>(SAFE_INLINE_PREVIEW_MIME_TYPES);

export class GcsStorageProvider implements StorageProvider {
  private readonly bucket: Bucket;

  constructor(bucketName: string, storage: Storage = new Storage()) {
    this.bucket = storage.bucket(bucketName);
  }

  async upload(key: string, buffer: Buffer, mimeType: string): Promise<void> {
    await this.bucket.file(key).save(buffer, {
      contentType: mimeType,
      resumable: false,
    });
  }

  async readObject(key: string): Promise<Buffer> {
    const [contents] = await this.bucket.file(key).download();
    return contents;
  }

  async getDownloadUrl(
    key: string,
    originalName: string,
    expiresInSeconds: number,
  ): Promise<string> {
    const [url] = await this.bucket.file(key).getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + expiresInSeconds * 1000,
      responseDisposition: buildAttachmentContentDisposition(originalName),
    });
    return url;
  }

  async getPreviewUrl(
    key: string,
    contentType: string,
    expiresInSeconds: number,
  ): Promise<string> {
    const normalizedType = contentType.split(';')[0]?.trim().toLowerCase() || '';
    if (!SAFE_PREVIEW_SET.has(normalizedType)) {
      throw new Error(`Unsafe inline preview MIME type: ${contentType}`);
    }
    const [url] = await this.bucket.file(key).getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + expiresInSeconds * 1000,
      responseDisposition: 'inline',
      responseType: normalizedType,
    });
    return url;
  }

  async deleteObjects(keys: string[]): Promise<void> {
    if (keys.length === 0) {
      return;
    }

    await Promise.all(
      keys.map(async (key) => {
        try {
          await this.bucket.file(key).delete({ ignoreNotFound: true });
        } catch (err) {
          const code = (err as { code?: unknown })?.code;
          if (code !== 404 && code !== '404') {
            throw err;
          }
        }
      }),
    );
  }
}

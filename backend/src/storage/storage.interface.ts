export const STORAGE_PROVIDER = 'STORAGE_PROVIDER';

export interface StorageProvider {
  upload(key: string, buffer: Buffer, mimeType: string): Promise<void>;
  getDownloadUrl(
    key: string,
    originalName: string,
    expiresInSeconds: number,
  ): Promise<string>;
  deleteObjects(keys: string[]): Promise<void>;
}

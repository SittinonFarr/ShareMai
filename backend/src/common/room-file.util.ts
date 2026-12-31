import { createHash, randomUUID } from 'node:crypto';
import { FileEntity } from '../database/entities/file.entity';
import { StorageProvider } from '../storage/storage.interface';
import { UserProfile, toUserProfile } from '../users/users.service';
import { FileScanStatus } from './constants';
import { sanitizeOriginalName, toSafeStorageSlug } from './filename.sanitizer';

export interface RoomFileItem {
  id: string;
  originalName: string;
  description: string;
  mimeType: string;
  sizeBytes: number;
  scanStatus: FileScanStatus;
  scanReason: string | null;
  sha256: string | null;
  previewSnippet: string | null;
  hasPreviewImage: boolean;
  thumbnailUrl: string | null;
  scannedAt: string | null;
  uploadedBy: UserProfile;
  createdAt: string;
  updatedAt: string;
}

export interface PreparedUploadedFile {
  id: string;
  originalName: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * Derives a short non-sensitive fingerprint of a bcrypt password hash so
 * rotating a room's Guest Password immediately invalidates prior guest tokens.
 */
export function computePasswordVersion(passwordHash: string): string {
  return createHash('sha256').update(passwordHash).digest('hex').slice(0, 16);
}

export function toRoomFileItem(
  file: FileEntity,
  fallbackUser?: UserProfile,
  thumbnailUrl: string | null = null,
): RoomFileItem {
  const uploadedBy: UserProfile = file.uploadedByUser
    ? toUserProfile(file.uploadedByUser)
    : fallbackUser ?? {
        id: file.uploadedByUserId,
        email: '',
        displayName: 'Unknown',
        avatarUrl: null,
      };

  return {
    id: file.id,
    originalName: file.originalName,
    description: file.description ?? '',
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    scanStatus: file.scanStatus ?? 'SCANNING',
    scanReason: file.scanReason ?? null,
    sha256: file.sha256 ?? null,
    previewSnippet: file.previewSnippet ?? null,
    hasPreviewImage: Boolean(file.previewKey),
    thumbnailUrl,
    scannedAt: file.scannedAt ? new Date(file.scannedAt).toISOString() : null,
    uploadedBy,
    createdAt: new Date(file.createdAt ?? new Date()).toISOString(),
    updatedAt: new Date(
      file.updatedAt ?? file.createdAt ?? new Date(),
    ).toISOString(),
  };
}

export async function uploadRoomFileBatch(
  storageProvider: StorageProvider,
  folderId: string,
  files: ReadonlyArray<Express.Multer.File>,
  uploadedKeys: string[],
): Promise<PreparedUploadedFile[]> {
  const prepared: PreparedUploadedFile[] = [];

  for (const file of files) {
    const fileId = randomUUID();
    const originalName = sanitizeOriginalName(file.originalname);
    const safeSlug = toSafeStorageSlug(originalName);
    const storageKey = `rooms/${folderId}/${fileId}-${safeSlug}`;
    const mimeType = (file.mimetype || 'application/octet-stream').slice(0, 120);

    await storageProvider.upload(storageKey, file.buffer, mimeType);
    uploadedKeys.push(storageKey);

    prepared.push({
      id: fileId,
      originalName,
      storageKey,
      mimeType,
      sizeBytes: file.size,
    });
  }

  return prepared;
}

export async function rollbackUploadedKeys(
  storageProvider: StorageProvider,
  uploadedKeys: ReadonlyArray<string>,
): Promise<void> {
  if (uploadedKeys.length === 0) {
    return;
  }
  try {
    await storageProvider.deleteObjects([...uploadedKeys]);
  } catch {
    // Preserve original failure after best-effort rollback
  }
}

export function collectFileStorageKeys(
  files: ReadonlyArray<{
    storageKey?: string | null;
    previewKey?: string | null;
  }>,
): string[] {
  const keys = new Set<string>();
  for (const file of files) {
    const storageKey = file.storageKey?.trim();
    if (storageKey) {
      keys.add(storageKey);
    }
    const previewKey = file.previewKey?.trim();
    if (previewKey) {
      keys.add(previewKey);
    }
  }
  return Array.from(keys);
}

export function computePurgeAfter(now: Date, retentionMinutes: number): Date {
  return new Date(now.getTime() + retentionMinutes * 60_000);
}

export function isPermanentDeleteFlag(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}

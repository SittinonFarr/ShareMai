export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_FILES_PER_UPLOAD = 5;
export const MAX_ACTIVE_FILES_PER_ROOM = 50;
export const MAX_ROOM_STORAGE_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_MULTIPART_PAYLOAD_BYTES = 30 * 1024 * 1024; // 30 MB

export type StorageBarState = 'normal' | 'warn' | 'danger';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getStorageUsagePercent(
  usedBytes: number,
  maxBytes: number = MAX_ROOM_STORAGE_BYTES,
): number {
  if (!Number.isFinite(usedBytes) || !Number.isFinite(maxBytes) || maxBytes <= 0) {
    return 0;
  }
  const raw = (usedBytes / maxBytes) * 100;
  return Math.max(0, Math.min(100, Math.round(raw * 10) / 10));
}

export function getStorageBarState(
  usedBytes: number,
  maxBytes: number = MAX_ROOM_STORAGE_BYTES,
): StorageBarState {
  const percent = getStorageUsagePercent(usedBytes, maxBytes);
  if (percent >= 95) {
    return 'danger';
  }
  if (percent >= 80) {
    return 'warn';
  }
  return 'normal';
}

export interface ClientUploadValidationOptions {
  minFiles: number;
  currentFileCount?: number;
  maxFileCount?: number;
  currentUsedBytes?: number;
  maxStorageBytes?: number;
}

export function validateClientUploadFiles(
  files: ReadonlyArray<{ name: string; size: number }>,
  options: ClientUploadValidationOptions,
): string | null {
  if (files.length < options.minFiles || files.length > MAX_FILES_PER_UPLOAD) {
    return options.minFiles === 0
      ? `You can attach at most ${MAX_FILES_PER_UPLOAD} files per upload.`
      : `Select between ${options.minFiles} and ${MAX_FILES_PER_UPLOAD} files.`;
  }

  const emptyFile = files.find((file) => file.size === 0);
  if (emptyFile) {
    return `File "${emptyFile.name}" is empty (0 bytes).`;
  }

  const oversizeFile = files.find((file) => file.size > MAX_FILE_SIZE_BYTES);
  if (oversizeFile) {
    return `File "${oversizeFile.name}" exceeds the 10 MB per-file limit.`;
  }

  const incomingBytes = files.reduce((sum, file) => sum + file.size, 0);
  if (incomingBytes > MAX_MULTIPART_PAYLOAD_BYTES) {
    return `Selected files total ${formatBytes(incomingBytes)}, exceeding the 30 MB per-request upload ceiling.`;
  }

  const maxFileCount = options.maxFileCount ?? MAX_ACTIVE_FILES_PER_ROOM;
  const currentFileCount = options.currentFileCount ?? 0;
  const remainingSlots = Math.max(0, maxFileCount - currentFileCount);
  if (files.length > remainingSlots) {
    return `Room file limit exceeded: ${remainingSlots} file slot(s) remaining out of ${maxFileCount}.`;
  }

  const maxStorageBytes = options.maxStorageBytes ?? MAX_ROOM_STORAGE_BYTES;
  const currentUsedBytes = options.currentUsedBytes ?? 0;
  const remainingBytes = Math.max(0, maxStorageBytes - currentUsedBytes);
  if (incomingBytes > remainingBytes) {
    return `Upload (${formatBytes(incomingBytes)}) exceeds remaining room storage quota (${formatBytes(remainingBytes)} free of ${formatBytes(maxStorageBytes)}).`;
  }

  return null;
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

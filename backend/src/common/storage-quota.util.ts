import {
  BadRequestException,
  PayloadTooLargeException,
} from '@nestjs/common';
import {
  MAX_ACTIVE_FILES_PER_ROOM,
  MAX_FILES_PER_UPLOAD,
  MAX_FILE_SIZE_BYTES,
  MAX_MULTIPART_PAYLOAD_BYTES,
  MAX_ROOM_STORAGE_BYTES,
} from './constants';

export interface RoomQuotaCheckInput {
  currentFileCount: number;
  currentUsedBytes: number;
  incomingFiles: ReadonlyArray<{ size: number; originalname?: string }>;
}

export function validateUploadFiles(
  files: ReadonlyArray<Express.Multer.File> | undefined,
  options: { minFiles: number; maxFiles?: number },
): Express.Multer.File[] {
  const list = files ?? [];
  const maxFiles = options.maxFiles ?? MAX_FILES_PER_UPLOAD;

  if (list.length < options.minFiles || list.length > maxFiles) {
    throw new BadRequestException(
      options.minFiles === 0
        ? `You can upload at most ${maxFiles} files per request`
        : `Must upload between ${options.minFiles} and ${maxFiles} files per request`,
    );
  }

  let totalBytes = 0;
  for (const file of list) {
    if (!file.size || file.size <= 0) {
      throw new BadRequestException(
        `File "${file.originalname || 'unnamed'}" is empty (0 bytes)`,
      );
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      throw new PayloadTooLargeException({
        statusCode: 413,
        error: 'Payload Too Large',
        message: `File "${file.originalname || 'unnamed'}" exceeds the 10 MB per-file limit`,
        maxFileSizeBytes: MAX_FILE_SIZE_BYTES,
        fileSizeBytes: file.size,
      });
    }
    totalBytes += file.size;
  }

  if (totalBytes > MAX_MULTIPART_PAYLOAD_BYTES) {
    throw new PayloadTooLargeException({
      statusCode: 413,
      error: 'Payload Too Large',
      message: 'Total upload request size exceeds the 30 MB per-request limit',
      maxRequestBytes: MAX_MULTIPART_PAYLOAD_BYTES,
      requestedBytes: totalBytes,
    });
  }

  return [...list];
}

export function assertRoomQuota(input: RoomQuotaCheckInput): void {
  const incomingCount = input.incomingFiles.length;
  const requestedBytes = input.incomingFiles.reduce(
    (sum, file) => sum + file.size,
    0,
  );
  const remainingFileSlots = Math.max(
    0,
    MAX_ACTIVE_FILES_PER_ROOM - input.currentFileCount,
  );
  const remainingStorageBytes = Math.max(
    0,
    MAX_ROOM_STORAGE_BYTES - input.currentUsedBytes,
  );

  if (input.currentFileCount + incomingCount > MAX_ACTIVE_FILES_PER_ROOM) {
    throw new PayloadTooLargeException({
      statusCode: 413,
      error: 'Payload Too Large',
      message: `Room file limit exceeded: ${remainingFileSlots} file slot(s) remaining out of ${MAX_ACTIVE_FILES_PER_ROOM}`,
      fileCount: input.currentFileCount,
      maxFileCount: MAX_ACTIVE_FILES_PER_ROOM,
      remainingFileSlots,
      requestedFiles: incomingCount,
    });
  }

  if (input.currentUsedBytes + requestedBytes > MAX_ROOM_STORAGE_BYTES) {
    throw new PayloadTooLargeException({
      statusCode: 413,
      error: 'Payload Too Large',
      message: `Room storage cap (100 MB) exceeded: ${remainingStorageBytes} bytes remaining`,
      usedStorageBytes: input.currentUsedBytes,
      maxStorageBytes: MAX_ROOM_STORAGE_BYTES,
      remainingStorageBytes,
      requestedBytes,
    });
  }
}

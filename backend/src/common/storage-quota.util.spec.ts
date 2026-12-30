import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import {
  MAX_ACTIVE_FILES_PER_ROOM,
  MAX_FILES_PER_UPLOAD,
  MAX_FILE_SIZE_BYTES,
  MAX_ROOM_STORAGE_BYTES,
} from './constants';
import { assertRoomQuota, validateUploadFiles } from './storage-quota.util';

function makeMulterFile(name: string, size: number): Express.Multer.File {
  return {
    fieldname: 'files',
    originalname: name,
    encoding: '7bit',
    mimetype: 'application/octet-stream',
    size,
    buffer: Buffer.alloc(0),
    stream: undefined as never,
    destination: '',
    filename: '',
    path: '',
  };
}

describe('storage-quota.util', () => {
  describe('validateUploadFiles', () => {
    it('allows 0 files when minFiles is 0 and rejects 0 files when minFiles is 1', () => {
      expect(validateUploadFiles([], { minFiles: 0 })).toEqual([]);
      expect(validateUploadFiles(undefined, { minFiles: 0 })).toEqual([]);
      expect(() => validateUploadFiles([], { minFiles: 1 })).toThrow(
        BadRequestException,
      );
    });

    it('rejects more than 5 files in a single upload with 400', () => {
      const sixFiles = Array.from({ length: MAX_FILES_PER_UPLOAD + 1 }, (_, i) =>
        makeMulterFile(`f${i}.txt`, 10),
      );
      expect(() => validateUploadFiles(sixFiles, { minFiles: 0 })).toThrow(
        BadRequestException,
      );
    });

    it('rejects 0-byte files with 400', () => {
      expect(() =>
        validateUploadFiles([makeMulterFile('empty.txt', 0)], { minFiles: 0 }),
      ).toThrow(BadRequestException);
    });

    it('allows exact 10 MB file and rejects files larger than 10 MB with 413', () => {
      expect(
        validateUploadFiles([makeMulterFile('exact.bin', MAX_FILE_SIZE_BYTES)], {
          minFiles: 1,
        }),
      ).toHaveLength(1);

      expect(() =>
        validateUploadFiles(
          [makeMulterFile('too-big.bin', MAX_FILE_SIZE_BYTES + 1)],
          { minFiles: 1 },
        ),
      ).toThrow(PayloadTooLargeException);
    });

    it('rejects a batch exceeding the 30 MB per-request payload ceiling with 413', () => {
      const fourTenMbFiles = [1, 2, 3, 4].map((i) =>
        makeMulterFile(`chunk-${i}.bin`, MAX_FILE_SIZE_BYTES),
      );
      expect(() =>
        validateUploadFiles(fourTenMbFiles, { minFiles: 1 }),
      ).toThrow(PayloadTooLargeException);
    });
  });

  describe('assertRoomQuota', () => {
    it('allows uploads up to exact 50 files and exact 100 MB room storage', () => {
      expect(() =>
        assertRoomQuota({
          currentFileCount: MAX_ACTIVE_FILES_PER_ROOM - 1,
          currentUsedBytes: MAX_ROOM_STORAGE_BYTES - 1024,
          incomingFiles: [{ size: 1024 }],
        }),
      ).not.toThrow();
    });

    it('rejects uploads exceeding 50 active files with 413 and remaining slot details', () => {
      let caught: unknown;
      try {
        assertRoomQuota({
          currentFileCount: 49,
          currentUsedBytes: 1024,
          incomingFiles: [{ size: 100 }, { size: 100 }],
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(PayloadTooLargeException);
      const response = (caught as PayloadTooLargeException).getResponse() as Record<
        string,
        unknown
      >;
      expect(response.remainingFileSlots).toBe(1);
      expect(response.maxFileCount).toBe(MAX_ACTIVE_FILES_PER_ROOM);
    });

    it('rejects uploads exceeding 100 MB room storage cap with 413 and remaining quota details', () => {
      const currentUsed = MAX_ROOM_STORAGE_BYTES - 500;
      let caught: unknown;
      try {
        assertRoomQuota({
          currentFileCount: 10,
          currentUsedBytes: currentUsed,
          incomingFiles: [{ size: 501 }],
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(PayloadTooLargeException);
      const response = (caught as PayloadTooLargeException).getResponse() as Record<
        string,
        unknown
      >;
      expect(response.usedStorageBytes).toBe(currentUsed);
      expect(response.maxStorageBytes).toBe(MAX_ROOM_STORAGE_BYTES);
      expect(response.remainingStorageBytes).toBe(500);
      expect(response.requestedBytes).toBe(501);
    });
  });
});

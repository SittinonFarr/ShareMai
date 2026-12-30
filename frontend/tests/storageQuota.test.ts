import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_FILE_SIZE_BYTES,
  MAX_ROOM_STORAGE_BYTES,
  formatBytes,
  getStorageBarState,
  getStorageUsagePercent,
  validateClientUploadFiles,
} from '../src/utils/storageQuota.ts';

describe('storageQuota helpers', () => {
  it('formats bytes cleanly across B, KB, and MB ranges', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(2048), '2.0 KB');
    assert.equal(formatBytes(10 * 1024 * 1024), '10.00 MB');
    assert.equal(formatBytes(MAX_ROOM_STORAGE_BYTES), '100.00 MB');
  });

  it('computes clamped storage percentage and warning thresholds', () => {
    assert.equal(getStorageUsagePercent(0), 0);
    assert.equal(getStorageUsagePercent(50 * 1024 * 1024), 50);
    assert.equal(getStorageUsagePercent(150 * 1024 * 1024), 100);

    assert.equal(getStorageBarState(50 * 1024 * 1024), 'normal');
    assert.equal(getStorageBarState(80 * 1024 * 1024), 'warn');
    assert.equal(getStorageBarState(95 * 1024 * 1024), 'danger');
  });

  it('validates client file uploads against per-file, batch, file-count, and 100 MB caps', () => {
    assert.equal(validateClientUploadFiles([], { minFiles: 0 }), null);
    assert.match(validateClientUploadFiles([], { minFiles: 1 }) ?? '', /Select between 1 and 5/);
    assert.match(
      validateClientUploadFiles([{ name: 'a.txt', size: 0 }], { minFiles: 0 }) ?? '',
      /empty/,
    );
    assert.match(
      validateClientUploadFiles(
        [{ name: 'big.bin', size: MAX_FILE_SIZE_BYTES + 1 }],
        { minFiles: 1 },
      ) ?? '',
      /10 MB/,
    );
    assert.match(
      validateClientUploadFiles([{ name: 'extra.txt', size: 100 }], {
        minFiles: 1,
        currentFileCount: 50,
      }) ?? '',
      /file limit exceeded/,
    );
    assert.match(
      validateClientUploadFiles([{ name: 'over.bin', size: 1024 }], {
        minFiles: 1,
        currentUsedBytes: MAX_ROOM_STORAGE_BYTES - 512,
      }) ?? '',
      /remaining room storage quota/,
    );
  });
});

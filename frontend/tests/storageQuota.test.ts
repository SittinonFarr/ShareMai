import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_ROOM_STORAGE_BYTES,
  formatBytes,
  getStorageBarState,
  getStorageUsagePercent,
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
});

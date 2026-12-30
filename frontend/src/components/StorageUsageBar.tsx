import {
  MAX_ACTIVE_FILES_PER_ROOM,
  MAX_ROOM_STORAGE_BYTES,
  formatBytes,
  getStorageBarState,
  getStorageUsagePercent,
} from '../utils/storageQuota';

interface StorageUsageBarProps {
  usedStorageBytes: number;
  maxStorageBytes?: number;
  fileCount: number;
  maxFileCount?: number;
  compact?: boolean;
}

export function StorageUsageBar({
  usedStorageBytes,
  maxStorageBytes = MAX_ROOM_STORAGE_BYTES,
  fileCount,
  maxFileCount = MAX_ACTIVE_FILES_PER_ROOM,
  compact = false,
}: StorageUsageBarProps) {
  const percent = getStorageUsagePercent(usedStorageBytes, maxStorageBytes);
  const state = getStorageBarState(usedStorageBytes, maxStorageBytes);
  const remainingBytes = Math.max(0, maxStorageBytes - usedStorageBytes);

  return (
    <div className={`storage-bar-wrap${compact ? ' compact' : ''}`}>
      <div className="storage-bar-meta">
        <span className="storage-bar-text">
          <strong>{formatBytes(usedStorageBytes)}</strong> /{' '}
          {formatBytes(maxStorageBytes)} ({percent}%)
        </span>
        <span className="storage-bar-files">
          {fileCount} / {maxFileCount} files
          {!compact && ` · ${formatBytes(remainingBytes)} free`}
        </span>
      </div>
      <div
        className="storage-bar-track"
        role="progressbar"
        aria-label="Room storage usage"
        aria-valuenow={Math.round(percent)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`storage-bar-fill state-${state}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

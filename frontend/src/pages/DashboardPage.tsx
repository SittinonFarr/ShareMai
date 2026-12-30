import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { formatBytes } from '../components/FileDropzone';
import { StorageUsageBar } from '../components/StorageUsageBar';
import {
  deleteRoom,
  deleteRoomFile,
  listDashboardRooms,
  restoreRoom,
  restoreRoomFile,
  type DashboardRoomSummary,
  type DashboardRoomsResponse,
  type TrashedFileSummary,
  type TrashedRoomSummary,
} from '../services/api';
import { formatTimestamp } from '../utils/storageQuota';
import {
  formatTrashTimeRemaining,
  getTotalTrashCount,
} from '../utils/trashRetention';

type DashboardTab = 'active' | 'trash';

function RoomCard({ room }: { room: DashboardRoomSummary }) {
  return (
    <Link
      to={`/folder/${encodeURIComponent(room.name)}`}
      className="room-card"
    >
      <div className="room-card-top">
        <div className="room-card-title-group">
          <h3 className="room-card-name">{room.name}</h3>
          <div className="badge-row">
            <span className={`role-badge role-${room.role.toLowerCase()}`}>
              {room.role}
            </span>
            <span
              className={`visibility-badge ${room.isSearchable ? 'searchable' : 'private'}`}
            >
              {room.isSearchable ? 'Searchable' : 'Private'}
            </span>
            {room.trackActivity && (
              <span className="tracking-badge">Tracked</span>
            )}
          </div>
        </div>
      </div>

      {room.description && (
        <p className="room-card-desc">{room.description}</p>
      )}

      <div className="room-card-meta">
        <span>
          Owner: <strong>{room.owner.displayName}</strong> ({room.owner.email})
        </span>
        <span>Created {formatTimestamp(room.createdAt)}</span>
      </div>

      <StorageUsageBar
        usedStorageBytes={room.usedStorageBytes}
        maxStorageBytes={room.maxStorageBytes}
        fileCount={room.fileCount}
        maxFileCount={room.maxFileCount}
        compact
      />
    </Link>
  );
}

interface TrashItemRowProps {
  name: string;
  description?: string;
  submeta: ReactNode;
  purgeAfter: string;
  nowMs: number;
  busyKey: string | null;
  restoreKey: string;
  purgeKey: string;
  onRestore: () => void;
  onPurge: () => void;
}

function TrashItemRow({
  name,
  description,
  submeta,
  purgeAfter,
  nowMs,
  busyKey,
  restoreKey,
  purgeKey,
  onRestore,
  onPurge,
}: TrashItemRowProps) {
  const remaining = formatTrashTimeRemaining(purgeAfter, nowMs);
  const isRestoring = busyKey === restoreKey;
  const isPurging = busyKey === purgeKey;

  return (
    <li className="trash-item">
      <div className="trash-item-info">
        <div className="trash-item-title-row">
          <strong className="trash-item-name">{name}</strong>
          <span
            className={`trash-countdown${remaining.expired ? ' is-expired' : ''}`}
          >
            {remaining.label}
          </span>
        </div>
        {description && <span className="file-description">{description}</span>}
        <span className="file-submeta">{submeta}</span>
      </div>
      <div className="trash-item-actions">
        <button
          type="button"
          className="btn-secondary btn-compact"
          disabled={busyKey !== null || remaining.expired}
          onClick={onRestore}
        >
          {isRestoring ? 'Restoring...' : 'Restore'}
        </button>
        <button
          type="button"
          className="btn-secondary btn-compact danger-outline"
          disabled={busyKey !== null}
          onClick={onPurge}
        >
          {isPurging ? 'Purging...' : 'Delete Permanently Now'}
        </button>
      </div>
    </li>
  );
}

export function DashboardPage() {
  const [data, setData] = useState<DashboardRoomsResponse | null>(null);
  const [activeTab, setActiveTab] = useState<DashboardTab>('active');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadRooms = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await listDashboardRooms();
      setData(response);
      setNowMs(Date.now());
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load workspaces.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRooms();
  }, [loadRooms]);

  const trashCount = getTotalTrashCount(data?.trashed);

  useEffect(() => {
    if (activeTab !== 'trash' || trashCount === 0) {
      return;
    }
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeTab, trashCount]);

  const runTrashAction = async (
    key: string,
    action: () => Promise<unknown>,
    successMessage: string,
    fallbackError: string,
    confirmMessage?: string,
  ) => {
    if (confirmMessage && !window.confirm(confirmMessage)) {
      return;
    }
    setBusyKey(key);
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(successMessage);
      await loadRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : fallbackError);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRestoreRoom = (room: TrashedRoomSummary) =>
    runTrashAction(
      `restore-room:${room.id}`,
      () => restoreRoom(room.name),
      `Restored room "${room.name}" to My Rooms.`,
      'Failed to restore room.',
    );

  const handlePurgeRoom = (room: TrashedRoomSummary) =>
    runTrashAction(
      `purge-room:${room.id}`,
      () => deleteRoom(room.name, { permanent: true }),
      `Permanently purged room "${room.name}".`,
      'Failed to permanently delete room.',
      `Permanently delete room "${room.name}" and all ${room.fileCount} file(s)? This cannot be undone.`,
    );

  const handleRestoreFile = (file: TrashedFileSummary) =>
    runTrashAction(
      `restore-file:${file.id}`,
      () => restoreRoomFile(file.folderName, file.id),
      `Restored "${file.originalName}" back to room "${file.folderName}".`,
      'Failed to restore file.',
    );

  const handlePurgeFile = (file: TrashedFileSummary) =>
    runTrashAction(
      `purge-file:${file.id}`,
      () => deleteRoomFile(file.folderName, file.id, { permanent: true }),
      `Permanently purged "${file.originalName}" and reclaimed ${formatBytes(file.sizeBytes)}.`,
      'Failed to permanently delete file.',
      `Permanently delete "${file.originalName}" from "${file.folderName}"? Storage will be reclaimed immediately and this cannot be undone.`,
    );

  const trashedRooms = data?.trashed?.rooms ?? [];
  const trashedFiles = data?.trashed?.files ?? [];

  return (
    <section className="card card-wide">
      <div className="dashboard-header">
        <div>
          <h1>Workspaces</h1>
          <p className="muted" style={{ margin: 0 }}>
            Permanent collaborative rooms you own or were invited to.
          </p>
        </div>
        <div className="dashboard-header-actions">
          <button
            type="button"
            className="btn-secondary btn-compact"
            onClick={() => void loadRooms()}
            disabled={loading}
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
          <Link to="/create" className="btn-primary btn-compact">
            + New Room
          </Link>
        </div>
      </div>

      <div className="dashboard-tabs" role="tablist" aria-label="Workspace views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'active'}
          className={`dashboard-tab${activeTab === 'active' ? ' active' : ''}`}
          onClick={() => setActiveTab('active')}
        >
          Active Workspaces
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'trash'}
          className={`dashboard-tab${activeTab === 'trash' ? ' active' : ''}`}
          onClick={() => setActiveTab('trash')}
        >
          Trash
          {trashCount > 0 && <span className="tab-count">{trashCount}</span>}
        </button>
      </div>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="alert info" role="status">
          {notice}
        </div>
      )}

      {loading && !data ? (
        <p className="muted">Loading your workspaces...</p>
      ) : activeTab === 'active' ? (
        <div className="dashboard-sections">
          <div className="dashboard-section">
            <div className="section-heading-row">
              <h2>My Rooms ({data?.owned.length ?? 0})</h2>
            </div>
            {data && data.owned.length > 0 ? (
              <div className="room-grid">
                {data.owned.map((room) => (
                  <RoomCard key={room.id} room={room} />
                ))}
              </div>
            ) : (
              <div className="empty-state">
                <p className="muted">
                  You have not created any rooms yet. Create a permanent
                  workspace to share files with teammates.
                </p>
                <Link to="/create" className="btn-primary btn-compact">
                  Create your first room
                </Link>
              </div>
            )}
          </div>

          <div className="dashboard-section">
            <div className="section-heading-row">
              <h2>Shared with Me ({data?.sharedWithMe.length ?? 0})</h2>
            </div>
            {data && data.sharedWithMe.length > 0 ? (
              <div className="room-grid">
                {data.sharedWithMe.map((room) => (
                  <RoomCard key={room.id} room={room} />
                ))}
              </div>
            ) : (
              <div className="empty-state">
                <p className="muted">
                  Rooms where teammates invite your email will appear here for
                  direct password-free entry.
                </p>
                <Link to="/search" className="btn-secondary btn-compact">
                  Search a public room
                </Link>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="dashboard-sections">
          <p className="muted" style={{ margin: 0 }}>
            Items in Trash are hidden from active rooms and search, but continue
            counting toward each room’s 100 MB storage cap until permanently
            purged.
          </p>

          <div className="dashboard-section">
            <div className="section-heading-row">
              <h2>Trashed Rooms ({trashedRooms.length})</h2>
            </div>
            {trashedRooms.length === 0 ? (
              <div className="empty-state">
                <p className="muted">No rooms in Trash.</p>
              </div>
            ) : (
              <ul className="trash-list">
                {trashedRooms.map((room) => (
                  <TrashItemRow
                    key={room.id}
                    name={room.name}
                    description={room.description}
                    submeta={`${room.fileCount} ${room.fileCount === 1 ? 'file' : 'files'} · ${formatBytes(room.usedStorageBytes)} · Trashed ${formatTimestamp(room.deletedAt)}`}
                    purgeAfter={room.purgeAfter}
                    nowMs={nowMs}
                    busyKey={busyKey}
                    restoreKey={`restore-room:${room.id}`}
                    purgeKey={`purge-room:${room.id}`}
                    onRestore={() => void handleRestoreRoom(room)}
                    onPurge={() => void handlePurgeRoom(room)}
                  />
                ))}
              </ul>
            )}
          </div>

          <div className="dashboard-section">
            <div className="section-heading-row">
              <h2>Trashed Files ({trashedFiles.length})</h2>
            </div>
            {trashedFiles.length === 0 ? (
              <div className="empty-state">
                <p className="muted">No trashed files in your active rooms.</p>
              </div>
            ) : (
              <ul className="trash-list">
                {trashedFiles.map((file) => (
                  <TrashItemRow
                    key={file.id}
                    name={file.originalName}
                    submeta={
                      <>
                        Room <code>{file.folderName}</code> ·{' '}
                        {formatBytes(file.sizeBytes)} · Trashed{' '}
                        {formatTimestamp(file.deletedAt)}
                      </>
                    }
                    purgeAfter={file.purgeAfter}
                    nowMs={nowMs}
                    busyKey={busyKey}
                    restoreKey={`restore-file:${file.id}`}
                    purgeKey={`purge-file:${file.id}`}
                    onRestore={() => void handleRestoreFile(file)}
                    onPurge={() => void handlePurgeFile(file)}
                  />
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

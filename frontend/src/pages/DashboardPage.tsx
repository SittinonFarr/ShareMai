import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { formatBytes } from '../components/FileDropzone';
import {
  ArrowUpRightIcon,
  DatabaseIcon,
  EyeIcon,
  FolderIcon,
  GlobeIcon,
  LockIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  TrashIcon,
} from '../components/Icons';
import { StorageUsageBar } from '../components/StorageUsageBar';
import {
  deleteRoom,
  deleteRoomFile,
  listDashboardRooms,
  restoreRoom,
  restoreRoomFile,
  type DashboardRoomsResponse,
  type TrashedFileSummary,
  type TrashedRoomSummary,
} from '../services/api';
import { formatTimestamp } from '../utils/storageQuota';
import {
  formatTrashTimeRemaining,
  getTotalTrashCount,
} from '../utils/trashRetention';
import {
  filterRooms,
  getDashboardTab,
  getFirstName,
  getRoleTone,
  getRoomInitials,
  type DashboardViewTab,
} from '../utils/workspaceView';

type RoomScopeFilter = 'all' | 'owned' | 'shared';

const AVATAR_TONES = ['blue', 'mint', 'pink', 'amber'] as const;

function getRoomAvatarTone(index: number): string {
  return AVATAR_TONES[index % AVATAR_TONES.length];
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
          {isPurging ? 'Purging...' : 'Delete Permanently'}
        </button>
      </div>
    </li>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [data, setData] = useState<DashboardRoomsResponse | null>(null);
  const [scope, setScope] = useState<RoomScopeFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeTab: DashboardViewTab = getDashboardTab(location.search);

  const setActiveTab = (tab: DashboardViewTab) => {
    navigate(tab === 'trash' ? '/?tab=trash' : '/');
  };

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

  const ownedRooms = data?.owned ?? [];
  const sharedRooms = data?.sharedWithMe ?? [];
  const allRooms = useMemo(
    () => [...ownedRooms, ...sharedRooms],
    [ownedRooms, sharedRooms],
  );

  const scopedRooms = useMemo(() => {
    const base =
      scope === 'owned'
        ? ownedRooms
        : scope === 'shared'
          ? sharedRooms
          : allRooms;
    return filterRooms(base, searchQuery);
  }, [allRooms, ownedRooms, sharedRooms, scope, searchQuery]);

  const selectedRoom = useMemo(() => {
    if (scopedRooms.length === 0) {
      return null;
    }
    return (
      scopedRooms.find((room) => room.id === selectedRoomId) ?? scopedRooms[0]
    );
  }, [scopedRooms, selectedRoomId]);

  const storageStats = useMemo(() => {
    const activeBytes = allRooms.reduce(
      (sum, room) => sum + room.usedStorageBytes,
      0,
    );
    const totalCapBytes = allRooms.reduce(
      (sum, room) => sum + room.maxStorageBytes,
      0,
    );
    const trashedBytes = (data?.trashed?.rooms ?? []).reduce(
      (sum, room) => sum + room.usedStorageBytes,
      0,
    );
    const percent =
      totalCapBytes > 0
        ? Math.min(100, Math.round((activeBytes / totalCapBytes) * 100))
        : 0;
    const freeBytes = Math.max(0, totalCapBytes - activeBytes);
    return { activeBytes, totalCapBytes, trashedBytes, freeBytes, percent };
  }, [allRooms, data?.trashed?.rooms]);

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
  const firstName = user ? getFirstName(user.displayName, user.email) : 'there';

  const ringRadius = 42;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDash = (storageStats.percent / 100) * ringCircumference;

  return (
    <section className="sm-dashboard">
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

      {activeTab === 'trash' ? (
        <div className="dashboard-sections">
          <div className="sm-greeting-row">
            <div>
              <h1 className="sm-greeting-title">
                <strong>Trash</strong> &amp; Retention
              </h1>
              <p className="muted" style={{ marginTop: '0.2rem' }}>
                Items stay here before permanent purge and still count toward
                room storage caps.
              </p>
            </div>
            <div className="sm-greeting-actions">
              <button
                type="button"
                className="btn-secondary btn-compact"
                onClick={() => setActiveTab('active')}
              >
                Back to Workspaces
              </button>
              <button
                type="button"
                className="sm-icon-circle-btn neutral"
                onClick={() => void loadRooms()}
                disabled={loading}
                title="Refresh Trash"
                aria-label="Refresh Trash"
              >
                <RefreshIcon size={16} />
              </button>
            </div>
          </div>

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
      ) : (
        <div className="sm-dash-grid">
          <div className="sm-dash-main">
            <div className="sm-greeting-row">
              <h1 className="sm-greeting-title">
                Welcome back, <strong>{firstName}!</strong>
              </h1>
              <div className="sm-greeting-actions">
                <button
                  type="button"
                  className="sm-icon-circle-btn neutral"
                  onClick={() => void loadRooms()}
                  disabled={loading}
                  title="Refresh workspaces"
                  aria-label="Refresh workspaces"
                >
                  <RefreshIcon size={16} />
                </button>
                <Link to="/create" className="btn-primary btn-compact">
                  <PlusIcon size={15} />
                  <span>&nbsp;New Room</span>
                </Link>
              </div>
            </div>

            <div className="sm-hero-banner">
              <div className="sm-hero-content">
                <span className="sm-hero-label">Active Workspaces</span>
                <div className="sm-hero-stat-row">
                  <span className="sm-hero-stat-big">{allRooms.length}</span>
                  <span className="sm-hero-stat-sub">
                    rooms · {formatBytes(storageStats.activeBytes)} used
                  </span>
                </div>

                <div className="sm-hero-minis">
                  <div className="sm-hero-mini">
                    <span className="sm-hero-mini-label">My Rooms</span>
                    <div className="sm-hero-mini-bottom">
                      <span className="sm-hero-mini-num">
                        {ownedRooms.length}
                      </span>
                      <span className="sm-pill tone-mint">Owned</span>
                    </div>
                  </div>
                  <div className="sm-hero-mini">
                    <span className="sm-hero-mini-label">Shared with Me</span>
                    <div className="sm-hero-mini-bottom">
                      <span className="sm-hero-mini-num">
                        {sharedRooms.length}
                      </span>
                      <span className="sm-pill tone-pink">Invited</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="sm-hero-emblem" aria-hidden="true">
                <svg width="144" height="128" viewBox="0 0 144 128" fill="none">
                  <rect
                    x="10"
                    y="22"
                    width="118"
                    height="84"
                    rx="18"
                    fill="white"
                    fillOpacity="0.28"
                  />
                  <rect
                    x="22"
                    y="34"
                    width="94"
                    height="60"
                    rx="12"
                    fill="white"
                    fillOpacity="0.95"
                  />
                  <path
                    d="M30 43L69 68L108 43"
                    stroke="#1D6FB8"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <circle cx="69" cy="61" r="9" fill="#1D6FB8" />
                  <rect
                    x="66"
                    y="67"
                    width="6"
                    height="15"
                    rx="3"
                    fill="#1D6FB8"
                  />
                  <circle cx="116" cy="28" r="16" fill="#0D8A72" />
                  <path
                    d="M110 28L114 32L122 24"
                    stroke="white"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
            </div>

            {loading && !data ? (
              <p className="muted">Loading your workspaces...</p>
            ) : (
              <div className="sm-master-detail-grid">
                <div className="sm-section-panel">
                  <div className="sm-section-head">
                    <h2>Rooms</h2>
                    <div
                      className="sm-filter-pills"
                      role="tablist"
                      aria-label="Filter rooms"
                    >
                      {(['all', 'owned', 'shared'] as const).map((item) => (
                        <button
                          key={item}
                          type="button"
                          role="tab"
                          aria-selected={scope === item}
                          className={`sm-filter-pill${scope === item ? ' active' : ''}`}
                          onClick={() => setScope(item)}
                        >
                          {item === 'all'
                            ? 'All'
                            : item === 'owned'
                              ? 'Owned'
                              : 'Shared'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="sm-topbar-search" style={{ width: '100%' }}>
                    <SearchIcon size={15} />
                    <input
                      type="text"
                      className="sm-topbar-search-input"
                      placeholder="Filter rooms by name or owner..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      aria-label="Filter rooms"
                    />
                  </div>

                  {scopedRooms.length === 0 ? (
                    <div className="empty-state">
                      <p className="muted">
                        {allRooms.length === 0
                          ? 'No rooms yet. Create your first workspace to share files securely.'
                          : 'No rooms match your current filter.'}
                      </p>
                      <Link to="/create" className="btn-primary btn-compact">
                        Create a room
                      </Link>
                    </div>
                  ) : (
                    <div className="sm-room-list" role="listbox" aria-label="Room list">
                      {scopedRooms.map((room, index) => {
                        const isSelected = selectedRoom?.id === room.id;
                        return (
                          <button
                            key={room.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            className={`sm-room-row${isSelected ? ' active' : ''}`}
                            onClick={() => setSelectedRoomId(room.id)}
                            onDoubleClick={() =>
                              navigate(`/folder/${encodeURIComponent(room.name)}`)
                            }
                          >
                            <div className="sm-room-row-left">
                              <span
                                className={`sm-room-avatar tone-${getRoomAvatarTone(index)}`}
                              >
                                {getRoomInitials(room.name)}
                              </span>
                              <div className="sm-room-row-text">
                                <span className="sm-room-row-name">
                                  {room.name}
                                </span>
                                <span className="sm-room-row-sub">
                                  {room.fileCount}{' '}
                                  {room.fileCount === 1 ? 'file' : 'files'} ·{' '}
                                  {room.isSearchable ? 'Searchable' : 'Private'}
                                </span>
                              </div>
                            </div>
                            <span
                              className={`sm-pill tone-${getRoleTone(room.role)}`}
                            >
                              {room.role}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="sm-section-panel">
                  <div className="sm-section-head">
                    <h2>Quick Preview</h2>
                  </div>

                  {selectedRoom ? (
                    <div className="sm-preview-card">
                      <div className="sm-preview-header">
                        <div className="sm-preview-identity">
                          <span className="sm-room-avatar tone-blue">
                            {getRoomInitials(selectedRoom.name)}
                          </span>
                          <div>
                            <h3 className="sm-preview-title">
                              {selectedRoom.name}
                            </h3>
                            <span className="sm-preview-sub">
                              {selectedRoom.fileCount} /{' '}
                              {selectedRoom.maxFileCount} files
                            </span>
                          </div>
                        </div>
                        <Link
                          to={`/folder/${encodeURIComponent(selectedRoom.name)}`}
                          className="sm-icon-circle-btn"
                          title="Open room"
                          aria-label={`Open ${selectedRoom.name}`}
                        >
                          <ArrowUpRightIcon size={17} />
                        </Link>
                      </div>

                      <div className="sm-status-tiles">
                        <div className="sm-status-tile">
                          <span
                            className={`sm-status-tile-icon tone-${selectedRoom.isSearchable ? 'amber' : 'blue'}`}
                          >
                            {selectedRoom.isSearchable ? (
                              <GlobeIcon size={20} />
                            ) : (
                              <LockIcon size={20} />
                            )}
                          </span>
                          <span className="sm-status-tile-label">
                            {selectedRoom.isSearchable ? 'Searchable' : 'Private'}
                          </span>
                        </div>
                        <div className="sm-status-tile">
                          <span
                            className={`sm-status-tile-icon tone-${selectedRoom.trackActivity ? 'mint' : 'neutral'}`}
                          >
                            <EyeIcon size={20} />
                          </span>
                          <span className="sm-status-tile-label">
                            {selectedRoom.trackActivity ? 'Tracked' : 'No Logs'}
                          </span>
                        </div>
                        <div className="sm-status-tile">
                          <span className="sm-status-tile-icon tone-blue">
                            <DatabaseIcon size={20} />
                          </span>
                          <span className="sm-status-tile-label">
                            {formatBytes(selectedRoom.usedStorageBytes)}
                          </span>
                        </div>
                      </div>

                      <StorageUsageBar
                        usedStorageBytes={selectedRoom.usedStorageBytes}
                        maxStorageBytes={selectedRoom.maxStorageBytes}
                        fileCount={selectedRoom.fileCount}
                        maxFileCount={selectedRoom.maxFileCount}
                        compact
                      />

                      <div className="sm-kv-list">
                        <div className="sm-kv-row">
                          <span className="sm-kv-key">Owner</span>
                          <span className="sm-kv-val">
                            {selectedRoom.owner.displayName}
                          </span>
                        </div>
                        <div className="sm-kv-row">
                          <span className="sm-kv-key">Created</span>
                          <span className="sm-kv-val">
                            {formatTimestamp(selectedRoom.createdAt)}
                          </span>
                        </div>
                        {selectedRoom.description && (
                          <div className="sm-kv-row">
                            <span className="sm-kv-key">About</span>
                            <span className="sm-kv-val">
                              {selectedRoom.description}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="sm-preview-actions">
                        <Link
                          to={`/folder/${encodeURIComponent(selectedRoom.name)}`}
                          className="btn-primary btn-compact"
                        >
                          <FolderIcon size={15} />
                          <span>&nbsp;Open Files</span>
                        </Link>
                        {selectedRoom.role === 'OWNER' && (
                          <Link
                            to={`/folder/${encodeURIComponent(selectedRoom.name)}?tab=settings`}
                            className="sm-icon-circle-btn neutral"
                            title="Manage room settings"
                            aria-label="Manage room settings"
                          >
                            <SettingsIcon size={17} />
                          </Link>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="empty-state">
                      <p className="muted">
                        Select a room from the list to inspect its storage and
                        access settings.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <aside className="sm-dash-side" aria-label="Workspace summary">
            <div className="sm-side-card">
              <div className="sm-section-head">
                <h2>Storage</h2>
                <span className="sm-pill tone-blue">100 MB / room</span>
              </div>
              <div className="sm-ring-row">
                <div className="sm-ring-wrap">
                  <svg width="108" height="108" viewBox="0 0 108 108">
                    <circle
                      cx="54"
                      cy="54"
                      r={ringRadius}
                      fill="none"
                      stroke="#e8f1f8"
                      strokeWidth="11"
                    />
                    <circle
                      cx="54"
                      cy="54"
                      r={ringRadius}
                      fill="none"
                      stroke="#1d6fb8"
                      strokeWidth="11"
                      strokeLinecap="round"
                      strokeDasharray={`${ringDash} ${ringCircumference}`}
                      transform="rotate(-90 54 54)"
                    />
                  </svg>
                  <div className="sm-ring-center">
                    <span className="sm-ring-pct">{storageStats.percent}%</span>
                    <span className="sm-ring-caption">used</span>
                  </div>
                </div>
                <div className="sm-legend">
                  <div className="sm-legend-item">
                    <span
                      className="sm-legend-dot"
                      style={{ backgroundColor: '#1d6fb8' }}
                    />
                    <div className="sm-legend-text">
                      <span className="sm-legend-label">Active storage</span>
                      <span className="sm-legend-val">
                        {formatBytes(storageStats.activeBytes)}
                      </span>
                    </div>
                  </div>
                  <div className="sm-legend-item">
                    <span
                      className="sm-legend-dot"
                      style={{ backgroundColor: '#7cbbe8' }}
                    />
                    <div className="sm-legend-text">
                      <span className="sm-legend-label">Trashed rooms</span>
                      <span className="sm-legend-val">
                        {formatBytes(storageStats.trashedBytes)}
                      </span>
                    </div>
                  </div>
                  <div className="sm-legend-item">
                    <span
                      className="sm-legend-dot"
                      style={{ backgroundColor: '#e8f1f8' }}
                    />
                    <div className="sm-legend-text">
                      <span className="sm-legend-label">Free quota</span>
                      <span className="sm-legend-val">
                        {formatBytes(storageStats.freeBytes)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="sm-side-card">
              <div className="sm-section-head">
                <h2>Quick Actions</h2>
              </div>
              <div className="sm-room-list">
                <Link to="/create" className="sm-room-row">
                  <div className="sm-room-row-left">
                    <span className="sm-room-avatar tone-blue">
                      <PlusIcon size={17} />
                    </span>
                    <div className="sm-room-row-text">
                      <span className="sm-room-row-name">New Room</span>
                      <span className="sm-room-row-sub">
                        Private or searchable workspace
                      </span>
                    </div>
                  </div>
                  <ArrowUpRightIcon size={16} />
                </Link>
                <Link to="/search" className="sm-room-row">
                  <div className="sm-room-row-left">
                    <span className="sm-room-avatar tone-mint">
                      <SearchIcon size={17} />
                    </span>
                    <div className="sm-room-row-text">
                      <span className="sm-room-row-name">Find Room</span>
                      <span className="sm-room-row-sub">
                        Unlock with guest password
                      </span>
                    </div>
                  </div>
                  <ArrowUpRightIcon size={16} />
                </Link>
              </div>
            </div>

            <div className="sm-highlight-card">
              <div className="sm-highlight-top">
                <span className="sm-highlight-badge">Trash Retention</span>
                <TrashIcon size={17} />
              </div>
              <p className="sm-highlight-title">
                {trashCount === 0
                  ? 'Trash is empty'
                  : `${trashCount} ${trashCount === 1 ? 'item' : 'items'} in Trash`}
              </p>
              <p className="sm-highlight-text">
                {trashCount === 0
                  ? 'Deleted rooms and files appear here for recovery before permanent purge.'
                  : 'Restore items or purge permanently to reclaim storage immediately.'}
              </p>
              <button
                type="button"
                className="sm-highlight-link"
                onClick={() => setActiveTab('trash')}
              >
                <span>Open Trash</span>
                <ArrowUpRightIcon size={14} />
              </button>
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}

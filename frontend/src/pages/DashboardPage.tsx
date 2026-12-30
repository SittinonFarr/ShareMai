import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { StorageUsageBar } from '../components/StorageUsageBar';
import {
  listDashboardRooms,
  type DashboardRoomSummary,
  type DashboardRoomsResponse,
} from '../services/api';
import { formatTimestamp } from '../utils/storageQuota';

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

export function DashboardPage() {
  const [data, setData] = useState<DashboardRoomsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadRooms = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await listDashboardRooms();
      setData(response);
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

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}

      {loading && !data ? (
        <p className="muted">Loading your workspaces...</p>
      ) : (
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
      )}
    </section>
  );
}

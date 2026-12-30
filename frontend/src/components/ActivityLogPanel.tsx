import { useCallback, useEffect, useState } from 'react';
import { getRoomActivities, type FolderActivityItem } from '../services/api';
import {
  formatActivityActionLabel,
  formatActivityDetail,
} from '../utils/activityFormatting';
import { formatTimestamp } from '../utils/storageQuota';

interface ActivityLogPanelProps {
  roomName: string;
  refreshKey?: number;
}

export function ActivityLogPanel({
  roomName,
  refreshKey = 0,
}: ActivityLogPanelProps) {
  const [activities, setActivities] = useState<FolderActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadActivities = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getRoomActivities(roomName);
      setActivities(res.activities);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load activity log.',
      );
    } finally {
      setLoading(false);
    }
  }, [roomName]);

  useEffect(() => {
    void loadActivities();
  }, [loadActivities, refreshKey]);

  return (
    <div className="workspace-section">
      <div className="section-heading-row">
        <div>
          <h2>Activity Log ({activities.length})</h2>
          <p className="muted" style={{ margin: '0.2rem 0 0' }}>
            Owner-only audit timeline for this tracked workspace.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary btn-compact"
          onClick={() => void loadActivities()}
          disabled={loading}
        >
          {loading ? 'Refreshing...' : 'Refresh log'}
        </button>
      </div>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}

      {loading && activities.length === 0 ? (
        <p className="muted">Loading activity timeline...</p>
      ) : activities.length === 0 ? (
        <div className="empty-state">
          <p className="muted">No activity recorded yet.</p>
        </div>
      ) : (
        <ul className="activity-list">
          {activities.map((entry) => {
            const detail = formatActivityDetail(entry.action, entry.metadata);
            const isSecurityEvent = entry.action === 'ACCESS_DENIED';
            return (
              <li
                key={entry.id}
                className={`activity-item${isSecurityEvent ? ' activity-item-alert' : ''}`}
              >
                <div className="activity-item-main">
                  <div className="activity-item-top">
                    <span
                      className={`activity-action-badge${isSecurityEvent ? ' is-alert' : ''}`}
                    >
                      {formatActivityActionLabel(entry.action)}
                    </span>
                    <span className="activity-actor">{entry.actorEmail}</span>
                  </div>
                  {detail && <span className="activity-detail">{detail}</span>}
                </div>
                <div className="activity-meta">
                  <span>{formatTimestamp(entry.createdAt)}</span>
                  {entry.ipAddress && (
                    <span className="activity-ip">IP {entry.ipAddress}</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

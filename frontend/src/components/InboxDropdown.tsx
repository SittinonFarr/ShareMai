import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationItem,
} from '../services/api';
import {
  INBOX_POLL_INTERVAL_MS,
  formatUnreadBadge,
  shouldPollInbox,
  shouldTriggerFocusRefresh,
} from '../utils/inboxPolling';
import { formatTimestamp } from '../utils/storageQuota';

interface InboxDropdownProps {
  userEmail: string;
}

export function InboxDropdown({ userEmail }: InboxDropdownProps) {
  const navigate = useNavigate();
  const location = useLocation();

  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const lastFetchedAtRef = useRef<number>(0);

  const fetchInbox = useCallback(async (showSpinner = false) => {
    if (showSpinner) {
      setLoading(true);
    }
    try {
      const data = await listNotifications();
      lastFetchedAtRef.current = Date.now();
      setItems(data.items);
      setUnreadCount(data.unreadCount);
      setError(null);
    } catch (err) {
      if (showSpinner) {
        setError(
          err instanceof Error ? err.message : 'Failed to load notifications.',
        );
      }
    } finally {
      if (showSpinner) {
        setLoading(false);
      }
    }
  }, []);

  // Refresh on user change or route navigation
  useEffect(() => {
    if (!userEmail) {
      return;
    }
    void fetchInbox(false);
  }, [userEmail, location.pathname, fetchInbox]);

  // FinOps Smart Polling: poll every 15s ONLY while tab is visible + refresh on focus/visibility
  useEffect(() => {
    if (!userEmail) {
      return;
    }

    let intervalId: number | null = null;

    const clearPollTimer = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const syncPollTimer = () => {
      clearPollTimer();
      if (shouldPollInbox(document.visibilityState, true)) {
        intervalId = window.setInterval(() => {
          if (shouldPollInbox(document.visibilityState, true)) {
            void fetchInbox(false);
          }
        }, INBOX_POLL_INTERVAL_MS);
      }
    };

    const triggerIfStale = () => {
      if (
        shouldPollInbox(document.visibilityState, true) &&
        shouldTriggerFocusRefresh(Date.now(), lastFetchedAtRef.current)
      ) {
        void fetchInbox(false);
      }
    };

    const handleVisibilityChange = () => {
      syncPollTimer();
      triggerIfStale();
    };

    const handleWindowFocus = () => {
      triggerIfStale();
    };

    syncPollTimer();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);

    return () => {
      clearPollTimer();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [userEmail, fetchInbox]);

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleToggle = () => {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen) {
      void fetchInbox(items.length === 0);
    }
  };

  const handleMarkSingleRead = async (notificationId: string) => {
    try {
      const res = await markNotificationRead(notificationId);
      setItems((prev) =>
        prev.map((item) =>
          item.id === notificationId ? res.notification : item,
        ),
      );
      setUnreadCount(res.unreadCount);
    } catch {
      // Keep UI responsive; next poll reconciles
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0 || markingAll) {
      return;
    }
    setMarkingAll(true);
    try {
      await markAllNotificationsRead();
      setItems((prev) => prev.map((item) => ({ ...item, isRead: true })));
      setUnreadCount(0);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to mark all as read.',
      );
    } finally {
      setMarkingAll(false);
    }
  };

  const handleOpenNotificationRoom = async (item: NotificationItem) => {
    if (!item.isRead) {
      void handleMarkSingleRead(item.id);
    }
    if (item.folderName) {
      setOpen(false);
      navigate(`/folder/${encodeURIComponent(item.folderName)}`);
    }
  };

  const badgeText = formatUnreadBadge(unreadCount);

  return (
    <div className="inbox-wrapper" ref={containerRef}>
      <button
        type="button"
        className={`inbox-bell-btn${open ? ' active' : ''}`}
        onClick={handleToggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0
            ? `Inbox notifications (${unreadCount} unread)`
            : 'Inbox notifications'
        }
        title="Inbox notifications"
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
          <path
            d="M15 17H9M18 17V11C18 7.686 15.314 5 12 5C8.686 5 6 7.686 6 11V17L4 19H20L18 17Z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M10.2 19C10.5 20.1 11.2 20.8 12 20.8C12.8 20.8 13.5 20.1 13.8 19"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
        {badgeText && (
          <span className="inbox-badge" aria-hidden="true">
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div
          className="inbox-popover"
          role="dialog"
          aria-label="In-App Inbox notifications"
        >
          <div className="inbox-popover-header">
            <div className="inbox-popover-title-group">
              <strong>Inbox</strong>
              {unreadCount > 0 && (
                <span className="inbox-unread-pill">{unreadCount} unread</span>
              )}
            </div>
            <div className="inbox-popover-actions">
              <button
                type="button"
                className="btn-link"
                onClick={() => void fetchInbox(true)}
                disabled={loading}
              >
                Refresh
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => void handleMarkAllRead()}
                  disabled={markingAll}
                >
                  {markingAll ? 'Marking...' : 'Mark all read'}
                </button>
              )}
            </div>
          </div>

          {error && (
            <div className="inbox-error" role="alert">
              {error}
            </div>
          )}

          {loading && items.length === 0 ? (
            <p className="inbox-empty">Loading notifications...</p>
          ) : items.length === 0 ? (
            <p className="inbox-empty">
              You’re all caught up. Room invites, role changes, and tracked room
              activity will appear here.
            </p>
          ) : (
            <ul className="inbox-list">
              {items.map((item) => (
                <li
                  key={item.id}
                  className={`inbox-item${item.isRead ? ' is-read' : ' is-unread'}`}
                >
                  <div className="inbox-item-top">
                    <span className="inbox-item-title">{item.title}</span>
                    {!item.isRead && (
                      <span className="inbox-unread-dot" aria-label="Unread" />
                    )}
                  </div>
                  <p className="inbox-item-message">{item.message}</p>
                  <div className="inbox-item-footer">
                    <span className="inbox-item-time">
                      {formatTimestamp(item.createdAt)}
                    </span>
                    <div className="inbox-item-links">
                      {item.folderName && (
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => void handleOpenNotificationRoom(item)}
                        >
                          Open room →
                        </button>
                      )}
                      {!item.isRead && (
                        <button
                          type="button"
                          className="btn-link muted-link"
                          onClick={() => void handleMarkSingleRead(item.id)}
                        >
                          Mark read
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

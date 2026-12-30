export const INBOX_POLL_INTERVAL_MS = 15_000;
export const INBOX_MIN_REFRESH_GAP_MS = 2_000;

export function shouldPollInbox(
  visibilityState: string,
  isAuthenticated: boolean,
): boolean {
  return isAuthenticated && visibilityState === 'visible';
}

export function shouldTriggerFocusRefresh(
  nowMs: number,
  lastFetchedAtMs: number,
  minGapMs = INBOX_MIN_REFRESH_GAP_MS,
): boolean {
  return nowMs - lastFetchedAtMs >= minGapMs;
}

export function formatUnreadBadge(unreadCount: number): string | null {
  if (!Number.isFinite(unreadCount) || unreadCount <= 0) {
    return null;
  }
  if (unreadCount > 99) {
    return '99+';
  }
  return String(Math.floor(unreadCount));
}

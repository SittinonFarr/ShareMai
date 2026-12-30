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

const ACTION_LABELS: Record<string, string> = {
  ROOM_CREATED: 'Room created',
  ROOM_VIEWED: 'Room visited',
  MEMBER_INVITED: 'Member invited',
  MEMBER_ROLE_CHANGED: 'Role changed',
  MEMBER_REMOVED: 'Member removed',
  MEMBER_LEFT: 'Member left',
  FILE_UPLOADED: 'File uploaded',
  FILE_UPDATED: 'File updated',
  FILE_DELETED: 'File deleted',
  FILE_RESTORED: 'File restored',
  FILE_DOWNLOADED: 'File downloaded',
  FILE_PREVIEWED: 'File previewed',
  GUEST_UNLOCKED: 'Guest unlocked',
  ACCESS_DENIED: 'Access denied',
  ROOM_TRASHED: 'Room trashed',
  ROOM_RESTORED: 'Room restored',
};

export function formatActivityActionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action.replace(/_/g, ' ').toLowerCase();
}

export function formatActivityDetail(
  action: string,
  metadata: Record<string, unknown>,
): string {
  switch (action) {
    case 'ROOM_CREATED': {
      const visibility = metadata.isSearchable ? 'Searchable' : 'Private';
      const files = Number(metadata.initialFileCount ?? 0);
      const members = Number(metadata.initialMemberCount ?? 0);
      return `${visibility} room · ${files} initial ${files === 1 ? 'file' : 'files'} · ${members} invited`;
    }
    case 'ROOM_VIEWED': {
      const role = typeof metadata.role === 'string' ? metadata.role : '';
      const accessType =
        typeof metadata.accessType === 'string' ? metadata.accessType : '';
      return accessType === 'guest'
        ? 'Entered as Guest VIEWER'
        : role
          ? `Entered as ${role}`
          : 'Opened room';
    }
    case 'MEMBER_INVITED': {
      const email =
        typeof metadata.targetEmail === 'string' ? metadata.targetEmail : '';
      const role = typeof metadata.role === 'string' ? metadata.role : 'VIEWER';
      return email ? `Invited ${email} as ${role}` : `Invited member as ${role}`;
    }
    case 'MEMBER_ROLE_CHANGED': {
      const email =
        typeof metadata.targetEmail === 'string' ? metadata.targetEmail : '';
      const prev =
        typeof metadata.previousRole === 'string' ? metadata.previousRole : '';
      const next =
        typeof metadata.newRole === 'string' ? metadata.newRole : '';
      return email ? `${email}: ${prev} → ${next}` : `${prev} → ${next}`;
    }
    case 'MEMBER_REMOVED': {
      const email =
        typeof metadata.targetEmail === 'string' ? metadata.targetEmail : '';
      return email ? `Removed ${email}` : 'Removed member';
    }
    case 'MEMBER_LEFT': {
      const role = typeof metadata.role === 'string' ? metadata.role : '';
      return role ? `Left room (was ${role})` : 'Left room';
    }
    case 'FILE_UPLOADED':
    case 'FILE_DOWNLOADED':
    case 'FILE_PREVIEWED': {
      const fileName =
        typeof metadata.fileName === 'string' ? metadata.fileName : '';
      return fileName || 'File action';
    }
    case 'FILE_UPDATED': {
      const prev =
        typeof metadata.previousName === 'string' ? metadata.previousName : '';
      const next =
        typeof metadata.originalName === 'string' ? metadata.originalName : '';
      if (prev && next && prev !== next) {
        return `Renamed "${prev}" → "${next}"`;
      }
      return next ? `Updated metadata for "${next}"` : 'Updated file metadata';
    }
    case 'GUEST_UNLOCKED':
      return 'Unlocked searchable room with Guest Password';
    case 'ACCESS_DENIED':
      return 'Invalid Guest Password attempt';
    default:
      return '';
  }
}

export type DashboardViewTab = 'active' | 'trash';
export type RoomViewTab = 'files' | 'members' | 'settings' | 'activity';
export type PillTone = 'blue' | 'mint' | 'pink' | 'amber' | 'danger' | 'neutral';

export function getRoleTone(role: 'OWNER' | 'EDITOR' | 'VIEWER'): PillTone {
  if (role === 'OWNER') return 'blue';
  if (role === 'EDITOR') return 'mint';
  return 'neutral';
}

export function getDashboardTab(search: string): DashboardViewTab {
  const params = new URLSearchParams(search);
  return params.get('tab') === 'trash' ? 'trash' : 'active';
}

export function getRoomViewTab(
  search: string,
  canManage: boolean,
  isOwner: boolean,
  trackActivity: boolean,
): RoomViewTab {
  if (!canManage) {
    return 'files';
  }
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'members' || tab === 'manage') {
    return 'members';
  }
  if (tab === 'settings' && isOwner) {
    return 'settings';
  }
  if (tab === 'activity' && isOwner && trackActivity) {
    return 'activity';
  }
  return 'files';
}

export function filterRooms<
  T extends {
    name: string;
    description: string;
    owner: { displayName: string; email: string };
  },
>(rooms: T[], query: string): T[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return rooms;
  }
  return rooms.filter(
    (room) =>
      room.name.toLowerCase().includes(normalized) ||
      room.description.toLowerCase().includes(normalized) ||
      room.owner.displayName.toLowerCase().includes(normalized) ||
      room.owner.email.toLowerCase().includes(normalized),
  );
}

export function filterRoomFiles<
  T extends { originalName: string; description: string; mimeType: string },
>(files: T[], query: string): T[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return files;
  }
  return files.filter(
    (file) =>
      file.originalName.toLowerCase().includes(normalized) ||
      file.description.toLowerCase().includes(normalized) ||
      file.mimeType.toLowerCase().includes(normalized),
  );
}

export function getFirstName(displayName: string, email: string): string {
  const trimmed = displayName.trim();
  if (trimmed) {
    return trimmed.split(/\s+/)[0] || trimmed;
  }
  return email.split('@')[0] || 'there';
}

export function getRoomInitials(roomName: string): string {
  const cleaned = roomName.trim();
  if (!cleaned) {
    return 'RM';
  }
  const parts = cleaned.split(/[-_\s]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

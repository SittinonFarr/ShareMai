export interface TrashTimeRemaining {
  label: string;
  expired: boolean;
}

export function formatTrashTimeRemaining(
  purgeAfterIso: string,
  nowMs = Date.now(),
): TrashTimeRemaining {
  const targetMs = Date.parse(purgeAfterIso);
  if (!Number.isFinite(targetMs)) {
    return { label: 'Scheduled for purge', expired: true };
  }

  const remainingMs = targetMs - nowMs;
  if (remainingMs <= 0) {
    return { label: 'Scheduled for purge', expired: true };
  }

  const totalSeconds = Math.ceil(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (days > 0) {
    return { label: `${days}d ${hours}h left`, expired: false };
  }
  if (hours > 0) {
    return { label: `${hours}h ${minutes}m left`, expired: false };
  }
  if (minutes > 0) {
    return { label: `${minutes}m ${seconds}s left`, expired: false };
  }
  return { label: `${seconds}s left`, expired: false };
}

export function getTotalTrashCount(
  trashed: { rooms: readonly unknown[]; files: readonly unknown[] } | undefined,
): number {
  if (!trashed) {
    return 0;
  }
  return trashed.rooms.length + trashed.files.length;
}

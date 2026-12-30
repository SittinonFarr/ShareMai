export type SecurityLogEvent =
  | 'ACCESS_DENIED'
  | 'FILE_QUARANTINED'
  | 'ROOM_TRASHED';

export interface SecurityEventPayload {
  event: SecurityLogEvent;
  reason: string;
  folderId?: string;
  folderName?: string;
  userId?: string | null;
  actorEmail?: string | null;
  ipAddress?: string | null;
  [key: string]: unknown;
}

/**
 * Emits a pure single-line JSON log entry directly to stderr so Cloud Run
 * ingests it as structured `jsonPayload` (matching Cloud Monitoring filters
 * such as `jsonPayload.event="ACCESS_DENIED"`).
 */
export function emitSecurityEvent(
  context: string,
  payload: SecurityEventPayload,
): void {
  const entry = {
    severity: 'WARNING',
    context,
    timestamp: new Date().toISOString(),
    ...payload,
  };
  console.warn(JSON.stringify(entry));
}

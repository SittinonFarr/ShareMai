import { Logger } from '@nestjs/common';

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

export function emitSecurityEvent(
  logger: Logger,
  payload: SecurityEventPayload,
): void {
  logger.warn(JSON.stringify(payload));
}

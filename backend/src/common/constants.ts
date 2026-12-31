export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_FILES_PER_UPLOAD = 5;
export const MAX_ACTIVE_FILES_PER_ROOM = 50;
export const MAX_ROOM_STORAGE_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_MULTIPART_PAYLOAD_BYTES = 30 * 1024 * 1024; // 30 MB ceiling under Cloud Run 32 MB limit

export const FOLDER_NAME_REGEX = /^[a-zA-Z0-9_-]{3,100}$/;
export const MAX_DESCRIPTION_LENGTH = 500;
export const MIN_GUEST_PASSWORD_LENGTH = 4;
export const BCRYPT_COST = 10;

export const ROOM_GUEST_JWT_TTL_SECONDS = 3600;
export const ROOM_GUEST_TOKEN_PURPOSE = 'room-guest';
export const DOWNLOAD_URL_EXPIRES_IN_SECONDS = 60;
export const PREVIEW_URL_EXPIRES_IN_SECONDS = 60;
export const LOCAL_DOWNLOAD_TOKEN_PURPOSE = 'local-download';
export const LOCAL_PREVIEW_TOKEN_PURPOSE = 'local-preview';

export const SAFE_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;

export const SAFE_INLINE_PREVIEW_MIME_TYPES = [
  ...SAFE_IMAGE_MIME_TYPES,
  'application/pdf',
] as const;

export const TEXT_PREVIEW_EXTENSIONS = ['.txt', '.md', '.json', '.csv'] as const;
export const TEXT_PREVIEW_MIME_TYPES = [
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
] as const;

export const MEMBER_ROLES = ['EDITOR', 'VIEWER'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];
export type RoomRole = 'OWNER' | MemberRole;

export const ACTIVITY_ACTIONS = [
  'ROOM_CREATED',
  'ROOM_VIEWED',
  'MEMBER_INVITED',
  'MEMBER_ROLE_CHANGED',
  'MEMBER_REMOVED',
  'MEMBER_LEFT',
  'FILE_UPLOADED',
  'FILE_UPDATED',
  'FILE_DELETED',
  'FILE_RESTORED',
  'FILE_DOWNLOADED',
  'FILE_PREVIEWED',
  'GUEST_UNLOCKED',
  'ACCESS_DENIED',
  'ROOM_TRASHED',
  'ROOM_RESTORED',
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

export const NOTIFICATION_TYPES = [
  'ROOM_INVITE',
  'ROLE_CHANGED',
  'FILE_VERIFIED',
  'FILE_QUARANTINED',
  'ROOM_ACTIVITY',
  'ROOM_TRASHED',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const DEFAULT_ACTIVITY_LIMIT = 100;
export const MAX_ACTIVITY_LIMIT = 200;
export const DEFAULT_NOTIFICATION_LIMIT = 50;
export const DEFAULT_TRASH_RETENTION_MINUTES = 5;

export const FILE_SCAN_STATUSES = [
  'SCANNING',
  'VERIFIED',
  'QUARANTINED',
] as const;
export type FileScanStatus = (typeof FILE_SCAN_STATUSES)[number];

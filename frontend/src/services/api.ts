import { getAuthToken, type AuthUser } from './authSession';

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, '') ||
  'http://localhost:3000';

export const GOOGLE_CLIENT_ID =
  import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || '';

export type MemberRole = 'EDITOR' | 'VIEWER';
export type RoomRole = 'OWNER' | MemberRole;
export type RoomAccessType = 'owner' | 'member' | 'guest';
export type FileScanStatus = 'SCANNING' | 'VERIFIED' | 'QUARANTINED';

export type ActivityAction =
  | 'ROOM_CREATED'
  | 'ROOM_VIEWED'
  | 'MEMBER_INVITED'
  | 'MEMBER_ROLE_CHANGED'
  | 'MEMBER_REMOVED'
  | 'MEMBER_LEFT'
  | 'FILE_UPLOADED'
  | 'FILE_UPDATED'
  | 'FILE_DELETED'
  | 'FILE_RESTORED'
  | 'FILE_DOWNLOADED'
  | 'FILE_PREVIEWED'
  | 'GUEST_UNLOCKED'
  | 'ACCESS_DENIED'
  | 'ROOM_TRASHED'
  | 'ROOM_RESTORED';

export type NotificationType =
  | 'ROOM_INVITE'
  | 'ROLE_CHANGED'
  | 'FILE_VERIFIED'
  | 'FILE_QUARANTINED'
  | 'ROOM_ACTIVITY'
  | 'ROOM_TRASHED';

export interface HealthResponse {
  status: string;
}

export interface AuthSessionResponse {
  accessToken: string;
  user: AuthUser;
}

export interface CurrentUserResponse {
  user: AuthUser;
}

export interface DashboardRoomSummary {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
  trackActivity: boolean;
  role: RoomRole;
  owner: AuthUser;
  fileCount: number;
  maxFileCount: number;
  usedStorageBytes: number;
  maxStorageBytes: number;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TrashedRoomSummary {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
  trackActivity: boolean;
  fileCount: number;
  usedStorageBytes: number;
  deletedAt: string;
  purgeAfter: string;
}

export interface TrashedFileSummary {
  id: string;
  folderId: string;
  folderName: string;
  originalName: string;
  description: string;
  mimeType: string;
  sizeBytes: number;
  deletedAt: string;
  purgeAfter: string;
}

export interface DashboardTrashSummary {
  rooms: TrashedRoomSummary[];
  files: TrashedFileSummary[];
}

export interface DashboardRoomsResponse {
  owned: DashboardRoomSummary[];
  sharedWithMe: DashboardRoomSummary[];
  trashed: DashboardTrashSummary;
}

export type DeleteRoomResponse =
  | {
      deleted: true;
      permanent: false;
      id: string;
      name: string;
      deletedAt: string;
      purgeAfter: string;
    }
  | {
      deleted: true;
      permanent: true;
      id: string;
      name: string;
      deletedFiles: number;
    };

export interface RestoreRoomResponse {
  restored: true;
  id: string;
  name: string;
}

export type DeleteFileResponse =
  | {
      deleted: true;
      permanent: false;
      id: string;
      originalName: string;
      deletedAt: string;
      purgeAfter: string;
    }
  | {
      deleted: true;
      permanent: true;
      id: string;
      originalName: string;
    };

export interface RestoreFileResponse {
  restored: true;
  id: string;
  originalName: string;
}

export interface InitialMemberInput {
  email: string;
  role: MemberRole;
}

export interface CreateRoomInput {
  name: string;
  description: string;
  isSearchable: boolean;
  password?: string;
  trackActivity: boolean;
  members: InitialMemberInput[];
  files: File[];
}

export interface CreateRoomResponse {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
  trackActivity: boolean;
  role: 'OWNER';
  fileCount: number;
  usedStorageBytes: number;
  maxStorageBytes: number;
  memberCount: number;
  createdAt: string;
}

export type FolderExistsResponse =
  | {
      exists: true;
      access: 'member';
      requiresPassword: false;
      role: RoomRole;
      trackActivity: boolean;
    }
  | {
      exists: true;
      access: 'guest';
      requiresPassword: true;
      trackActivity: boolean;
    };

export interface VerifyFolderResponse {
  roomAccessToken: string;
  role: 'VIEWER';
  expiresInSeconds: number;
}

export interface RoomMemberItem {
  id: string;
  email: string;
  role: MemberRole;
  userId: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  createdAt: string;
}

export interface RoomFileItem {
  id: string;
  originalName: string;
  description: string;
  mimeType: string;
  sizeBytes: number;
  scanStatus: FileScanStatus;
  scanReason: string | null;
  sha256: string | null;
  previewSnippet: string | null;
  hasPreviewImage: boolean;
  thumbnailUrl: string | null;
  scannedAt: string | null;
  uploadedBy: AuthUser;
  createdAt: string;
  updatedAt: string;
}

export type FilePreviewResponse =
  | {
      previewType: 'image';
      originalName: string;
      mimeType: string;
      sha256: string | null;
      signedPreviewUrl: string;
      thumbnailUrl: string | null;
      expiresInSeconds: number;
    }
  | {
      previewType: 'pdf';
      originalName: string;
      mimeType: string;
      sha256: string | null;
      signedPreviewUrl: string;
      expiresInSeconds: number;
    }
  | {
      previewType: 'text';
      originalName: string;
      mimeType: string;
      sha256: string | null;
      snippet: string;
    }
  | {
      previewType: 'none';
      originalName: string;
      mimeType: string;
      sha256: string | null;
    };

export interface RoomDetailsResponse {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
  trackActivity: boolean;
  role: RoomRole;
  accessType: RoomAccessType;
  owner: AuthUser;
  createdAt: string;
  updatedAt: string;
  usedStorageBytes: number;
  maxStorageBytes: number;
  fileCount: number;
  maxFileCount: number;
  members: RoomMemberItem[];
  files: RoomFileItem[];
}

export interface UpdateRoomSettingsInput {
  description?: string;
  isSearchable?: boolean;
  password?: string;
}

export interface UpdateRoomSettingsResponse {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
  trackActivity: boolean;
  updatedAt: string;
}

export interface FolderActivityItem {
  id: string;
  folderId: string;
  fileId: string | null;
  actorUserId: string | null;
  actorEmail: string;
  action: ActivityAction;
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface RoomActivitiesResponse {
  trackActivity: boolean;
  activities: FolderActivityItem[];
}

export interface NotificationItem {
  id: string;
  folderId: string | null;
  folderName: string | null;
  type: NotificationType;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface InboxResponse {
  items: NotificationItem[];
  unreadCount: number;
}

export interface MarkNotificationReadResponse {
  notification: NotificationItem;
  unreadCount: number;
}

export interface MarkAllNotificationsReadResponse {
  updatedCount: number;
  unreadCount: number;
}

export interface UploadRoomFilesResponse {
  files: RoomFileItem[];
  fileCount: number;
  maxFileCount: number;
  usedStorageBytes: number;
  maxStorageBytes: number;
}

export interface DownloadUrlResponse {
  downloadUrl: string;
  expiresInSeconds: number;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function checkHealth(): Promise<HealthResponse> {
  const response = await fetch(`${API_BASE_URL}/api/health`);
  if (!response.ok) {
    throw new Error(`Health check failed with status ${response.status}`);
  }
  return response.json() as Promise<HealthResponse>;
}

function extractErrorMessage(bodyText: string, status: number): string {
  try {
    const parsed = JSON.parse(bodyText) as { message?: string | string[] };
    if (Array.isArray(parsed.message)) {
      return parsed.message.join(', ');
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message;
    }
  } catch {
    // Fall back to generic status message
  }
  if (status === 401) {
    return 'Authentication failed or incorrect password.';
  }
  if (status === 403) {
    return 'You do not have permission for this action.';
  }
  if (status === 404) {
    return 'Room or item not found.';
  }
  if (status === 409) {
    return 'This name or membership already exists.';
  }
  if (status === 413) {
    return 'Upload exceeds file (10 MB) or room storage (100 MB / 50 files) limits.';
  }
  if (status === 429) {
    return 'Too many requests. Please wait a minute and try again.';
  }
  return `Request failed with status ${status}.`;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError(0, 'Network error. Please check your connection.');
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new ApiError(
      response.status,
      extractErrorMessage(bodyText, response.status),
    );
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(response.status, 'Invalid server response.');
  }
}

function uploadFormWithProgress<T>(
  url: string,
  formData: FormData,
  onProgress?: (percent: number) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    const userToken = getAuthToken();
    if (userToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${userToken}`);
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as T);
        } catch {
          reject(new ApiError(xhr.status, 'Invalid server response.'));
        }
      } else {
        reject(
          new ApiError(
            xhr.status,
            extractErrorMessage(xhr.responseText, xhr.status),
          ),
        );
      }
    };

    xhr.onerror = () => {
      reject(new ApiError(0, 'Network error. Please check your connection.'));
    };

    xhr.send(formData);
  });
}

function buildUserAuthHeaders(
  extra: Record<string, string> = {},
): Record<string, string> {
  const token = getAuthToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

function buildRoomHeaders(
  roomAccessToken?: string | null,
  extra: Record<string, string> = {},
): Record<string, string> {
  const headers = buildUserAuthHeaders(extra);
  if (roomAccessToken) {
    headers['X-Room-Token'] = roomAccessToken;
  }
  return headers;
}

export function loginWithGoogle(
  credential: string,
): Promise<AuthSessionResponse> {
  return requestJson<AuthSessionResponse>(`${API_BASE_URL}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential }),
  });
}

export function loginWithDevAccount(
  email: string,
  displayName?: string,
): Promise<AuthSessionResponse> {
  const payload: { email: string; displayName?: string } = { email };
  if (displayName?.trim()) {
    payload.displayName = displayName.trim();
  }
  return requestJson<AuthSessionResponse>(
    `${API_BASE_URL}/api/auth/dev-login`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
}

export function getCurrentUser(
  accessToken: string,
): Promise<CurrentUserResponse> {
  return requestJson<CurrentUserResponse>(`${API_BASE_URL}/api/auth/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

export function listDashboardRooms(): Promise<DashboardRoomsResponse> {
  return requestJson<DashboardRoomsResponse>(`${API_BASE_URL}/api/folders`, {
    headers: buildUserAuthHeaders(),
  });
}

export function createRoom(
  input: CreateRoomInput,
  onProgress?: (percent: number) => void,
): Promise<CreateRoomResponse> {
  const formData = new FormData();
  formData.append('name', input.name.trim());
  formData.append('description', input.description.trim());
  formData.append('isSearchable', String(input.isSearchable));
  formData.append('trackActivity', String(input.trackActivity));
  if (input.isSearchable && input.password) {
    formData.append('password', input.password);
  }
  if (input.members.length > 0) {
    formData.append('members', JSON.stringify(input.members));
  }
  for (const file of input.files) {
    formData.append('files', file);
  }

  return uploadFormWithProgress<CreateRoomResponse>(
    `${API_BASE_URL}/api/folders`,
    formData,
    onProgress,
  );
}

export function checkFolderExists(name: string): Promise<FolderExistsResponse> {
  return requestJson<FolderExistsResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name.trim())}/exists`,
    { headers: buildUserAuthHeaders() },
  );
}

export function verifyFolderPassword(
  name: string,
  password: string,
): Promise<VerifyFolderResponse> {
  return requestJson<VerifyFolderResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name.trim())}/verify`,
    {
      method: 'POST',
      headers: buildUserAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ password }),
    },
  );
}

export function getRoomDetails(
  name: string,
  roomAccessToken?: string | null,
): Promise<RoomDetailsResponse> {
  return requestJson<RoomDetailsResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}`,
    { headers: buildRoomHeaders(roomAccessToken) },
  );
}

export function getRoomActivities(
  name: string,
): Promise<RoomActivitiesResponse> {
  return requestJson<RoomActivitiesResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}/activities`,
    { headers: buildUserAuthHeaders() },
  );
}

export function listNotifications(): Promise<InboxResponse> {
  return requestJson<InboxResponse>(`${API_BASE_URL}/api/notifications`, {
    headers: buildUserAuthHeaders(),
  });
}

export function markNotificationRead(
  notificationId: string,
): Promise<MarkNotificationReadResponse> {
  return requestJson<MarkNotificationReadResponse>(
    `${API_BASE_URL}/api/notifications/${encodeURIComponent(notificationId)}/read`,
    {
      method: 'PATCH',
      headers: buildUserAuthHeaders(),
    },
  );
}

export function markAllNotificationsRead(): Promise<MarkAllNotificationsReadResponse> {
  return requestJson<MarkAllNotificationsReadResponse>(
    `${API_BASE_URL}/api/notifications/read-all`,
    {
      method: 'PATCH',
      headers: buildUserAuthHeaders(),
    },
  );
}

export function updateRoomSettings(
  name: string,
  input: UpdateRoomSettingsInput,
): Promise<UpdateRoomSettingsResponse> {
  return requestJson<UpdateRoomSettingsResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}`,
    {
      method: 'PATCH',
      headers: buildUserAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(input),
    },
  );
}

export function deleteRoom(
  name: string,
  options?: { permanent?: boolean },
): Promise<DeleteRoomResponse> {
  const query = options?.permanent ? '?permanent=true' : '';
  return requestJson<DeleteRoomResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}${query}`,
    {
      method: 'DELETE',
      headers: buildUserAuthHeaders(),
    },
  );
}

export function restoreRoom(name: string): Promise<RestoreRoomResponse> {
  return requestJson<RestoreRoomResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}/restore`,
    {
      method: 'POST',
      headers: buildUserAuthHeaders(),
    },
  );
}

export function inviteRoomMember(
  name: string,
  email: string,
  role: MemberRole,
): Promise<RoomMemberItem> {
  return requestJson<RoomMemberItem>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}/members`,
    {
      method: 'POST',
      headers: buildUserAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ email, role }),
    },
  );
}

export function updateRoomMemberRole(
  name: string,
  memberId: string,
  role: MemberRole,
): Promise<RoomMemberItem> {
  return requestJson<RoomMemberItem>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}/members/${encodeURIComponent(memberId)}`,
    {
      method: 'PATCH',
      headers: buildUserAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ role }),
    },
  );
}

export function removeRoomMember(
  name: string,
  memberId: string,
): Promise<{ removed: true; memberId: string }> {
  return requestJson<{ removed: true; memberId: string }>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}/members/${encodeURIComponent(memberId)}`,
    {
      method: 'DELETE',
      headers: buildUserAuthHeaders(),
    },
  );
}

export function leaveRoom(name: string): Promise<{ left: true }> {
  return requestJson<{ left: true }>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}/leave`,
    {
      method: 'POST',
      headers: buildUserAuthHeaders(),
    },
  );
}

export function uploadRoomFiles(
  name: string,
  files: File[],
  onProgress?: (percent: number) => void,
): Promise<UploadRoomFilesResponse> {
  const formData = new FormData();
  for (const file of files) {
    formData.append('files', file);
  }
  return uploadFormWithProgress<UploadRoomFilesResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}/files`,
    formData,
    onProgress,
  );
}

export function updateRoomFile(
  name: string,
  fileId: string,
  input: { originalName?: string; description?: string },
): Promise<RoomFileItem> {
  return requestJson<RoomFileItem>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}/files/${encodeURIComponent(fileId)}`,
    {
      method: 'PATCH',
      headers: buildUserAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(input),
    },
  );
}

export function deleteRoomFile(
  name: string,
  fileId: string,
  options?: { permanent?: boolean },
): Promise<DeleteFileResponse> {
  const query = options?.permanent ? '?permanent=true' : '';
  return requestJson<DeleteFileResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}/files/${encodeURIComponent(fileId)}${query}`,
    {
      method: 'DELETE',
      headers: buildUserAuthHeaders(),
    },
  );
}

export function restoreRoomFile(
  name: string,
  fileId: string,
): Promise<RestoreFileResponse> {
  return requestJson<RestoreFileResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}/files/${encodeURIComponent(fileId)}/restore`,
    {
      method: 'POST',
      headers: buildUserAuthHeaders(),
    },
  );
}

export function getFileDownloadUrl(
  folderName: string,
  fileId: string,
  roomAccessToken?: string | null,
): Promise<DownloadUrlResponse> {
  return requestJson<DownloadUrlResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(folderName)}/files/${encodeURIComponent(fileId)}/download`,
    { headers: buildRoomHeaders(roomAccessToken) },
  );
}

export function getFilePreview(
  folderName: string,
  fileId: string,
  roomAccessToken?: string | null,
): Promise<FilePreviewResponse> {
  return requestJson<FilePreviewResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(folderName)}/files/${encodeURIComponent(fileId)}/preview`,
    { headers: buildRoomHeaders(roomAccessToken) },
  );
}

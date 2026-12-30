import { getAuthToken, type AuthUser } from './authSession';

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, '') ||
  'http://localhost:3000';

export const GOOGLE_CLIENT_ID =
  import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || '';

export type MemberRole = 'EDITOR' | 'VIEWER';
export type RoomRole = 'OWNER' | MemberRole;
export type RoomAccessType = 'owner' | 'member' | 'guest';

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

export interface DashboardRoomsResponse {
  owned: DashboardRoomSummary[];
  sharedWithMe: DashboardRoomSummary[];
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
  members: InitialMemberInput[];
  files: File[];
}

export interface CreateRoomResponse {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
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
    }
  | {
      exists: true;
      access: 'guest';
      requiresPassword: true;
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
  uploadedBy: AuthUser;
  createdAt: string;
  updatedAt: string;
}

export interface RoomDetailsResponse {
  id: string;
  name: string;
  description: string;
  isSearchable: boolean;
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
  updatedAt: string;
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

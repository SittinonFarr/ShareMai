import { getAuthToken, type AuthUser } from './authSession';

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, '') ||
  'http://localhost:3000';

export const GOOGLE_CLIENT_ID =
  import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || '';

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

export type TtlMinutes = 1 | 2 | 5 | 10;

export interface CreateFolderInput {
  name: string;
  password: string;
  ttlMinutes: TtlMinutes;
  files: File[];
}

export interface CreateFolderResponse {
  folderName: string;
  ttlMinutes: TtlMinutes;
  expiresAt: string;
  fileCount: number;
}

export interface FolderExistsResponse {
  exists: true;
  expiresAt: string;
}

export interface VerifyFolderResponse {
  accessToken: string;
  expiresAt: string;
}

export interface FolderFileItem {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface FolderFilesResponse {
  folderName: string;
  expiresAt: string;
  files: FolderFileItem[];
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
    return 'Incorrect password or expired session.';
  }
  if (status === 403) {
    return 'Access denied for this folder.';
  }
  if (status === 404) {
    return 'Folder not found or has expired.';
  }
  if (status === 409) {
    return 'A folder with this name is currently active.';
  }
  if (status === 413) {
    return 'One or more files exceed the 5 MB limit.';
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

export function loginWithGoogle(
  credential: string,
): Promise<AuthSessionResponse> {
  return requestJson<AuthSessionResponse>(`${API_BASE_URL}/api/auth/google`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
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
  return requestJson<AuthSessionResponse>(`${API_BASE_URL}/api/auth/dev-login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
}

export function getCurrentUser(
  accessToken: string,
): Promise<CurrentUserResponse> {
  return requestJson<CurrentUserResponse>(`${API_BASE_URL}/api/auth/me`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
}

function buildUserAuthHeaders(
  extra: Record<string, string> = {},
): Record<string, string> {
  const token = getAuthToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

export function checkFolderExists(name: string): Promise<FolderExistsResponse> {
  return requestJson<FolderExistsResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name.trim())}/exists`,
    {
      headers: buildUserAuthHeaders(),
    },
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
      headers: buildUserAuthHeaders({
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({ password }),
    },
  );
}

export function getFolderFiles(
  name: string,
  accessToken: string,
): Promise<FolderFilesResponse> {
  return requestJson<FolderFilesResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(name)}/files`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
}

export function getFileDownloadUrl(
  folderName: string,
  fileId: string,
  accessToken: string,
): Promise<DownloadUrlResponse> {
  return requestJson<DownloadUrlResponse>(
    `${API_BASE_URL}/api/folders/${encodeURIComponent(folderName)}/files/${encodeURIComponent(fileId)}/download`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
}

export function createFolder(
  input: CreateFolderInput,
  onProgress?: (percent: number) => void,
): Promise<CreateFolderResponse> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('name', input.name.trim());
    formData.append('password', input.password);
    formData.append('ttlMinutes', String(input.ttlMinutes));
    for (const file of input.files) {
      formData.append('files', file);
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE_URL}/api/folders`);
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
          resolve(JSON.parse(xhr.responseText) as CreateFolderResponse);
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

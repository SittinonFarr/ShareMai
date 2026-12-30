export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface StoredAuthSession {
  accessToken: string;
  user: AuthUser;
}

const AUTH_SESSION_KEY = 'sharemai:auth-session';

export function saveAuthSession(session: StoredAuthSession): void {
  try {
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage errors in restricted browsing contexts
  }
}

export function getAuthSession(): StoredAuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<StoredAuthSession>;
    if (
      typeof parsed.accessToken !== 'string' ||
      !parsed.accessToken ||
      !parsed.user ||
      typeof parsed.user.id !== 'string' ||
      typeof parsed.user.email !== 'string' ||
      typeof parsed.user.displayName !== 'string'
    ) {
      return null;
    }
    return {
      accessToken: parsed.accessToken,
      user: {
        id: parsed.user.id,
        email: parsed.user.email,
        displayName: parsed.user.displayName,
        avatarUrl:
          typeof parsed.user.avatarUrl === 'string'
            ? parsed.user.avatarUrl
            : null,
      },
    };
  } catch {
    return null;
  }
}

export function getAuthToken(): string | null {
  return getAuthSession()?.accessToken ?? null;
}

export function clearAuthSession(): void {
  try {
    localStorage.removeItem(AUTH_SESSION_KEY);
  } catch {
    // Ignore storage errors in restricted browsing contexts
  }
}

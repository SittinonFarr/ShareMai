import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  ApiError,
  getCurrentUser,
  loginWithDevAccount,
  loginWithGoogle,
} from '../services/api';
import {
  clearAuthSession,
  getAuthSession,
  saveAuthSession,
  type AuthUser,
} from '../services/authSession';
import { clearAllFolderTokens } from '../services/folderSession';

export interface AuthContextValue {
  user: AuthUser | null;
  accessToken: string | null;
  loading: boolean;
  signInWithGoogle: (credential: string) => Promise<AuthUser>;
  signInWithDev: (email: string, displayName?: string) => Promise<AuthUser>;
  signOut: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const initialSession = getAuthSession();
  const [user, setUser] = useState<AuthUser | null>(initialSession?.user ?? null);
  const [accessToken, setAccessToken] = useState<string | null>(
    initialSession?.accessToken ?? null,
  );
  const [loading, setLoading] = useState<boolean>(Boolean(initialSession));

  useEffect(() => {
    const stored = getAuthSession();
    if (!stored) {
      setLoading(false);
      return;
    }

    let active = true;
    getCurrentUser(stored.accessToken)
      .then((res) => {
        if (!active) {
          return;
        }
        const refreshed = {
          accessToken: stored.accessToken,
          user: res.user,
        };
        saveAuthSession(refreshed);
        setUser(res.user);
        setAccessToken(stored.accessToken);
      })
      .catch((err) => {
        if (!active) {
          return;
        }
        if (err instanceof ApiError && err.status === 401) {
          clearAuthSession();
          clearAllFolderTokens();
          setUser(null);
          setAccessToken(null);
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const signInWithGoogle = useCallback(
    async (credential: string): Promise<AuthUser> => {
      const session = await loginWithGoogle(credential);
      saveAuthSession(session);
      setUser(session.user);
      setAccessToken(session.accessToken);
      return session.user;
    },
    [],
  );

  const signInWithDev = useCallback(
    async (email: string, displayName?: string): Promise<AuthUser> => {
      const session = await loginWithDevAccount(email, displayName);
      saveAuthSession(session);
      setUser(session.user);
      setAccessToken(session.accessToken);
      return session.user;
    },
    [],
  );

  const signOut = useCallback(() => {
    clearAuthSession();
    clearAllFolderTokens();
    window.google?.accounts?.id?.disableAutoSelect?.();
    setUser(null);
    setAccessToken(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        accessToken,
        loading,
        signInWithGoogle,
        signInWithDev,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

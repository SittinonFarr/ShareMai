import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ShareMaiLogo } from '../components/ShareMaiLogo';
import { WindmillLandscape } from '../components/WindmillLandscape';
import { useAuth } from '../context/AuthContext';
import { GOOGLE_CLIENT_ID } from '../services/api';
import { sanitizeRedirectPath } from '../utils/authRedirect';

interface LoginLocationState {
  from?: string;
}

const DEV_ACCOUNTS = [
  { email: 'alice@sharemai.local', displayName: 'Alice' },
  { email: 'bob@sharemai.local', displayName: 'Bob' },
  { email: 'charlie@sharemai.local', displayName: 'Charlie' },
];

const GSI_SCRIPT_ID = 'google-identity-services';

function loadGoogleIdentityScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) {
      resolve();
      return;
    }

    const existing = document.getElementById(
      GSI_SCRIPT_ID,
    ) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error('Failed to load Google Sign-In script.')),
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.id = GSI_SCRIPT_ID;
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () =>
      reject(new Error('Failed to load Google Sign-In script.'));
    document.head.appendChild(script);
  });
}

export function LoginPage() {
  const { user, loading, signInWithGoogle, signInWithDev } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const googleButtonRef = useRef<HTMLDivElement | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customEmail, setCustomEmail] = useState('');
  const [customName, setCustomName] = useState('');

  const state = (location.state ?? null) as LoginLocationState | null;
  const redirectParam = new URLSearchParams(location.search).get('redirect');
  const redirectTarget = sanitizeRedirectPath(redirectParam ?? state?.from);

  const handleGoogleCredential = useCallback(
    async (credential: string) => {
      setError(null);
      setSubmitting(true);
      try {
        await signInWithGoogle(credential);
        navigate(redirectTarget, { replace: true });
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Google sign-in failed.',
        );
      } finally {
        setSubmitting(false);
      }
    },
    [navigate, redirectTarget, signInWithGoogle],
  );

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID || loading || user) {
      return;
    }

    let cancelled = false;
    loadGoogleIdentityScript()
      .then(() => {
        if (cancelled || !googleButtonRef.current || !window.google?.accounts?.id) {
          return;
        }
        googleButtonRef.current.innerHTML = '';
        window.google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: (response) => {
            if (response.credential) {
              void handleGoogleCredential(response.credential);
            } else {
              setError('Google did not return an ID token. Please try again.');
            }
          },
        });
        window.google.accounts.id.renderButton(googleButtonRef.current, {
          theme: 'outline',
          size: 'large',
          shape: 'pill',
          text: 'continue_with',
          width: 300,
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Unable to initialize Google Sign-In.',
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [handleGoogleCredential, loading, user]);

  if (loading) {
    return (
      <div className="app-shell">
        <WindmillLandscape />
        <main className="main-content login-main">
          <section className="card login-card">
            <p className="card-subtitle">Checking your session...</p>
          </section>
        </main>
      </div>
    );
  }

  if (user) {
    return <Navigate to={redirectTarget} replace />;
  }

  const handleDevQuickLogin = async (email: string, displayName?: string) => {
    setError(null);
    setSubmitting(true);
    try {
      await signInWithDev(email, displayName);
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dev login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCustomDevSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedEmail = customEmail.trim();
    if (!trimmedEmail) {
      setError('Please enter a local development email address.');
      return;
    }
    await handleDevQuickLogin(trimmedEmail, customName.trim() || undefined);
  };

  return (
    <div className="app-shell">
      <WindmillLandscape />

      <main className="main-content login-main">
        <section className="card login-card" aria-labelledby="login-heading">
          <div className="login-brand">
            <ShareMaiLogo className="brand-logo" size={34} />
            <span className="brand-name">ShareMai</span>
          </div>

          <h1 id="login-heading" className="card-title login-title">
            Sign in to ShareMai
          </h1>
          <p className="card-subtitle login-subtitle">
            Sign in with your Google account to create and collaborate in
            ShareMai workspaces.
          </p>

          {redirectTarget !== '/' && (
            <div className="banner banner-info login-notice" role="status">
              Sign in to continue to <code>{redirectTarget}</code>
            </div>
          )}

          {error && (
            <div className="banner banner-error" role="alert">
              {error}
            </div>
          )}

          {GOOGLE_CLIENT_ID ? (
            <div className="google-signin-slot">
              <div ref={googleButtonRef} aria-label="Sign in with Google" />
            </div>
          ) : (
            <div className="banner banner-info" role="status">
              {import.meta.env.DEV
                ? 'Google OAuth Client ID is not set locally. Use the offline Dev Login switcher below.'
                : 'Google OAuth is not configured for this deployment.'}
            </div>
          )}

          {import.meta.env.DEV && (
            <div className="dev-login-section">
              <div className="dev-login-divider">
                <span>Local Dev Login (Offline)</span>
              </div>

              <div className="dev-account-grid">
                {DEV_ACCOUNTS.map((account) => (
                  <button
                    key={account.email}
                    type="button"
                    className="btn-secondary dev-account-btn"
                    disabled={submitting}
                    onClick={() =>
                      void handleDevQuickLogin(
                        account.email,
                        account.displayName,
                      )
                    }
                  >
                    <span className="dev-account-name">
                      {account.displayName}
                    </span>
                    <span className="dev-account-email">{account.email}</span>
                  </button>
                ))}
              </div>

              <form
                className="dev-custom-form"
                onSubmit={(e) => void handleCustomDevSubmit(e)}
              >
                <div className="dev-custom-inputs">
                  <input
                    type="email"
                    className="input"
                    placeholder="custom@sharemai.local"
                    value={customEmail}
                    onChange={(e) => setCustomEmail(e.target.value)}
                    disabled={submitting}
                    aria-label="Custom dev email"
                  />
                  <input
                    type="text"
                    className="input"
                    placeholder="Display name (optional)"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    disabled={submitting}
                    aria-label="Custom dev display name"
                  />
                </div>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={submitting}
                >
                  {submitting ? 'Signing in...' : 'Continue with Dev Account'}
                </button>
              </form>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

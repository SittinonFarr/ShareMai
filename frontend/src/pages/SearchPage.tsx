import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CountdownTimer } from '../components/CountdownTimer';
import {
  ApiError,
  checkFolderExists,
  verifyFolderPassword,
} from '../services/api';
import { saveFolderToken } from '../services/folderSession';

interface SearchLocationState {
  notice?: string;
  folderName?: string;
}

interface MatchedFolder {
  name: string;
  expiresAt: string;
}

export function SearchPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const locationState = (location.state ?? null) as SearchLocationState | null;

  const [folderName, setFolderName] = useState(
    locationState?.folderName ?? '',
  );
  const [notice, setNotice] = useState<string | null>(
    locationState?.notice ?? null,
  );
  const [matchedFolder, setMatchedFolder] = useState<MatchedFolder | null>(
    null,
  );
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (locationState?.notice) {
      setNotice(locationState.notice);
    }
    if (typeof locationState?.folderName === 'string') {
      setFolderName(locationState.folderName);
    }
  }, [locationState?.notice, locationState?.folderName]);

  const resetMatchedFolder = useCallback(() => {
    setMatchedFolder(null);
    setPassword('');
    setShowPassword(false);
  }, []);

  const handleMatchedExpire = useCallback(() => {
    resetMatchedFolder();
    setError('This folder has expired.');
  }, [resetMatchedFolder]);

  const handleSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = folderName.trim();
    if (!trimmed) {
      setError('Please enter an exact folder name.');
      return;
    }

    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await checkFolderExists(trimmed);
      setMatchedFolder({ name: trimmed, expiresAt: res.expiresAt });
      setPassword('');
      setShowPassword(false);
    } catch (err) {
      resetMatchedFolder();
      setError(
        err instanceof Error ? err.message : 'Failed to look up folder.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleUnlock = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!matchedFolder) {
      return;
    }
    if (!password) {
      setError('Please enter the folder password.');
      return;
    }

    setError(null);
    setLoading(true);
    try {
      const res = await verifyFolderPassword(matchedFolder.name, password);
      saveFolderToken(matchedFolder.name, res.accessToken);
      navigate(`/folder/${encodeURIComponent(matchedFolder.name)}`);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setError('Incorrect password. Please try again.');
        } else if (err.status === 404) {
          resetMatchedFolder();
          setError('This folder has expired and can no longer be unlocked.');
        } else if (err.status === 429) {
          setError(
            'Too many password attempts. Please wait a minute and try again.',
          );
        } else {
          setError(err.message);
        }
      } else {
        setError(
          err instanceof Error ? err.message : 'Failed to unlock folder.',
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleChangeFolder = () => {
    resetMatchedFolder();
    setError(null);
  };

  return (
    <section className="card">
      <h1>Open a folder</h1>
      <p className="muted">
        Enter the exact folder name and password before the timer ends.
      </p>

      {notice && (
        <div className="alert info" role="status">
          {notice}
        </div>
      )}

      {!matchedFolder ? (
        <form className="upload-form" onSubmit={handleSearch} noValidate>
          <div className="form-field">
            <label htmlFor="search-folder-name">Folder name</label>
            <input
              id="search-folder-name"
              type="text"
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              autoComplete="off"
              disabled={loading}
              required
            />
          </div>

          {error && (
            <div className="alert error" role="alert">
              {error}
            </div>
          )}

          <div className="form-actions">
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? 'Searching...' : 'Find folder'}
            </button>
          </div>
        </form>
      ) : (
        <form className="upload-form" onSubmit={handleUnlock} noValidate>
          <div className="summary-box">
            <div className="summary-row">
              <span className="summary-label">Folder found</span>
              <code className="summary-value">{matchedFolder.name}</code>
            </div>
            <div className="summary-row">
              <span className="summary-label">Expires in</span>
              <CountdownTimer
                expiresAt={matchedFolder.expiresAt}
                onExpire={handleMatchedExpire}
              />
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="unlock-folder-password">Password</label>
            <div className="password-input-group">
              <input
                id="unlock-folder-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                disabled={loading}
                autoFocus
                required
              />
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowPassword((prev) => !prev)}
                disabled={loading}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          {error && (
            <div className="alert error" role="alert">
              {error}
            </div>
          )}

          <div className="form-actions">
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? 'Unlocking...' : 'Unlock folder'}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={handleChangeFolder}
              disabled={loading}
            >
              Change folder
            </button>
          </div>
        </form>
      )}

      <p className="card-footer-note">
        Sending files instead?{' '}
        <Link to="/upload" className="text-link">
          Upload files
        </Link>
      </p>
    </section>
  );
}

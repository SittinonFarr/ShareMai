import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { PrivacyBanner } from '../components/PrivacyBanner';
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
  const [matchedRoomName, setMatchedRoomName] = useState<string | null>(null);
  const [matchedRoomTrackActivity, setMatchedRoomTrackActivity] =
    useState(false);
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

  const resetMatchedRoom = useCallback(() => {
    setMatchedRoomName(null);
    setMatchedRoomTrackActivity(false);
    setPassword('');
    setShowPassword(false);
  }, []);

  const handleSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = folderName.trim();
    if (!trimmed) {
      setError('Please enter an exact room name.');
      return;
    }

    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await checkFolderExists(trimmed);
      if (!res.requiresPassword) {
        // Owner or invited member: enter directly without a password
        navigate(`/folder/${encodeURIComponent(trimmed)}`);
        return;
      }
      setMatchedRoomName(trimmed);
      setMatchedRoomTrackActivity(res.trackActivity);
      setPassword('');
      setShowPassword(false);
    } catch (err) {
      resetMatchedRoom();
      if (err instanceof ApiError && err.status === 404) {
        setError('Room not found or is private.');
      } else {
        setError(
          err instanceof Error ? err.message : 'Failed to look up room.',
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleUnlock = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!matchedRoomName) {
      return;
    }
    if (!password) {
      setError('Please enter the Guest Password.');
      return;
    }

    setError(null);
    setLoading(true);
    try {
      const res = await verifyFolderPassword(matchedRoomName, password);
      saveFolderToken(matchedRoomName, res.roomAccessToken);
      navigate(`/folder/${encodeURIComponent(matchedRoomName)}`);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setError('Incorrect guest password. Please try again.');
        } else if (err.status === 404) {
          resetMatchedRoom();
          setError('This room is no longer searchable or does not exist.');
        } else if (err.status === 429) {
          setError(
            'Too many password attempts. Please wait a minute and try again.',
          );
        } else {
          setError(err.message);
        }
      } else {
        setError(
          err instanceof Error ? err.message : 'Failed to unlock room.',
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleChangeRoom = () => {
    resetMatchedRoom();
    setError(null);
  };

  return (
    <section className="sm-search-shell">
      <h1 className="sm-greeting-title" style={{ marginBottom: '0.4rem' }}>
        Find a <strong>room</strong>
      </h1>
      <p className="muted">
        Enter an exact room name. Invited rooms open directly; searchable rooms
        unlock as <strong>VIEWER</strong> with the Guest Password.
      </p>

      {notice && (
        <div className="alert info" role="status">
          {notice}
        </div>
      )}

      {!matchedRoomName ? (
        <form className="upload-form" onSubmit={handleSearch} noValidate>
          <div className="form-field">
            <label htmlFor="search-folder-name">Room name</label>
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
              {loading ? 'Searching...' : 'Find room'}
            </button>
            <Link to="/" className="text-link">
              Back to Dashboard
            </Link>
          </div>
        </form>
      ) : (
        <form className="upload-form" onSubmit={handleUnlock} noValidate>
          <div className="summary-box">
            <div className="summary-row">
              <span className="summary-label">Searchable room found</span>
              <code className="summary-value">{matchedRoomName}</code>
            </div>
            <div className="summary-row">
              <span className="summary-label">Guest access role</span>
              <span className="role-badge role-viewer">VIEWER</span>
            </div>
          </div>

          {matchedRoomTrackActivity && <PrivacyBanner variant="pre-unlock" />}

          <div className="form-field">
            <label htmlFor="unlock-folder-password">Guest Password</label>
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
              {loading ? 'Unlocking...' : 'Unlock as Viewer'}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={handleChangeRoom}
              disabled={loading}
            >
              Change room
            </button>
          </div>
        </form>
      )}

      <p className="card-footer-note">
        Want to start a new workspace?{' '}
        <Link to="/create" className="text-link">
          Create a room
        </Link>
      </p>
    </section>
  );
}

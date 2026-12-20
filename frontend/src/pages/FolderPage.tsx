import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CountdownTimer } from '../components/CountdownTimer';
import { formatBytes } from '../components/FileDropzone';
import {
  ApiError,
  getFolderFiles,
  type FolderFilesResponse,
} from '../services/api';
import { clearFolderToken, getFolderToken } from '../services/folderSession';

export function FolderPage() {
  const { name } = useParams<{ name: string }>();
  const navigate = useNavigate();

  const [folder, setFolder] = useState<FolderFilesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);

  const handleExpire = useCallback(() => {
    setExpired(true);
    if (name) {
      clearFolderToken(name);
    }
  }, [name]);

  useEffect(() => {
    const token = name ? getFolderToken(name) : null;
    if (!name || !token) {
      navigate('/search', {
        replace: true,
        state: {
          notice: 'Please unlock this folder with its password first.',
          folderName: name ?? '',
        },
      });
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setExpired(false);

    getFolderFiles(name, token)
      .then((data) => {
        if (!cancelled) {
          setFolder(data);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        if (
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403 || err.status === 404)
        ) {
          clearFolderToken(name);
          const notice =
            err.status === 404
              ? 'This folder was not found or has expired.'
              : 'Your access session is invalid or has expired. Please unlock the folder again.';
          navigate('/search', {
            replace: true,
            state: { notice, folderName: name },
          });
          return;
        }
        setError(
          err instanceof Error ? err.message : 'Failed to load folder contents.',
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [name, navigate, reloadCount]);

  const handleLockAndLeave = () => {
    if (name) {
      clearFolderToken(name);
    }
    navigate('/search');
  };

  if (loading) {
    return (
      <section className="card">
        <h1>Folder: {name}</h1>
        <p className="muted">Loading folder contents...</p>
      </section>
    );
  }

  if (error || !folder) {
    return (
      <section className="card">
        <h1>Folder: {name}</h1>
        <div className="alert error" role="alert">
          {error ?? 'Unable to load folder contents.'}
        </div>
        <div className="form-actions" style={{ marginTop: '1.25rem' }}>
          <button
            type="button"
            className="btn-primary"
            onClick={() => setReloadCount((prev) => prev + 1)}
          >
            Retry
          </button>
          <Link to="/search" className="btn-secondary">
            Back to search
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="card">
      <div className="folder-header">
        <div>
          <h1>{folder.folderName}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {folder.files.length}{' '}
            {folder.files.length === 1 ? 'file' : 'files'} available
          </p>
        </div>
        <div className="folder-timer">
          <span className="summary-label">Expires In</span>
          <CountdownTimer
            expiresAt={folder.expiresAt}
            onExpire={handleExpire}
          />
        </div>
      </div>

      {expired && (
        <div className="alert error" role="alert">
          This folder has expired and is now locked. Its access token has been
          cleared.
        </div>
      )}

      <ul
        className={`file-list${expired ? ' folder-locked' : ''}`}
        aria-disabled={expired}
      >
        {folder.files.map((file) => (
          <li key={file.id} className="file-item">
            <div className="file-meta">
              <span className="file-name">{file.originalName}</span>
              <span className="file-size">{formatBytes(file.sizeBytes)}</span>
              <span className="file-mime">{file.mimeType}</span>
            </div>
          </li>
        ))}
      </ul>

      <div className="form-actions" style={{ marginTop: '1.5rem' }}>
        {expired ? (
          <>
            <Link to="/search" className="btn-primary">
              Search another folder
            </Link>
            <Link to="/upload" className="btn-secondary">
              Create a new folder
            </Link>
          </>
        ) : (
          <button
            type="button"
            className="btn-secondary"
            onClick={handleLockAndLeave}
          >
            Lock &amp; Back to Search
          </button>
        )}
      </div>
    </section>
  );
}

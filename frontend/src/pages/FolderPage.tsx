import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CountdownTimer } from '../components/CountdownTimer';
import { formatBytes } from '../components/FileDropzone';
import {
  ApiError,
  getFileDownloadUrl,
  getFolderFiles,
  type FolderFileItem,
  type FolderFilesResponse,
} from '../services/api';
import { clearFolderToken, getFolderToken } from '../services/folderSession';

export interface FolderPageProps {
  folderName?: string;
  isLeaving?: boolean;
}

export function FolderPage({
  folderName: folderNameProp,
  isLeaving = false,
}: FolderPageProps = {}) {
  const params = useParams<{ name: string }>();
  const name = folderNameProp ?? params.name;
  const navigate = useNavigate();

  const [folder, setFolder] = useState<FolderFilesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [downloadingFileIds, setDownloadingFileIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const redirectToSearch = useCallback(
    (notice: string) => {
      if (name) {
        clearFolderToken(name);
      }
      navigate('/search', {
        replace: true,
        state: { notice, folderName: name ?? '' },
      });
    },
    [name, navigate],
  );

  const handleAuthOrNotFound = useCallback(
    (err: unknown, notFoundNotice: string): boolean => {
      if (
        err instanceof ApiError &&
        (err.status === 401 || err.status === 403 || err.status === 404)
      ) {
        redirectToSearch(
          err.status === 404
            ? notFoundNotice
            : 'Your access session is invalid or has expired. Please unlock the folder again.',
        );
        return true;
      }
      return false;
    },
    [redirectToSearch],
  );

  const handleExpire = useCallback(() => {
    setExpired(true);
    setDownloadError(null);
    if (name) {
      clearFolderToken(name);
    }
  }, [name]);

  useEffect(() => {
    if (isLeaving) {
      return;
    }

    const token = name ? getFolderToken(name) : null;
    if (!name || !token) {
      redirectToSearch('Please unlock this folder with its password first.');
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
          handleAuthOrNotFound(
            err,
            'This folder was not found or has expired.',
          )
        ) {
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
  }, [name, isLeaving, reloadCount, redirectToSearch, handleAuthOrNotFound]);

  const handleLockAndLeave = () => {
    if (name) {
      clearFolderToken(name);
    }
    navigate('/search');
  };

  const handleDownload = async (file: FolderFileItem) => {
    if (expired || !name) {
      return;
    }

    const token = getFolderToken(name);
    if (!token) {
      redirectToSearch('Please unlock this folder with its password first.');
      return;
    }

    setDownloadingFileIds((prev) => new Set(prev).add(file.id));
    setDownloadError(null);
    try {
      const { downloadUrl } = await getFileDownloadUrl(name, file.id, token);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = file.originalName;
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err: unknown) {
      if (
        handleAuthOrNotFound(
          err,
          'This folder or file was not found or has expired.',
        )
      ) {
        return;
      }
      setDownloadError(
        err instanceof Error ? err.message : 'Failed to start file download.',
      );
    } finally {
      setDownloadingFileIds((prev) => {
        const next = new Set(prev);
        next.delete(file.id);
        return next;
      });
    }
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
          <span className="summary-label">Expires in</span>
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

      {!expired && downloadError && (
        <div className="alert error" role="alert">
          {downloadError}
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
            <button
              type="button"
              className="btn-secondary btn-download"
              disabled={expired || downloadingFileIds.has(file.id)}
              onClick={() => handleDownload(file)}
            >
              {downloadingFileIds.has(file.id) ? 'Preparing...' : 'Download'}
            </button>
          </li>
        ))}
      </ul>

      <div className="form-actions" style={{ marginTop: '1.5rem' }}>
        {expired ? (
          <>
            <Link to="/search" className="btn-primary">
              Find another folder
            </Link>
            <Link to="/upload" className="btn-secondary">
              Send new files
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

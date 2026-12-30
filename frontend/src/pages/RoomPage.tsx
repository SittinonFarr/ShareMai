import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  FileDropzone,
  MAX_FILES_PER_UPLOAD,
  MAX_FILE_SIZE_BYTES,
  formatBytes,
} from '../components/FileDropzone';
import { MembersPanel } from '../components/MembersPanel';
import { StorageUsageBar } from '../components/StorageUsageBar';
import {
  ApiError,
  getFileDownloadUrl,
  getRoomDetails,
  updateRoomFile,
  updateRoomSettings,
  uploadRoomFiles,
  type RoomDetailsResponse,
  type RoomFileItem,
} from '../services/api';
import { clearFolderToken, getFolderToken } from '../services/folderSession';
import {
  MAX_MULTIPART_PAYLOAD_BYTES,
  formatTimestamp,
} from '../utils/storageQuota';

export interface RoomPageProps {
  folderName?: string;
  isLeaving?: boolean;
}

export function RoomPage({
  folderName: folderNameProp,
  isLeaving = false,
}: RoomPageProps = {}) {
  const params = useParams<{ name: string }>();
  const name = folderNameProp ?? params.name;
  const navigate = useNavigate();

  const [room, setRoom] = useState<RoomDetailsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [copiedName, setCopiedName] = useState(false);

  // Upload state (OWNER / EDITOR)
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  // File edit state (OWNER / EDITOR)
  const [editingFileId, setEditingFileId] = useState<string | null>(null);
  const [editFileName, setEditFileName] = useState('');
  const [editFileDesc, setEditFileDesc] = useState('');
  const [savingFile, setSavingFile] = useState(false);
  const [fileActionError, setFileActionError] = useState<string | null>(null);

  // Download state (all roles)
  const [downloadingFileIds, setDownloadingFileIds] = useState<Set<string>>(
    () => new Set(),
  );

  // Room settings state (OWNER only)
  const [settingsDesc, setSettingsDesc] = useState('');
  const [settingsSearchable, setSettingsSearchable] = useState(false);
  const [settingsPassword, setSettingsPassword] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);

  const syncSettingsFromRoom = useCallback((nextRoom: RoomDetailsResponse) => {
    setSettingsDesc(nextRoom.description);
    setSettingsSearchable(nextRoom.isSearchable);
    setSettingsPassword('');
  }, []);

  const redirectToSearchUnlock = useCallback(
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

  const loadRoom = useCallback(
    async (silent = false) => {
      if (!name) {
        setNotFound(true);
        setLoading(false);
        return;
      }

      if (!silent) {
        setLoading(true);
      }
      setError(null);
      setNotFound(false);

      const guestToken = getFolderToken(name);
      try {
        const data = await getRoomDetails(name, guestToken);
        setRoom(data);
        syncSettingsFromRoom(data);
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.status === 403) {
            redirectToSearchUnlock(
              'This searchable room requires its Guest Password to enter.',
            );
            return;
          }
          if (err.status === 404) {
            setNotFound(true);
            setRoom(null);
            return;
          }
        }
        setError(
          err instanceof Error ? err.message : 'Failed to load room details.',
        );
      } finally {
        setLoading(false);
      }
    },
    [name, redirectToSearchUnlock, syncSettingsFromRoom],
  );

  useEffect(() => {
    if (isLeaving) {
      return;
    }
    void loadRoom(false);
  }, [isLeaving, loadRoom]);

  const handleCopyRoomName = async () => {
    if (!room) {
      return;
    }
    try {
      await navigator.clipboard.writeText(room.name);
      setCopiedName(true);
      window.setTimeout(() => setCopiedName(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleUploadSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!room) {
      return;
    }

    if (pendingFiles.length < 1 || pendingFiles.length > MAX_FILES_PER_UPLOAD) {
      setUploadError(`Select between 1 and ${MAX_FILES_PER_UPLOAD} files.`);
      return;
    }
    const emptyFile = pendingFiles.find((file) => file.size === 0);
    if (emptyFile) {
      setUploadError(`File "${emptyFile.name}" is empty (0 bytes).`);
      return;
    }
    const oversizeFile = pendingFiles.find(
      (file) => file.size > MAX_FILE_SIZE_BYTES,
    );
    if (oversizeFile) {
      setUploadError(
        `File "${oversizeFile.name}" exceeds the 10 MB per-file limit.`,
      );
      return;
    }

    const incomingBytes = pendingFiles.reduce((sum, f) => sum + f.size, 0);
    if (incomingBytes > MAX_MULTIPART_PAYLOAD_BYTES) {
      setUploadError(
        `Selected files total ${formatBytes(incomingBytes)}, exceeding the 30 MB per-request limit.`,
      );
      return;
    }

    const remainingSlots = Math.max(0, room.maxFileCount - room.fileCount);
    if (pendingFiles.length > remainingSlots) {
      setUploadError(
        `Room file limit exceeded: ${remainingSlots} file slot(s) remaining out of ${room.maxFileCount}.`,
      );
      return;
    }

    const remainingBytes = Math.max(
      0,
      room.maxStorageBytes - room.usedStorageBytes,
    );
    if (incomingBytes > remainingBytes) {
      setUploadError(
        `Upload (${formatBytes(incomingBytes)}) exceeds remaining room storage quota (${formatBytes(remainingBytes)} free of ${formatBytes(room.maxStorageBytes)}).`,
      );
      return;
    }

    setUploading(true);
    setUploadProgress(0);
    setUploadError(null);
    setUploadNotice(null);

    try {
      const res = await uploadRoomFiles(room.name, pendingFiles, (percent) =>
        setUploadProgress(percent),
      );
      setPendingFiles([]);
      setUploadNotice(
        `Uploaded ${res.files.length} ${res.files.length === 1 ? 'file' : 'files'}.`,
      );
      await loadRoom(true);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Failed to upload files.',
      );
    } finally {
      setUploading(false);
    }
  };

  const startEditFile = (file: RoomFileItem) => {
    setEditingFileId(file.id);
    setEditFileName(file.originalName);
    setEditFileDesc(file.description);
    setFileActionError(null);
  };

  const cancelEditFile = () => {
    setEditingFileId(null);
    setEditFileName('');
    setEditFileDesc('');
    setFileActionError(null);
  };

  const handleSaveFileEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!room || !editingFileId) {
      return;
    }
    const trimmedName = editFileName.trim();
    if (!trimmedName) {
      setFileActionError('File name cannot be empty.');
      return;
    }

    setSavingFile(true);
    setFileActionError(null);
    try {
      const updated = await updateRoomFile(room.name, editingFileId, {
        originalName: trimmedName,
        description: editFileDesc.trim(),
      });
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              files: prev.files.map((item) =>
                item.id === updated.id ? updated : item,
              ),
            }
          : prev,
      );
      cancelEditFile();
    } catch (err) {
      setFileActionError(
        err instanceof Error ? err.message : 'Failed to update file.',
      );
    } finally {
      setSavingFile(false);
    }
  };

  const handleDownload = async (file: RoomFileItem) => {
    if (!room) {
      return;
    }
    setDownloadingFileIds((prev) => new Set(prev).add(file.id));
    setFileActionError(null);
    try {
      const guestToken = getFolderToken(room.name);
      const { downloadUrl } = await getFileDownloadUrl(
        room.name,
        file.id,
        guestToken,
      );
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = file.originalName;
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        redirectToSearchUnlock(
          'Your guest room session expired. Please unlock the room again.',
        );
        return;
      }
      setFileActionError(
        err instanceof Error ? err.message : 'Failed to start download.',
      );
    } finally {
      setDownloadingFileIds((prev) => {
        const next = new Set(prev);
        next.delete(file.id);
        return next;
      });
    }
  };

  const handleSaveSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!room) {
      return;
    }
    if (
      settingsSearchable &&
      !room.isSearchable &&
      settingsPassword.length < 4
    ) {
      setSettingsError(
        'Enabling Searchable access requires a Guest Password of at least 4 characters.',
      );
      return;
    }
    if (
      settingsSearchable &&
      settingsPassword.length > 0 &&
      settingsPassword.length < 4
    ) {
      setSettingsError('Guest Password must be at least 4 characters.');
      return;
    }

    setSavingSettings(true);
    setSettingsError(null);
    setSettingsNotice(null);
    try {
      const payload: {
        description: string;
        isSearchable: boolean;
        password?: string;
      } = {
        description: settingsDesc.trim(),
        isSearchable: settingsSearchable,
      };
      if (settingsSearchable && settingsPassword.length >= 4) {
        payload.password = settingsPassword;
      }
      await updateRoomSettings(room.name, payload);
      setSettingsPassword('');
      setSettingsNotice('Room settings updated.');
      await loadRoom(true);
    } catch (err) {
      setSettingsError(
        err instanceof Error ? err.message : 'Failed to save room settings.',
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleLockGuestSession = () => {
    if (name) {
      clearFolderToken(name);
    }
    navigate('/search');
  };

  if (loading) {
    return (
      <section className="card card-wide">
        <h1>Room: {name}</h1>
        <p className="muted">Loading workspace...</p>
      </section>
    );
  }

  if (notFound) {
    return (
      <section className="card">
        <h1>Room not found</h1>
        <p className="muted">
          The room <code>{name}</code> does not exist or is private to invited
          members.
        </p>
        <div className="form-actions">
          <Link to="/" className="btn-primary">
            Back to Dashboard
          </Link>
          <Link to="/search" className="btn-secondary">
            Search rooms
          </Link>
        </div>
      </section>
    );
  }

  if (error || !room) {
    return (
      <section className="card">
        <h1>Room: {name}</h1>
        <div className="alert error" role="alert">
          {error ?? 'Unable to load workspace.'}
        </div>
        <div className="form-actions" style={{ marginTop: '1.25rem' }}>
          <button
            type="button"
            className="btn-primary"
            onClick={() => void loadRoom(false)}
          >
            Retry
          </button>
          <Link to="/" className="btn-secondary">
            Back to Dashboard
          </Link>
        </div>
      </section>
    );
  }

  const isOwner = room.role === 'OWNER';
  const canEditFiles = room.role === 'OWNER' || room.role === 'EDITOR';

  return (
    <section className="card card-wide room-workspace">
      <div className="room-header">
        <div className="room-header-main">
          <div className="room-title-row">
            <h1>{room.name}</h1>
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={handleCopyRoomName}
            >
              {copiedName ? 'Copied' : 'Copy name'}
            </button>
          </div>
          <div className="badge-row">
            <span className={`role-badge role-${room.role.toLowerCase()}`}>
              {room.role}
              {room.accessType === 'guest' ? ' (Guest)' : ''}
            </span>
            <span
              className={`visibility-badge ${room.isSearchable ? 'searchable' : 'private'}`}
            >
              {room.isSearchable ? 'Searchable' : 'Private'}
            </span>
          </div>
          {room.description && (
            <p className="room-description">{room.description}</p>
          )}
          <p className="room-byline">
            Created by <strong>{room.owner.displayName}</strong> (
            {room.owner.email}) on {formatTimestamp(room.createdAt)}
          </p>
        </div>
      </div>

      <StorageUsageBar
        usedStorageBytes={room.usedStorageBytes}
        maxStorageBytes={room.maxStorageBytes}
        fileCount={room.fileCount}
        maxFileCount={room.maxFileCount}
      />

      {canEditFiles && (
        <div className="workspace-section">
          <h2>Upload files</h2>
          <form className="upload-form" onSubmit={handleUploadSubmit} noValidate>
            <FileDropzone
              files={pendingFiles}
              onChange={setPendingFiles}
              disabled={uploading}
            />

            {uploadError && (
              <div className="alert error" role="alert">
                {uploadError}
              </div>
            )}
            {uploadNotice && (
              <div className="alert info" role="status">
                {uploadNotice}
              </div>
            )}

            {uploading && (
              <div className="progress-wrapper" aria-live="polite">
                <div className="progress-bar">
                  <div
                    className="progress-fill"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
                <span className="progress-label">
                  Uploading... {uploadProgress}%
                </span>
              </div>
            )}

            <div className="form-actions">
              <button
                type="submit"
                className="btn-primary btn-compact"
                disabled={uploading || pendingFiles.length === 0}
              >
                {uploading ? 'Uploading...' : 'Upload to room'}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="workspace-section">
        <h2>Files ({room.files.length})</h2>

        {fileActionError && (
          <div className="alert error" role="alert">
            {fileActionError}
          </div>
        )}

        {room.files.length === 0 ? (
          <div className="empty-state">
            <p className="muted">
              This room has no files yet.
              {canEditFiles
                ? ' Use the uploader above to add files.'
                : ' Files uploaded by the Owner or Editors will appear here.'}
            </p>
          </div>
        ) : (
          <ul className="file-list">
            {room.files.map((file) => {
              const isEditing = editingFileId === file.id;
              return (
                <li key={file.id} className="file-item room-file-item">
                  {isEditing ? (
                    <form
                      className="file-edit-form"
                      onSubmit={handleSaveFileEdit}
                    >
                      <div className="file-edit-inputs">
                        <input
                          type="text"
                          value={editFileName}
                          onChange={(e) => setEditFileName(e.target.value)}
                          maxLength={255}
                          disabled={savingFile}
                          aria-label="File name"
                          required
                        />
                        <input
                          type="text"
                          value={editFileDesc}
                          onChange={(e) => setEditFileDesc(e.target.value)}
                          maxLength={500}
                          placeholder="Optional file description"
                          disabled={savingFile}
                          aria-label="File description"
                        />
                      </div>
                      <div className="file-item-actions">
                        <button
                          type="submit"
                          className="btn-primary btn-compact"
                          disabled={savingFile}
                        >
                          {savingFile ? 'Saving...' : 'Save'}
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-compact"
                          disabled={savingFile}
                          onClick={cancelEditFile}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="file-meta">
                        <span className="file-name">{file.originalName}</span>
                        {file.description && (
                          <span className="file-description">
                            {file.description}
                          </span>
                        )}
                        <span className="file-submeta">
                          {formatBytes(file.sizeBytes)} · {file.mimeType} ·
                          Uploaded by {file.uploadedBy.displayName} (
                          {formatTimestamp(file.createdAt)})
                        </span>
                      </div>
                      <div className="file-item-actions">
                        {canEditFiles && (
                          <button
                            type="button"
                            className="btn-secondary btn-compact"
                            onClick={() => startEditFile(file)}
                          >
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-secondary btn-download"
                          disabled={downloadingFileIds.has(file.id)}
                          onClick={() => void handleDownload(file)}
                        >
                          {downloadingFileIds.has(file.id)
                            ? 'Preparing...'
                            : 'Download'}
                        </button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {room.accessType !== 'guest' && (
        <MembersPanel
          roomName={room.name}
          owner={room.owner}
          role={room.role}
          accessType={room.accessType}
          members={room.members}
          onChanged={() => loadRoom(true)}
          onLeftRoom={() => navigate('/', { replace: true })}
        />
      )}

      {isOwner && (
        <div className="workspace-section">
          <h2>Room settings</h2>
          <form className="upload-form" onSubmit={handleSaveSettings} noValidate>
            <div className="form-field">
              <label htmlFor="settings-description">Room description</label>
              <textarea
                id="settings-description"
                rows={2}
                maxLength={500}
                value={settingsDesc}
                onChange={(e) => setSettingsDesc(e.target.value)}
                disabled={savingSettings}
              />
            </div>

            <div className="form-field">
              <span className="field-label">Visibility</span>
              <div
                className="visibility-toggle"
                role="radiogroup"
                aria-label="Room visibility settings"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={!settingsSearchable}
                  className={`ttl-option${!settingsSearchable ? ' active' : ''}`}
                  onClick={() => setSettingsSearchable(false)}
                  disabled={savingSettings}
                >
                  <strong>Private</strong>
                  <span className="option-sub">Hidden from search</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={settingsSearchable}
                  className={`ttl-option${settingsSearchable ? ' active' : ''}`}
                  onClick={() => setSettingsSearchable(true)}
                  disabled={savingSettings}
                >
                  <strong>Searchable</strong>
                  <span className="option-sub">Guest Password unlock</span>
                </button>
              </div>
            </div>

            {settingsSearchable && (
              <div className="form-field">
                <label htmlFor="settings-password">
                  {room.isSearchable
                    ? 'New Guest Password (leave blank to keep current)'
                    : 'Guest Password (required)'}
                </label>
                <input
                  id="settings-password"
                  type="password"
                  value={settingsPassword}
                  onChange={(e) => setSettingsPassword(e.target.value)}
                  placeholder="At least 4 characters"
                  autoComplete="new-password"
                  disabled={savingSettings}
                />
              </div>
            )}

            {settingsError && (
              <div className="alert error" role="alert">
                {settingsError}
              </div>
            )}
            {settingsNotice && (
              <div className="alert info" role="status">
                {settingsNotice}
              </div>
            )}

            <div className="form-actions">
              <button
                type="submit"
                className="btn-primary btn-compact"
                disabled={savingSettings}
              >
                {savingSettings ? 'Saving...' : 'Save settings'}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="form-actions" style={{ marginTop: '1.25rem' }}>
        <Link to="/" className="btn-secondary">
          Back to Dashboard
        </Link>
        {room.accessType === 'guest' && (
          <button
            type="button"
            className="btn-secondary"
            onClick={handleLockGuestSession}
          >
            Lock &amp; Exit Guest View
          </button>
        )}
      </div>
    </section>
  );
}

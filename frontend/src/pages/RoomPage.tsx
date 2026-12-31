import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ActivityLogPanel } from '../components/ActivityLogPanel';
import { FileDropzone, formatBytes } from '../components/FileDropzone';
import { FilePreviewModal } from '../components/FilePreviewModal';
import { MembersPanel } from '../components/MembersPanel';
import { PrivacyBanner } from '../components/PrivacyBanner';
import { RoomSettingsPanel } from '../components/RoomSettingsPanel';
import { StorageUsageBar } from '../components/StorageUsageBar';
import {
  ApiError,
  deleteRoomFile,
  getFileDownloadUrl,
  getFilePreview,
  getRoomDetails,
  updateRoomFile,
  uploadRoomFiles,
  type FilePreviewResponse,
  type RoomDetailsResponse,
  type RoomFileItem,
} from '../services/api';
import { clearFolderToken, getFolderToken } from '../services/folderSession';
import {
  formatShortSha256,
  getSafePreviewCategory,
  hasScanningFiles,
} from '../utils/filePreview';
import {
  formatTimestamp,
  validateClientUploadFiles,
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
  const [deletingFileIds, setDeletingFileIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [fileActionError, setFileActionError] = useState<string | null>(null);
  const [fileActionNotice, setFileActionNotice] = useState<string | null>(null);

  // Download & Safe Preview state (all roles)
  const [downloadingFileIds, setDownloadingFileIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [previewTarget, setPreviewTarget] = useState<RoomFileItem | null>(null);
  const [previewData, setPreviewData] = useState<FilePreviewResponse | null>(
    null,
  );
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [activityRefreshKey, setActivityRefreshKey] = useState(0);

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
        if (silent) {
          setActivityRefreshKey((prev) => prev + 1);
        }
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
    [name, redirectToSearchUnlock],
  );

  useEffect(() => {
    if (isLeaving) {
      return;
    }
    void loadRoom(false);
  }, [isLeaving, loadRoom]);

  // Poll briefly ONLY while one or more files are in SCANNING state (stops immediately once settled)
  const scanningActive = Boolean(room && hasScanningFiles(room.files));
  useEffect(() => {
    if (isLeaving || !scanningActive) {
      return;
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadRoom(true);
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [isLeaving, scanningActive, loadRoom]);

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

    const validationError = validateClientUploadFiles(pendingFiles, {
      minFiles: 1,
      currentFileCount: room.fileCount,
      maxFileCount: room.maxFileCount,
      currentUsedBytes: room.usedStorageBytes,
      maxStorageBytes: room.maxStorageBytes,
    });
    if (validationError) {
      setUploadError(validationError);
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
      setActivityRefreshKey((prev) => prev + 1);
      cancelEditFile();
    } catch (err) {
      setFileActionError(
        err instanceof Error ? err.message : 'Failed to update file.',
      );
    } finally {
      setSavingFile(false);
    }
  };

  const handleTrashFile = async (file: RoomFileItem) => {
    if (!room) {
      return;
    }
    setDeletingFileIds((prev) => new Set(prev).add(file.id));
    setFileActionError(null);
    setFileActionNotice(null);
    try {
      await deleteRoomFile(room.name, file.id);
      setFileActionNotice(
        `Moved "${file.originalName}" to Trash. The room Owner can restore or permanently purge it from Dashboard → Trash.`,
      );
      await loadRoom(true);
    } catch (err) {
      setFileActionError(
        err instanceof Error ? err.message : 'Failed to move file to Trash.',
      );
    } finally {
      setDeletingFileIds((prev) => {
        const next = new Set(prev);
        next.delete(file.id);
        return next;
      });
    }
  };

  const handleOpenPreview = async (file: RoomFileItem) => {
    if (!room) {
      return;
    }
    setPreviewTarget(file);
    setPreviewData(null);
    setPreviewError(null);
    setPreviewLoading(true);
    try {
      const guestToken = getFolderToken(room.name);
      const data = await getFilePreview(room.name, file.id, guestToken);
      setPreviewData(data);
      setActivityRefreshKey((prev) => prev + 1);
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : 'Failed to load file preview.',
      );
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleClosePreview = () => {
    setPreviewTarget(null);
    setPreviewData(null);
    setPreviewError(null);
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
      setActivityRefreshKey((prev) => prev + 1);
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 403 &&
        room?.accessType === 'guest' &&
        !err.message.toLowerCase().includes('quarantin')
      ) {
        redirectToSearchUnlock(
          'Your guest room session expired. Please unlock the room again.',
        );
        return;
      }
      setFileActionError(
        err instanceof Error ? err.message : 'Failed to start download.',
      );
      if (err instanceof ApiError && (err.status === 403 || err.status === 409)) {
        void loadRoom(true);
      }
    } finally {
      setDownloadingFileIds((prev) => {
        const next = new Set(prev);
        next.delete(file.id);
        return next;
      });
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
      {room.trackActivity && <PrivacyBanner variant="room" />}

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
            {room.trackActivity && (
              <span className="tracking-badge">Activity Tracked</span>
            )}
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
        {fileActionNotice && (
          <div className="alert info" role="status">
            {fileActionNotice}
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
                      <div className="file-card-main">
                        {file.scanStatus === 'VERIFIED' && file.thumbnailUrl ? (
                          <button
                            type="button"
                            className="file-thumb-btn"
                            onClick={() => void handleOpenPreview(file)}
                            aria-label={`Preview ${file.originalName}`}
                          >
                            <img
                              src={file.thumbnailUrl}
                              alt={file.originalName}
                              className="file-thumb-img"
                              loading="lazy"
                            />
                          </button>
                        ) : (
                          <div
                            className={`file-type-icon file-type-${
                              file.scanStatus === 'QUARANTINED'
                                ? 'quarantined'
                                : getSafePreviewCategory(
                                    file.mimeType,
                                    file.originalName,
                                    file.previewSnippet !== null,
                                  )
                            }`}
                            aria-hidden="true"
                          >
                            {file.scanStatus === 'QUARANTINED'
                              ? '!'
                              : getSafePreviewCategory(
                                    file.mimeType,
                                    file.originalName,
                                    file.previewSnippet !== null,
                                  ) === 'pdf'
                                ? 'PDF'
                                : getSafePreviewCategory(
                                      file.mimeType,
                                      file.originalName,
                                      file.previewSnippet !== null,
                                    ) === 'text'
                                  ? 'TXT'
                                  : getSafePreviewCategory(
                                        file.mimeType,
                                        file.originalName,
                                        file.previewSnippet !== null,
                                      ) === 'image'
                                    ? 'IMG'
                                    : 'FILE'}
                          </div>
                        )}
                        <div className="file-meta">
                          <div className="file-title-row">
                            <span className="file-name">{file.originalName}</span>
                            <span
                              className={`scan-badge scan-${file.scanStatus.toLowerCase()}`}
                            >
                              {file.scanStatus === 'SCANNING'
                                ? 'Scanning...'
                                : file.scanStatus === 'VERIFIED'
                                  ? 'Verified'
                                  : 'Quarantined'}
                            </span>
                          </div>
                          {file.scanStatus === 'QUARANTINED' && file.scanReason && (
                            <span className="file-quarantine-reason">
                              Blocked: {file.scanReason}
                            </span>
                          )}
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
                          {file.sha256 && (
                            <span
                              className="file-sha-meta"
                              title={`SHA-256: ${file.sha256}`}
                            >
                              SHA-256: <code>{formatShortSha256(file.sha256)}</code>
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="file-item-actions">
                        {file.scanStatus === 'VERIFIED' &&
                          getSafePreviewCategory(
                            file.mimeType,
                            file.originalName,
                            file.previewSnippet !== null,
                          ) !== 'none' && (
                            <button
                              type="button"
                              className="btn-secondary btn-compact"
                              onClick={() => void handleOpenPreview(file)}
                            >
                              Preview
                            </button>
                          )}
                        {canEditFiles && (
                          <>
                            <button
                              type="button"
                              className="btn-secondary btn-compact"
                              onClick={() => startEditFile(file)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="btn-secondary btn-compact danger-outline"
                              disabled={deletingFileIds.has(file.id)}
                              onClick={() => void handleTrashFile(file)}
                            >
                              {deletingFileIds.has(file.id)
                                ? 'Moving...'
                                : 'Move to Trash'}
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="btn-secondary btn-download"
                          disabled={
                            file.scanStatus !== 'VERIFIED' ||
                            downloadingFileIds.has(file.id)
                          }
                          title={
                            file.scanStatus === 'SCANNING'
                              ? 'Available once security scan finishes'
                              : file.scanStatus === 'QUARANTINED'
                                ? 'Quarantined files cannot be downloaded'
                                : undefined
                          }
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
          onLeftRoom={() => {
            clearFolderToken(room.name);
            navigate('/', { replace: true });
          }}
        />
      )}

      {isOwner && room.trackActivity && (
        <ActivityLogPanel
          roomName={room.name}
          refreshKey={activityRefreshKey}
        />
      )}

      {isOwner && (
        <RoomSettingsPanel
          roomName={room.name}
          initialDescription={room.description}
          initialSearchable={room.isSearchable}
          trackActivity={room.trackActivity}
          onUpdated={() => loadRoom(true)}
          onDeleted={() => {
            clearFolderToken(room.name);
            navigate('/', { replace: true });
          }}
        />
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

      {previewTarget && (
        <FilePreviewModal
          file={previewTarget}
          preview={previewData}
          loading={previewLoading}
          error={previewError}
          downloading={downloadingFileIds.has(previewTarget.id)}
          onDownload={() => void handleDownload(previewTarget)}
          onClose={handleClosePreview}
        />
      )}
    </section>
  );
}

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ActivityLogPanel } from '../components/ActivityLogPanel';
import { FileDropzone, formatBytes } from '../components/FileDropzone';
import { FilePreviewModal } from '../components/FilePreviewModal';
import {
  ActivityIcon,
  ArrowLeftIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  EyeIcon,
  FolderIcon,
  LockIcon,
  SearchIcon,
  SettingsIcon,
  TrashIcon,
  UsersIcon,
} from '../components/Icons';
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
import {
  filterRoomFiles,
  getRoleTone,
  getRoomViewTab,
  type RoomViewTab,
} from '../utils/workspaceView';

export interface RoomPageProps {
  folderName?: string;
  isLeaving?: boolean;
}

export function RoomPage({
  folderName: folderNameProp,
  isLeaving = false,
}: RoomPageProps = {}) {
  const params = useParams<{ name: string }>();
  const location = useLocation();
  const name = folderNameProp ?? params.name;
  const navigate = useNavigate();

  const [room, setRoom] = useState<RoomDetailsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [copiedName, setCopiedName] = useState(false);
  const [fileQuery, setFileQuery] = useState('');
  const [activeTab, setActiveTab] = useState<RoomViewTab>('files');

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

  // Sync tab when URL search changes or room role loads
  useEffect(() => {
    if (!room) {
      return;
    }
    const next = getRoomViewTab(
      location.search,
      room.accessType !== 'guest',
      room.role === 'OWNER',
      room.trackActivity,
    );
    setActiveTab(next);
  }, [location.search, room?.accessType, room?.role, room?.trackActivity, room?.name]);

  const switchTab = (tab: RoomViewTab) => {
    setActiveTab(tab);
    if (name) {
      const target =
        tab === 'files'
          ? `/folder/${encodeURIComponent(name)}`
          : `/folder/${encodeURIComponent(name)}?tab=${tab}`;
      navigate(target, { replace: true });
    }
  };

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

  // Poll briefly ONLY while one or more files are in SCANNING state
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

  const filteredFiles = useMemo(
    () => filterRoomFiles(room?.files ?? [], fileQuery),
    [room?.files, fileQuery],
  );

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
        `Moved "${file.originalName}" to Trash. Restore or purge from Trash in the sidebar.`,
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
      <section className="sm-room-wrap">
        <h1 className="sm-room-slug">{name}</h1>
        <p className="muted">Loading workspace...</p>
      </section>
    );
  }

  if (notFound) {
    return (
      <section className="sm-search-shell">
        <h1>Room not found</h1>
        <p className="muted">
          The room <code>{name}</code> does not exist or is private to invited
          members.
        </p>
        <div className="form-actions" style={{ marginTop: '1.25rem' }}>
          <Link to="/" className="btn-primary">
            Back to Workspaces
          </Link>
          <Link to="/search" className="btn-secondary">
            Find Room
          </Link>
        </div>
      </section>
    );
  }

  if (error || !room) {
    return (
      <section className="sm-search-shell">
        <h1>{name}</h1>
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
            Back to Workspaces
          </Link>
        </div>
      </section>
    );
  }

  const isOwner = room.role === 'OWNER';
  const canEditFiles = room.role === 'OWNER' || room.role === 'EDITOR';
  const canManage = room.accessType !== 'guest';
  const isManageMode = activeTab !== 'files';

  return (
    <section className="sm-room-wrap">
      <div className="sm-room-topbar">
        <div className="sm-room-title-cluster">
          <Link
            to="/"
            className="sm-icon-circle-btn neutral"
            title="Back to Workspaces"
            aria-label="Back to Workspaces"
          >
            <ArrowLeftIcon size={17} />
          </Link>
          <h1 className="sm-room-slug">{room.name}</h1>
          <button
            type="button"
            className="sm-icon-circle-btn neutral"
            onClick={handleCopyRoomName}
            title={copiedName ? 'Copied!' : 'Copy room name'}
            aria-label="Copy room name"
          >
            <CopyIcon size={15} />
          </button>
          <span className={`sm-pill tone-${getRoleTone(room.role)}`}>
            {room.role}
            {room.accessType === 'guest' ? ' · GUEST' : ''}
          </span>
          <span
            className={`sm-pill tone-${room.isSearchable ? 'amber' : 'neutral'}`}
          >
            {room.isSearchable ? 'SEARCHABLE' : 'PRIVATE'}
          </span>
          {room.trackActivity && (
            <span className="sm-pill tone-blue">TRACKED</span>
          )}
        </div>

        <div className="sm-topbar-right">
          {canManage && (
            <div
              className="sm-mode-switch"
              role="tablist"
              aria-label="Room mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={!isManageMode}
                className={`sm-mode-btn${!isManageMode ? ' active' : ''}`}
                onClick={() => switchTab('files')}
              >
                <FolderIcon size={15} />
                <span>Files</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isManageMode}
                className={`sm-mode-btn${isManageMode ? ' active' : ''}`}
                onClick={() => switchTab('members')}
              >
                <SettingsIcon size={15} />
                <span>Manage</span>
              </button>
            </div>
          )}

          {room.accessType === 'guest' && (
            <button
              type="button"
              className="sm-icon-circle-btn neutral"
              onClick={handleLockGuestSession}
              title="Lock & Exit Guest View"
              aria-label="Lock and exit guest view"
            >
              <LockIcon size={16} />
            </button>
          )}
        </div>
      </div>

      {room.trackActivity && <PrivacyBanner variant="room" />}

      {!isManageMode ? (
        <div className="sm-room-usage-grid">
          <div className="sm-room-files-col">
            <div className="sm-files-toolbar">
              <div className="sm-topbar-search" style={{ width: 'min(360px, 100%)' }}>
                <SearchIcon size={15} />
                <input
                  type="text"
                  className="sm-topbar-search-input"
                  placeholder={`Filter ${room.files.length} files...`}
                  value={fileQuery}
                  onChange={(e) => setFileQuery(e.target.value)}
                  aria-label="Filter files"
                />
              </div>
              <span className="sm-pill tone-neutral">
                {filteredFiles.length}{' '}
                {filteredFiles.length === 1 ? 'file' : 'files'}
              </span>
            </div>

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

            {filteredFiles.length === 0 ? (
              <div className="empty-state">
                <p className="muted">
                  {room.files.length === 0
                    ? canEditFiles
                      ? 'This room has no files yet. Use the dropzone on the right to upload.'
                      : 'Files uploaded by the Owner or Editors will appear here.'
                    : 'No files match your filter.'}
                </p>
              </div>
            ) : (
              <ul className="sm-files-list">
                {filteredFiles.map((file) => {
                  const isEditing = editingFileId === file.id;
                  const previewCat = getSafePreviewCategory(
                    file.mimeType,
                    file.originalName,
                    file.previewSnippet !== null,
                  );
                  const canPreview =
                    file.scanStatus === 'VERIFIED' && previewCat !== 'none';

                  return (
                    <li
                      key={file.id}
                      className={`sm-file-row${file.scanStatus === 'QUARANTINED' ? ' is-quarantined' : ''}`}
                    >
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
                            {file.scanStatus === 'VERIFIED' &&
                            file.thumbnailUrl ? (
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
                                    : previewCat
                                }`}
                                aria-hidden="true"
                              >
                                {file.scanStatus === 'QUARANTINED'
                                  ? '!'
                                  : previewCat === 'pdf'
                                    ? 'PDF'
                                    : previewCat === 'text'
                                      ? 'TXT'
                                      : previewCat === 'image'
                                        ? 'IMG'
                                        : 'FILE'}
                              </div>
                            )}

                            <div className="file-meta">
                              <div className="file-title-row">
                                <span className="file-name">
                                  {file.originalName}
                                </span>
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
                              {file.scanStatus === 'QUARANTINED' &&
                                file.scanReason && (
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
                                {formatBytes(file.sizeBytes)} ·{' '}
                                {file.uploadedBy.displayName} ·{' '}
                                {formatTimestamp(file.createdAt)}
                                {file.sha256 && (
                                  <>
                                    {' '}
                                    ·{' '}
                                    <code title={`SHA-256: ${file.sha256}`}>
                                      {formatShortSha256(file.sha256)}
                                    </code>
                                  </>
                                )}
                              </span>
                            </div>
                          </div>

                          <div className="sm-file-actions">
                            {canPreview && (
                              <button
                                type="button"
                                className="sm-row-icon-btn"
                                onClick={() => void handleOpenPreview(file)}
                                title="Preview"
                                aria-label={`Preview ${file.originalName}`}
                              >
                                <EyeIcon size={16} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="sm-row-icon-btn ok"
                              disabled={
                                file.scanStatus !== 'VERIFIED' ||
                                downloadingFileIds.has(file.id)
                              }
                              title={
                                file.scanStatus === 'SCANNING'
                                  ? 'Available once security scan finishes'
                                  : file.scanStatus === 'QUARANTINED'
                                    ? 'Quarantined files cannot be downloaded'
                                    : downloadingFileIds.has(file.id)
                                      ? 'Preparing...'
                                      : 'Download'
                              }
                              aria-label={`Download ${file.originalName}`}
                              onClick={() => void handleDownload(file)}
                            >
                              <DownloadIcon size={16} />
                            </button>
                            {canEditFiles && (
                              <>
                                <button
                                  type="button"
                                  className="sm-row-icon-btn"
                                  onClick={() => startEditFile(file)}
                                  title="Edit metadata"
                                  aria-label={`Edit ${file.originalName}`}
                                >
                                  <EditIcon size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="sm-row-icon-btn danger"
                                  disabled={deletingFileIds.has(file.id)}
                                  onClick={() => void handleTrashFile(file)}
                                  title="Move to Trash"
                                  aria-label={`Move ${file.originalName} to Trash`}
                                >
                                  <TrashIcon size={15} />
                                </button>
                              </>
                            )}
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <aside className="sm-room-side-col" aria-label="Upload and room info">
            <div className="sm-quota-hero">
              <div className="sm-section-head">
                <h2 style={{ fontSize: '0.96rem', color: '#0b243f' }}>
                  Room Quota
                </h2>
                <span className="sm-pill tone-blue">
                  {room.fileCount} / {room.maxFileCount}
                </span>
              </div>
              <StorageUsageBar
                usedStorageBytes={room.usedStorageBytes}
                maxStorageBytes={room.maxStorageBytes}
                fileCount={room.fileCount}
                maxFileCount={room.maxFileCount}
              />
            </div>

            {canEditFiles && (
              <form
                className="sm-side-card"
                onSubmit={handleUploadSubmit}
                noValidate
              >
                <div className="sm-section-head">
                  <h2>Upload</h2>
                </div>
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

                <button
                  type="submit"
                  className="btn-primary btn-compact"
                  disabled={uploading || pendingFiles.length === 0}
                >
                  {uploading ? 'Uploading...' : 'Upload to room'}
                </button>
              </form>
            )}

            <div className="sm-side-card">
              <div className="sm-section-head">
                <h2>About</h2>
              </div>
              {room.description && (
                <p className="muted" style={{ fontSize: '0.84rem' }}>
                  {room.description}
                </p>
              )}
              <div className="sm-kv-list">
                <div className="sm-kv-row">
                  <span className="sm-kv-key">Owner</span>
                  <span className="sm-kv-val">{room.owner.displayName}</span>
                </div>
                <div className="sm-kv-row">
                  <span className="sm-kv-key">Created</span>
                  <span className="sm-kv-val">
                    {formatTimestamp(room.createdAt)}
                  </span>
                </div>
                {canManage && (
                  <div className="sm-kv-row">
                    <span className="sm-kv-key">Members</span>
                    <span className="sm-kv-val">{room.members.length + 1}</span>
                  </div>
                )}
              </div>
              {canManage && (
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  onClick={() => switchTab('members')}
                >
                  <SettingsIcon size={14} />
                  <span>&nbsp;Manage Room</span>
                </button>
              )}
            </div>
          </aside>
        </div>
      ) : (
        <div className="sm-room-wrap">
          <div
            className="sm-manage-tabs"
            role="tablist"
            aria-label="Management sections"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'members'}
              className={`sm-manage-tab${activeTab === 'members' ? ' active' : ''}`}
              onClick={() => switchTab('members')}
            >
              <UsersIcon size={15} />
              <span>Members ({room.members.length + 1})</span>
            </button>
            {isOwner && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'settings'}
                className={`sm-manage-tab${activeTab === 'settings' ? ' active' : ''}`}
                onClick={() => switchTab('settings')}
              >
                <SettingsIcon size={15} />
                <span>Settings</span>
              </button>
            )}
            {isOwner && room.trackActivity && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'activity'}
                className={`sm-manage-tab${activeTab === 'activity' ? ' active' : ''}`}
                onClick={() => switchTab('activity')}
              >
                <ActivityIcon size={15} />
                <span>Activity Log</span>
              </button>
            )}
          </div>

          <div className="sm-manage-panel">
            {activeTab === 'members' && (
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

            {activeTab === 'settings' && isOwner && (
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

            {activeTab === 'activity' && isOwner && room.trackActivity && (
              <ActivityLogPanel
                roomName={room.name}
                refreshKey={activityRefreshKey}
              />
            )}
          </div>
        </div>
      )}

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

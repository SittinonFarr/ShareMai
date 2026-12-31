import { useEffect } from 'react';
import { type FilePreviewResponse, type RoomFileItem } from '../services/api';
import { formatTimestamp } from '../utils/storageQuota';
import { formatBytes } from './FileDropzone';

interface FilePreviewModalProps {
  file: RoomFileItem;
  preview: FilePreviewResponse | null;
  loading: boolean;
  error: string | null;
  downloading: boolean;
  onDownload: () => void;
  onClose: () => void;
}

export function FilePreviewModal({
  file,
  preview,
  loading,
  error,
  downloading,
  onDownload,
  onClose,
}: FilePreviewModalProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="preview-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Preview ${file.originalName}`}
      >
        <div className="preview-modal-header">
          <div className="preview-modal-title-group">
            <h2 className="preview-modal-title">{file.originalName}</h2>
            <span className="file-submeta">
              {formatBytes(file.sizeBytes)} · {file.mimeType} · Uploaded by{' '}
              {file.uploadedBy.displayName} ({formatTimestamp(file.createdAt)})
            </span>
          </div>
          <div className="preview-modal-actions">
            <button
              type="button"
              className="btn-primary btn-compact"
              disabled={downloading}
              onClick={onDownload}
            >
              {downloading ? 'Preparing...' : 'Download'}
            </button>
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={onClose}
              aria-label="Close preview"
            >
              Close
            </button>
          </div>
        </div>

        <div className="preview-modal-body">
          {loading ? (
            <p className="muted" style={{ textAlign: 'center', padding: '2rem' }}>
              Loading safe preview...
            </p>
          ) : error ? (
            <div className="alert error" role="alert">
              {error}
            </div>
          ) : !preview ? null : preview.previewType === 'image' ? (
            <div className="preview-image-frame">
              <img
                src={preview.signedPreviewUrl}
                alt={preview.originalName}
                className="preview-lightbox-img"
              />
            </div>
          ) : preview.previewType === 'pdf' ? (
            <div className="preview-pdf-frame">
              <iframe
                src={preview.signedPreviewUrl}
                title={`PDF preview of ${preview.originalName}`}
                className="preview-pdf-iframe"
              />
              <a
                href={preview.signedPreviewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-link"
              >
                Open PDF in new tab →
              </a>
            </div>
          ) : preview.previewType === 'text' ? (
            <div className="preview-text-frame">
              <pre className="preview-code-block">
                <code>{preview.snippet}</code>
              </pre>
            </div>
          ) : (
            <div className="empty-state">
              <p className="muted">
                Inline preview is not available for this file type. Use the
                Download button above to save the verified file locally.
              </p>
            </div>
          )}
        </div>

        {(preview?.sha256 || file.sha256) && (
          <div className="preview-modal-footer">
            <span className="sha-label">SHA-256</span>
            <code className="sha-full-value">
              {preview?.sha256 ?? file.sha256}
            </code>
          </div>
        )}
      </div>
    </div>
  );
}

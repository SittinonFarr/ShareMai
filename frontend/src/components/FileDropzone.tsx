import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  MAX_FILES_PER_UPLOAD,
  MAX_FILE_SIZE_BYTES,
  formatBytes,
} from '../utils/storageQuota';

export { MAX_FILES_PER_UPLOAD, MAX_FILE_SIZE_BYTES, formatBytes };

interface FileDropzoneProps {
  files: File[];
  onChange: (files: File[]) => void;
  disabled?: boolean;
  optional?: boolean;
  maxFiles?: number;
}

export function FileDropzone({
  files,
  onChange,
  disabled = false,
  optional = false,
  maxFiles = MAX_FILES_PER_UPLOAD,
}: FileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const addFiles = (incoming: FileList | null) => {
    if (!incoming || disabled) {
      return;
    }
    const next = [...files, ...Array.from(incoming)];
    onChange(next);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!disabled) {
      setDragging(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    addFiles(event.target.files);
    event.target.value = '';
  };

  const removeAt = (index: number) => {
    onChange(files.filter((_, i) => i !== index));
  };

  const tooManyFiles = files.length > maxFiles;

  return (
    <div className="dropzone-wrapper">
      <div
        className={`dropzone${dragging ? ' dragging' : ''}${disabled ? ' disabled' : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => !disabled && inputRef.current?.click()}
        role="button"
        tabIndex={disabled ? -1 : 0}
        onKeyDown={(e) => {
          if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        aria-label="Select or drop files to upload"
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          disabled={disabled}
          onChange={handleInputChange}
        />
        <svg
          className="dropzone-icon"
          viewBox="0 0 28 24"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2"
            y="4"
            width="24"
            height="17"
            rx="3"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M3.2 6.5 L14 13.5 L24.8 6.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M14 1 V8 M11.2 3.8 L14 1 L16.8 3.8"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.7"
          />
        </svg>
        <p className="dropzone-title">Drop files here, or click to browse</p>
        <p className="dropzone-hint">
          {optional ? `Optional: 0–${maxFiles}` : `1–${maxFiles}`} files per
          upload, up to 10 MB each
        </p>
      </div>

      {tooManyFiles && (
        <p className="field-error">
          Too many files selected ({files.length}/{maxFiles}). Remove{' '}
          {files.length - maxFiles} file(s) before uploading.
        </p>
      )}

      {files.length > 0 && (
        <ul className="file-list">
          {files.map((file, index) => {
            const isTooLarge = file.size > MAX_FILE_SIZE_BYTES;
            const isEmpty = file.size === 0;
            const hasIssue = isTooLarge || isEmpty;

            return (
              <li
                key={`${file.name}-${file.size}-${index}`}
                className={`file-item${hasIssue ? ' invalid' : ''}`}
              >
                <div className="file-meta">
                  <span className="file-name">{file.name}</span>
                  <span className="file-size">{formatBytes(file.size)}</span>
                  {isTooLarge && (
                    <span className="file-badge error">Exceeds 10 MB</span>
                  )}
                  {isEmpty && (
                    <span className="file-badge error">Empty file</span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn-link danger"
                  disabled={disabled}
                  onClick={() => removeAt(index)}
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

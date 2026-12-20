import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CountdownTimer } from '../components/CountdownTimer';
import {
  FileDropzone,
  MAX_FILES_PER_FOLDER,
  MAX_FILE_SIZE_BYTES,
} from '../components/FileDropzone';
import {
  createFolder,
  type CreateFolderResponse,
  type TtlMinutes,
} from '../services/api';

const TTL_OPTIONS: TtlMinutes[] = [1, 2, 5, 10];
const FOLDER_NAME_REGEX = /^[a-zA-Z0-9_-]{3,100}$/;

export function UploadPage() {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [ttlMinutes, setTtlMinutes] = useState<TtlMinutes>(5);
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateFolderResponse | null>(null);
  const [expired, setExpired] = useState(false);
  const [copied, setCopied] = useState(false);

  const validate = (): string | null => {
    const trimmedName = name.trim();
    if (!FOLDER_NAME_REGEX.test(trimmedName)) {
      return 'Folder name must be 3–100 characters using only letters, numbers, underscores (_), or hyphens (-).';
    }
    if (password.length < 4) {
      return 'Password must be at least 4 characters long.';
    }
    if (files.length < 1 || files.length > MAX_FILES_PER_FOLDER) {
      return `Please select between 1 and ${MAX_FILES_PER_FOLDER} files.`;
    }
    const emptyFile = files.find((file) => file.size === 0);
    if (emptyFile) {
      return `File "${emptyFile.name}" is empty (0 bytes).`;
    }
    const oversizeFile = files.find((file) => file.size > MAX_FILE_SIZE_BYTES);
    if (oversizeFile) {
      return `File "${oversizeFile.name}" exceeds the 5 MB limit.`;
    }
    return null;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setError(null);
    setSubmitting(true);
    setProgress(0);

    try {
      const created = await createFolder(
        { name, password, ttlMinutes, files },
        (percent) => setProgress(percent),
      );
      setResult(created);
      setExpired(false);
      setCopied(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to create folder.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyName = async () => {
    if (!result) {
      return;
    }
    try {
      await navigator.clipboard.writeText(result.folderName);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy to clipboard. Please copy the name manually.');
    }
  };

  const handleReset = () => {
    setName('');
    setPassword('');
    setShowPassword(false);
    setTtlMinutes(5);
    setFiles([]);
    setProgress(0);
    setError(null);
    setResult(null);
    setExpired(false);
    setCopied(false);
  };

  if (result) {
    return (
      <section className="card">
        <h1>{expired ? 'Folder Expired' : 'Folder Created!'}</h1>
        <p className="muted">
          {expired
            ? 'This temporary folder has expired and can no longer be accessed.'
            : 'Share the exact folder name and password with the receiver before the timer runs out.'}
        </p>

        <div className="summary-box">
          <div className="summary-row">
            <span className="summary-label">Folder Name</span>
            <div className="summary-copy-group">
              <code className="summary-value">{result.folderName}</code>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleCopyName}
              >
                {copied ? 'Copied!' : 'Copy'}
              </button>
            </div>
          </div>
          <div className="summary-row">
            <span className="summary-label">Files Uploaded</span>
            <span className="summary-value">{result.fileCount}</span>
          </div>
          <div className="summary-row">
            <span className="summary-label">Auto-delete Timer</span>
            <CountdownTimer
              expiresAt={result.expiresAt}
              onExpire={() => setExpired(true)}
            />
          </div>
        </div>

        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}

        <div className="form-actions">
          <button
            type="button"
            className="btn-primary"
            onClick={handleReset}
          >
            Create another folder
          </button>
          <Link to="/search" className="btn-secondary">
            Go to Search
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="card">
      <h1>Create a One-Shot Folder</h1>
      <p className="muted">
        Upload 1–5 files (up to 5 MB each) with a password and auto-delete
        timer. Once created, the folder cannot be edited.
      </p>

      <form className="upload-form" onSubmit={handleSubmit} noValidate>
        <div className="form-field">
          <label htmlFor="folder-name">Folder Name</label>
          <input
            id="folder-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. demo-share_01"
            autoComplete="off"
            disabled={submitting}
            required
          />
          <small className="field-hint">
            3–100 characters: letters, numbers, underscores (_), or hyphens (-)
          </small>
        </div>

        <div className="form-field">
          <label htmlFor="folder-password">Password</label>
          <div className="password-input-group">
            <input
              id="folder-password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 4 characters"
              autoComplete="new-password"
              disabled={submitting}
              required
            />
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setShowPassword((prev) => !prev)}
              disabled={submitting}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>

        <div className="form-field">
          <span className="field-label">Auto-delete Timer (TTL)</span>
          <div className="ttl-group" role="radiogroup" aria-label="TTL minutes">
            {TTL_OPTIONS.map((minutes) => (
              <button
                key={minutes}
                type="button"
                role="radio"
                aria-checked={ttlMinutes === minutes}
                className={`ttl-option${ttlMinutes === minutes ? ' active' : ''}`}
                onClick={() => setTtlMinutes(minutes)}
                disabled={submitting}
              >
                {minutes} min
              </button>
            ))}
          </div>
        </div>

        <div className="form-field">
          <span className="field-label">Files</span>
          <FileDropzone
            files={files}
            onChange={setFiles}
            disabled={submitting}
          />
        </div>

        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}

        {submitting && (
          <div className="progress-wrapper" aria-live="polite">
            <div className="progress-bar">
              <div
                className="progress-fill"
                style={{ width: `${progress}%` }}
              />
            </div>
            <span className="progress-label">Uploading... {progress}%</span>
          </div>
        )}

        <div className="form-actions">
          <button type="submit" className="btn-primary" disabled={submitting}>
            {submitting ? 'Uploading...' : 'Create Folder'}
          </button>
          <Link to="/search" className="text-link">
            Search existing folder
          </Link>
        </div>
      </form>
    </section>
  );
}

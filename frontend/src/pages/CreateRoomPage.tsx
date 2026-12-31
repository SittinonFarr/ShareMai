import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FileDropzone } from '../components/FileDropzone';
import {
  createRoom,
  type InitialMemberInput,
  type MemberRole,
} from '../services/api';
import { validateClientUploadFiles } from '../utils/storageQuota';

const FOLDER_NAME_REGEX = /^[a-zA-Z0-9_-]{3,100}$/;

export function CreateRoomPage() {
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isSearchable, setIsSearchable] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [trackActivity, setTrackActivity] = useState(false);

  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<MemberRole>('VIEWER');
  const [members, setMembers] = useState<InitialMemberInput[]>([]);

  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const handleAddMember = () => {
    const normalized = memberEmail.trim().toLowerCase();
    if (!normalized || !normalized.includes('@')) {
      setError('Enter a valid teammate email address to add.');
      return;
    }
    if (members.some((m) => m.email === normalized)) {
      setError(`${normalized} is already in the invite list.`);
      return;
    }
    setError(null);
    setMembers((prev) => [...prev, { email: normalized, role: memberRole }]);
    setMemberEmail('');
    setMemberRole('VIEWER');
  };

  const handleRemoveMember = (email: string) => {
    setMembers((prev) => prev.filter((item) => item.email !== email));
  };

  const validate = (): string | null => {
    const trimmedName = name.trim();
    if (!FOLDER_NAME_REGEX.test(trimmedName)) {
      return 'Room name must be 3–100 characters using only letters, numbers, underscores (_), or hyphens (-).';
    }
    if (description.trim().length > 500) {
      return 'Description must be 500 characters or fewer.';
    }
    if (isSearchable && password.length < 4) {
      return 'Searchable rooms require a Guest Password of at least 4 characters.';
    }
    return validateClientUploadFiles(files, { minFiles: 0 });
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
      const created = await createRoom(
        {
          name,
          description,
          isSearchable,
          password: isSearchable ? password : undefined,
          trackActivity,
          members,
          files,
        },
        (percent) => setProgress(percent),
      );
      navigate(`/folder/${encodeURIComponent(created.name)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create room.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="sm-room-wrap">
      <div className="sm-greeting-row">
        <div>
          <h1 className="sm-greeting-title">
            Create a <strong>new room</strong>
          </h1>
          <p className="muted" style={{ marginTop: '0.2rem' }}>
            Workspaces persist until deleted. Attach up to 5 initial files (10
            MB/file, 50 files &amp; 100 MB total cap per room).
          </p>
        </div>
        <Link to="/" className="btn-secondary btn-compact">
          Back to Workspaces
        </Link>
      </div>

      <form className="sm-create-grid" onSubmit={handleSubmit} noValidate>
        <div className="sm-form-panel">
        <div className="form-field">
          <label htmlFor="room-name">Room name</label>
          <input
            id="room-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. sprint-4-assets"
            autoComplete="off"
            disabled={submitting}
            required
          />
          <small className="field-hint">
            3–100 characters: letters, numbers, underscores (_), or hyphens (-)
          </small>
        </div>

        <div className="form-field">
          <label htmlFor="room-description">Description (optional)</label>
          <textarea
            id="room-description"
            rows={2}
            maxLength={500}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is this workspace for?"
            disabled={submitting}
          />
          <small className="field-hint">
            {description.trim().length} / 500 characters
          </small>
        </div>

        <div className="form-field">
          <span className="field-label">Room visibility</span>
          <div
            className="visibility-toggle"
            role="radiogroup"
            aria-label="Room visibility"
          >
            <button
              type="button"
              role="radio"
              aria-checked={!isSearchable}
              className={`ttl-option${!isSearchable ? ' active' : ''}`}
              onClick={() => setIsSearchable(false)}
              disabled={submitting}
            >
              <strong>Private</strong>
              <span className="option-sub">Invited members only</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={isSearchable}
              className={`ttl-option${isSearchable ? ' active' : ''}`}
              onClick={() => setIsSearchable(true)}
              disabled={submitting}
            >
              <strong>Searchable</strong>
              <span className="option-sub">
                Guests can unlock as VIEWER with password
              </span>
            </button>
          </div>
        </div>

        {isSearchable && (
          <div className="form-field">
            <label htmlFor="room-password">Guest Password</label>
            <div className="password-input-group">
              <input
                id="room-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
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
            <small className="field-hint">
              At least 4 characters. Invited members bypass this password.
            </small>
          </div>
        )}

        <div className="form-field">
          <span className="field-label">
            Privacy &amp; Activity Tracking (locked after creation)
          </span>
          <div
            className="visibility-toggle"
            role="radiogroup"
            aria-label="Activity tracking preference"
          >
            <button
              type="button"
              role="radio"
              aria-checked={!trackActivity}
              className={`ttl-option${!trackActivity ? ' active' : ''}`}
              onClick={() => setTrackActivity(false)}
              disabled={submitting}
            >
              <strong>Off (No tracking)</strong>
              <span className="option-sub">
                Zero per-user activity rows recorded
              </span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={trackActivity}
              className={`ttl-option${trackActivity ? ' active' : ''}`}
              onClick={() => setTrackActivity(true)}
              disabled={submitting}
            >
              <strong>On (Audit timeline)</strong>
              <span className="option-sub">
                Shows disclosure banner &amp; logs visits, downloads, and edits
              </span>
            </button>
          </div>
          <small className="field-hint">
            For visitor privacy integrity, this choice cannot be changed once
            the room is created.
          </small>
        </div>

        </div>

        <div className="sm-form-panel">
        <div className="form-field">
          <span className="field-label">Invite teammates (optional)</span>
          <div className="invite-form">
            <input
              type="email"
              placeholder="teammate@example.com"
              value={memberEmail}
              onChange={(e) => setMemberEmail(e.target.value)}
              disabled={submitting}
              aria-label="Initial member email"
            />
            <select
              value={memberRole}
              onChange={(e) => setMemberRole(e.target.value as MemberRole)}
              disabled={submitting}
              aria-label="Initial member role"
            >
              <option value="VIEWER">VIEWER</option>
              <option value="EDITOR">EDITOR</option>
            </select>
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={handleAddMember}
              disabled={submitting}
            >
              Add
            </button>
          </div>
          <small className="field-hint">
            Works even if they have not signed into ShareMai yet.
          </small>

          {members.length > 0 && (
            <ul className="member-list compact-list">
              {members.map((item) => (
                <li key={item.email} className="member-item">
                  <span className="member-email">{item.email}</span>
                  <div className="member-actions">
                    <span
                      className={`role-badge role-${item.role.toLowerCase()}`}
                    >
                      {item.role}
                    </span>
                    <button
                      type="button"
                      className="btn-link danger"
                      disabled={submitting}
                      onClick={() => handleRemoveMember(item.email)}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="form-field">
          <span className="field-label">Initial files (optional)</span>
          <FileDropzone
            files={files}
            onChange={setFiles}
            disabled={submitting}
            optional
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
            <span className="progress-label">
              {files.length > 0 ? `Uploading... ${progress}%` : 'Creating room...'}
            </span>
          </div>
        )}

        <div className="form-actions">
          <button type="submit" className="btn-primary" disabled={submitting}>
            {submitting ? 'Creating...' : 'Create room'}
          </button>
          <Link to="/" className="text-link">
            Cancel
          </Link>
        </div>
        </div>
      </form>
    </section>
  );
}

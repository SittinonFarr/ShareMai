import { useEffect, useState, type FormEvent } from 'react';
import { deleteRoom, updateRoomSettings } from '../services/api';

interface RoomSettingsPanelProps {
  roomName: string;
  initialDescription: string;
  initialSearchable: boolean;
  trackActivity: boolean;
  onUpdated: () => Promise<void> | void;
  onDeleted: () => void;
}

export function RoomSettingsPanel({
  roomName,
  initialDescription,
  initialSearchable,
  trackActivity,
  onUpdated,
  onDeleted,
}: RoomSettingsPanelProps) {
  const [description, setDescription] = useState(initialDescription);
  const [isSearchable, setIsSearchable] = useState(initialSearchable);
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingMode, setDeletingMode] = useState<'trash' | 'permanent' | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setDescription(initialDescription);
    setIsSearchable(initialSearchable);
    setPassword('');
  }, [roomName, initialDescription, initialSearchable]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSearchable && !initialSearchable && password.length < 4) {
      setError(
        'Enabling Searchable access requires a Guest Password of at least 4 characters.',
      );
      return;
    }
    if (isSearchable && password.length > 0 && password.length < 4) {
      setError('Guest Password must be at least 4 characters.');
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload: {
        description: string;
        isSearchable: boolean;
        password?: string;
      } = {
        description: description.trim(),
        isSearchable,
      };
      if (isSearchable && password.length >= 4) {
        payload.password = password;
      }
      await updateRoomSettings(roomName, payload);
      setPassword('');
      setNotice('Room settings updated.');
      await onUpdated();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to save room settings.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRoom = async (permanent: boolean) => {
    const confirmed = window.confirm(
      permanent
        ? `Permanently delete room "${roomName}" and all of its files right now? This cannot be undone.`
        : `Move room "${roomName}" to Trash? It will be hidden immediately and can be restored from Dashboard → Trash before permanent purge.`,
    );
    if (!confirmed) {
      return;
    }

    setDeletingMode(permanent ? 'permanent' : 'trash');
    setError(null);
    setNotice(null);
    try {
      await deleteRoom(roomName, { permanent });
      onDeleted();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to delete room.',
      );
      setDeletingMode(null);
    }
  };

  return (
    <div className="workspace-section">
      <h2>Room settings</h2>
      <form className="upload-form" onSubmit={handleSubmit} noValidate>
        <div className="form-field">
          <label htmlFor="settings-description">Room description</label>
          <textarea
            id="settings-description"
            rows={2}
            maxLength={500}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={saving}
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
              aria-checked={!isSearchable}
              className={`ttl-option${!isSearchable ? ' active' : ''}`}
              onClick={() => setIsSearchable(false)}
              disabled={saving}
            >
              <strong>Private</strong>
              <span className="option-sub">Hidden from search</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={isSearchable}
              className={`ttl-option${isSearchable ? ' active' : ''}`}
              onClick={() => setIsSearchable(true)}
              disabled={saving}
            >
              <strong>Searchable</strong>
              <span className="option-sub">Guest Password unlock</span>
            </button>
          </div>
        </div>

        {isSearchable && (
          <div className="form-field">
            <label htmlFor="settings-password">
              {initialSearchable
                ? 'New Guest Password (leave blank to keep current)'
                : 'Guest Password (required)'}
            </label>
            <input
              id="settings-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 4 characters"
              autoComplete="new-password"
              disabled={saving}
            />
          </div>
        )}

        <div className="locked-setting-box">
          <div className="locked-setting-header">
            <span className="field-label" style={{ margin: 0 }}>
              Activity Tracking
            </span>
            <span
              className={`tracking-badge${trackActivity ? '' : ' is-off'}`}
            >
              {trackActivity ? 'Enabled · Locked' : 'Disabled · Locked'}
            </span>
          </div>
          <small className="field-hint">
            Locked permanently at room creation so visitor privacy guarantees
            never silently change.
          </small>
        </div>

        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="alert info" role="status">
            {notice}
          </div>
        )}

        <div className="form-actions">
          <button
            type="submit"
            className="btn-primary btn-compact"
            disabled={saving || deletingMode !== null}
          >
            {saving ? 'Saving...' : 'Save settings'}
          </button>
        </div>
      </form>

      <div className="danger-zone-box">
        <div>
          <strong className="danger-zone-title">Trash &amp; Deletion</strong>
          <p className="danger-zone-text">
            Move this room to Trash for recoverable deletion, or permanently
            purge all stored files and free the room name immediately.
          </p>
        </div>
        <div className="danger-zone-actions">
          <button
            type="button"
            className="btn-secondary btn-compact danger-outline"
            disabled={saving || deletingMode !== null}
            onClick={() => void handleDeleteRoom(false)}
          >
            {deletingMode === 'trash'
              ? 'Moving to Trash...'
              : 'Move Room to Trash'}
          </button>
          <button
            type="button"
            className="btn-secondary btn-compact danger-solid"
            disabled={saving || deletingMode !== null}
            onClick={() => void handleDeleteRoom(true)}
          >
            {deletingMode === 'permanent'
              ? 'Deleting...'
              : 'Delete Permanently Now'}
          </button>
        </div>
      </div>
    </div>
  );
}

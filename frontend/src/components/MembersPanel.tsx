import { useState, type FormEvent } from 'react';
import {
  inviteRoomMember,
  leaveRoom,
  removeRoomMember,
  updateRoomMemberRole,
  type MemberRole,
  type RoomAccessType,
  type RoomMemberItem,
  type RoomRole,
} from '../services/api';
import type { AuthUser } from '../services/authSession';

interface MembersPanelProps {
  roomName: string;
  owner: AuthUser;
  role: RoomRole;
  accessType: RoomAccessType;
  members: RoomMemberItem[];
  onChanged: () => Promise<void> | void;
  onLeftRoom: () => void;
}

export function MembersPanel({
  roomName,
  owner,
  role,
  accessType,
  members,
  onChanged,
  onLeftRoom,
}: MembersPanelProps) {
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<MemberRole>('VIEWER');
  const [busy, setBusy] = useState(false);
  const [pendingMemberId, setPendingMemberId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const isOwner = role === 'OWNER';
  const isInvitedMember = accessType === 'member';

  const handleInvite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = inviteEmail.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }

    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await inviteRoomMember(roomName, email, inviteRole);
      setInviteEmail('');
      setInviteRole('VIEWER');
      setStatus(`Invited ${email} as ${inviteRole}.`);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to invite member.');
    } finally {
      setBusy(false);
    }
  };

  const handleRoleChange = async (member: RoomMemberItem, nextRole: MemberRole) => {
    if (member.role === nextRole) {
      return;
    }
    setPendingMemberId(member.id);
    setError(null);
    setStatus(null);
    try {
      await updateRoomMemberRole(roomName, member.id, nextRole);
      setStatus(`Updated ${member.email} to ${nextRole}.`);
      await onChanged();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to update member role.',
      );
    } finally {
      setPendingMemberId(null);
    }
  };

  const handleRemove = async (member: RoomMemberItem) => {
    setPendingMemberId(member.id);
    setError(null);
    setStatus(null);
    try {
      await removeRoomMember(roomName, member.id);
      setStatus(`Removed ${member.email} from this room.`);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove member.');
    } finally {
      setPendingMemberId(null);
    }
  };

  const handleLeave = async () => {
    setBusy(true);
    setError(null);
    try {
      await leaveRoom(roomName);
      onLeftRoom();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to leave room.');
      setBusy(false);
    }
  };

  return (
    <div className="workspace-section">
      <div className="section-heading-row">
        <div>
          <h2>Members ({members.length + 1})</h2>
          <p className="muted section-subtitle">
            Invited teammates enter directly with their Google account — no guest
            password needed.
          </p>
        </div>
        {isInvitedMember && (
          <button
            type="button"
            className="btn-secondary btn-compact danger-outline"
            disabled={busy}
            onClick={handleLeave}
          >
            {busy ? 'Leaving...' : 'Leave Room'}
          </button>
        )}
      </div>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {status && (
        <div className="alert info" role="status">
          {status}
        </div>
      )}

      {isOwner && (
        <form className="invite-form" onSubmit={handleInvite} noValidate>
          <input
            type="email"
            placeholder="teammate@example.com"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            disabled={busy}
            aria-label="Teammate email"
            required
          />
          <select
            value={inviteRole}
            onChange={(e) => setInviteRole(e.target.value as MemberRole)}
            disabled={busy}
            aria-label="Member role"
          >
            <option value="VIEWER">VIEWER</option>
            <option value="EDITOR">EDITOR</option>
          </select>
          <button type="submit" className="btn-primary btn-compact" disabled={busy}>
            {busy ? 'Inviting...' : 'Invite'}
          </button>
        </form>
      )}

      <ul className="member-list">
        <li className="member-item">
          <div className="member-identity">
            <span className="member-name">{owner.displayName}</span>
            <span className="member-email">{owner.email}</span>
          </div>
          <span className="role-badge role-owner">OWNER</span>
        </li>

        {members.map((member) => {
          const itemBusy = pendingMemberId === member.id;
          return (
            <li key={member.id} className="member-item">
              <div className="member-identity">
                <span className="member-name">
                  {member.displayName ?? 'Pending first sign-in'}
                </span>
                <span className="member-email">{member.email}</span>
              </div>

              <div className="member-actions">
                {isOwner ? (
                  <>
                    <select
                      className="role-select"
                      value={member.role}
                      disabled={itemBusy}
                      aria-label={`Role for ${member.email}`}
                      onChange={(e) =>
                        handleRoleChange(member, e.target.value as MemberRole)
                      }
                    >
                      <option value="VIEWER">VIEWER</option>
                      <option value="EDITOR">EDITOR</option>
                    </select>
                    <button
                      type="button"
                      className="btn-link danger"
                      disabled={itemBusy}
                      onClick={() => handleRemove(member)}
                    >
                      Remove
                    </button>
                  </>
                ) : (
                  <span
                    className={`role-badge role-${member.role.toLowerCase()}`}
                  >
                    {member.role}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

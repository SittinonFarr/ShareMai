import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  filterRoomFiles,
  filterRooms,
  getDashboardTab,
  getFirstName,
  getRoleTone,
  getRoomInitials,
  getRoomViewTab,
} from '../src/utils/workspaceView.ts';

describe('workspaceView helpers', () => {
  it('resolves dashboard tab from URL search params', () => {
    assert.equal(getDashboardTab(''), 'active');
    assert.equal(getDashboardTab('?tab=active'), 'active');
    assert.equal(getDashboardTab('?tab=trash'), 'trash');
    assert.equal(getDashboardTab('?tab=unknown'), 'active');
  });

  it('resolves room view tab respecting role permissions', () => {
    assert.equal(getRoomViewTab('?tab=manage', false, false, false), 'files');
    assert.equal(getRoomViewTab('?tab=settings', true, false, false), 'files');
    assert.equal(getRoomViewTab('?tab=members', true, false, false), 'members');
    assert.equal(getRoomViewTab('?tab=manage', true, true, false), 'members');
    assert.equal(getRoomViewTab('?tab=settings', true, true, false), 'settings');
    assert.equal(getRoomViewTab('?tab=activity', true, true, false), 'files');
    assert.equal(getRoomViewTab('?tab=activity', true, true, true), 'activity');
  });

  it('filters rooms by name, description, or owner case-insensitively', () => {
    const rooms = [
      {
        name: 'sprint-4-assets',
        description: 'Design handoff',
        owner: { displayName: 'Alice Lin', email: 'alice@sharemai.local' },
      },
      {
        name: 'client-portal',
        description: 'Invoice PDFs',
        owner: { displayName: 'Bob Chan', email: 'bob@sharemai.local' },
      },
    ];
    assert.equal(filterRooms(rooms, '').length, 2);
    assert.equal(filterRooms(rooms, 'SPRINT').length, 1);
    assert.equal(filterRooms(rooms, 'invoice')[0].name, 'client-portal');
    assert.equal(filterRooms(rooms, 'bob@')[0].name, 'client-portal');
  });

  it('filters room files by name, description, or mime type', () => {
    const files = [
      { originalName: 'Spec.pdf', description: 'Final', mimeType: 'application/pdf' },
      { originalName: 'wireframe.png', description: 'UI draft', mimeType: 'image/png' },
    ];
    assert.equal(filterRoomFiles(files, '  ').length, 2);
    assert.equal(filterRoomFiles(files, 'image/')[0].originalName, 'wireframe.png');
    assert.equal(filterRoomFiles(files, 'final')[0].originalName, 'Spec.pdf');
  });

  it('derives short greeting name and 2-character room initials', () => {
    assert.equal(getFirstName('Sittinon Dormae', 's@example.com'), 'Sittinon');
    assert.equal(getFirstName('  ', 'alice@example.com'), 'alice');
    assert.equal(getRoomInitials('sprint-4-assets'), 'S4');
    assert.equal(getRoomInitials('capstone'), 'CA');
    assert.equal(getRoomInitials('q4_docs'), 'QD');
    assert.equal(getRoleTone('OWNER'), 'blue');
    assert.equal(getRoleTone('EDITOR'), 'mint');
    assert.equal(getRoleTone('VIEWER'), 'neutral');
  });
});

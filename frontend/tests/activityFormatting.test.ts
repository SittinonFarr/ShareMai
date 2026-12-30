import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatActivityActionLabel,
  formatActivityDetail,
} from '../src/utils/activityFormatting.ts';

describe('activityFormatting helpers', () => {
  it('formats human-readable activity action labels', () => {
    assert.equal(formatActivityActionLabel('ACCESS_DENIED'), 'Access denied');
    assert.equal(formatActivityActionLabel('ROOM_VIEWED'), 'Room visited');
  });

  it('formats metadata details for role changes and file renames', () => {
    assert.equal(
      formatActivityDetail('MEMBER_ROLE_CHANGED', {
        targetEmail: 'bob@sharemai.local',
        previousRole: 'VIEWER',
        newRole: 'EDITOR',
      }),
      'bob@sharemai.local: VIEWER → EDITOR',
    );
    assert.equal(
      formatActivityDetail('FILE_UPDATED', {
        previousName: 'draft.txt',
        originalName: 'final.txt',
      }),
      'Renamed "draft.txt" → "final.txt"',
    );
  });
});

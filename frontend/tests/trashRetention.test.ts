import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatTrashTimeRemaining,
  getTotalTrashCount,
} from '../src/utils/trashRetention.ts';

describe('trashRetention helpers', () => {
  it('formats remaining retention time across seconds, minutes, hours, and days', () => {
    const now = Date.parse('2026-12-30T12:00:00.000Z');

    assert.deepEqual(
      formatTrashTimeRemaining('2026-12-30T12:00:45.000Z', now),
      { label: '45s left', expired: false },
    );
    assert.deepEqual(
      formatTrashTimeRemaining('2026-12-30T12:04:30.000Z', now),
      { label: '4m 30s left', expired: false },
    );
    assert.deepEqual(
      formatTrashTimeRemaining('2026-12-30T14:15:00.000Z', now),
      { label: '2h 15m left', expired: false },
    );
    assert.deepEqual(
      formatTrashTimeRemaining('2027-01-01T15:00:00.000Z', now),
      { label: '2d 3h left', expired: false },
    );
  });

  it('marks elapsed or invalid purgeAfter timestamps as expired', () => {
    const now = Date.parse('2026-12-30T12:05:00.000Z');
    assert.deepEqual(
      formatTrashTimeRemaining('2026-12-30T12:05:00.000Z', now),
      { label: 'Scheduled for purge', expired: true },
    );
    assert.deepEqual(
      formatTrashTimeRemaining('2026-12-30T12:04:00.000Z', now),
      { label: 'Scheduled for purge', expired: true },
    );
    assert.deepEqual(formatTrashTimeRemaining('not-a-date', now), {
      label: 'Scheduled for purge',
      expired: true,
    });
  });

  it('counts total trashed rooms and files', () => {
    assert.equal(getTotalTrashCount(undefined), 0);
    assert.equal(getTotalTrashCount({ rooms: [{}, {}], files: [{}] }), 3);
  });
});

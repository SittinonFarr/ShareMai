import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  INBOX_MIN_REFRESH_GAP_MS,
  INBOX_POLL_INTERVAL_MS,
  formatUnreadBadge,
  shouldPollInbox,
  shouldTriggerFocusRefresh,
} from '../src/utils/inboxPolling.ts';

describe('inboxPolling helpers', () => {
  it('polls every 15s only when authenticated and tab is visible', () => {
    assert.equal(INBOX_POLL_INTERVAL_MS, 15_000);
    assert.equal(shouldPollInbox('visible', true), true);
    assert.equal(shouldPollInbox('hidden', true), false);
    assert.equal(shouldPollInbox('visible', false), false);
  });

  it('throttles rapid focus/visibility refreshes within the minimum gap', () => {
    assert.equal(
      shouldTriggerFocusRefresh(5_000, 4_000, INBOX_MIN_REFRESH_GAP_MS),
      false,
    );
    assert.equal(
      shouldTriggerFocusRefresh(6_000, 4_000, INBOX_MIN_REFRESH_GAP_MS),
      true,
    );
  });

  it('formats unread badge counts cleanly', () => {
    assert.equal(formatUnreadBadge(0), null);
    assert.equal(formatUnreadBadge(-3), null);
    assert.equal(formatUnreadBadge(5), '5');
    assert.equal(formatUnreadBadge(99), '99');
    assert.equal(formatUnreadBadge(120), '99+');
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildLoginRedirectUrl,
  sanitizeRedirectPath,
} from '../src/utils/authRedirect.ts';
import { getUserInitials } from '../src/utils/userDisplay.ts';

describe('authRedirect', () => {
  describe('sanitizeRedirectPath', () => {
    it('preserves valid internal deep links with query and hash', () => {
      assert.equal(
        sanitizeRedirectPath('/folder/project-alpha?view=list#files'),
        '/folder/project-alpha?view=list#files',
      );
      assert.equal(sanitizeRedirectPath('/upload'), '/upload');
    });

    it('falls back to root for external URLs, protocol-relative URLs, or empty values', () => {
      assert.equal(sanitizeRedirectPath(undefined), '/');
      assert.equal(sanitizeRedirectPath(null), '/');
      assert.equal(sanitizeRedirectPath(''), '/');
      assert.equal(sanitizeRedirectPath('https://evil.example/steal'), '/');
      assert.equal(sanitizeRedirectPath('//evil.example/steal'), '/');
    });

    it('prevents redirect loops back to /login', () => {
      assert.equal(sanitizeRedirectPath('/login'), '/');
      assert.equal(sanitizeRedirectPath('/login?redirect=%2Fupload'), '/');
    });
  });

  describe('buildLoginRedirectUrl', () => {
    it('returns plain /login for root path', () => {
      assert.equal(buildLoginRedirectUrl('/', '', ''), '/login');
    });

    it('encodes deep-link paths into the redirect query parameter', () => {
      assert.equal(
        buildLoginRedirectUrl('/folder/team-docs', '?tab=files', '#top'),
        '/login?redirect=%2Ffolder%2Fteam-docs%3Ftab%3Dfiles%23top',
      );
    });
  });

  describe('getUserInitials', () => {
    it('extracts two-letter initials from full name or single word', () => {
      assert.equal(getUserInitials('Alice Wonderland', 'alice@example.com'), 'AW');
      assert.equal(getUserInitials('Bob', 'bob@sharemai.local'), 'BO');
      assert.equal(getUserInitials('', 'charlie@sharemai.local'), 'CH');
    });
  });
});

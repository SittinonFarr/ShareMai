import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatShortSha256,
  getSafePreviewCategory,
  hasScanningFiles,
} from '../src/utils/filePreview.ts';

describe('filePreview helpers', () => {
  it('classifies safe preview categories and never classifies HTML/SVG as inline previewable', () => {
    assert.equal(getSafePreviewCategory('image/png', 'pic.png', false), 'image');
    assert.equal(getSafePreviewCategory('application/pdf', 'spec.pdf', false), 'pdf');
    assert.equal(getSafePreviewCategory('text/plain', 'notes.txt', true), 'text');
    assert.equal(getSafePreviewCategory('application/octet-stream', 'data.csv', false), 'text');
    assert.equal(getSafePreviewCategory('text/html', 'page.html', false), 'none');
    assert.equal(getSafePreviewCategory('image/svg+xml', 'icon.svg', false), 'none');
    assert.equal(getSafePreviewCategory('application/zip', 'bundle.zip', false), 'none');
  });

  it('shortens 64-char SHA-256 hashes cleanly and detects SCANNING files', () => {
    const hash = '0123456789abcdef'.repeat(4);
    assert.equal(formatShortSha256(hash), '0123456789ab…89abcdef');
    assert.equal(formatShortSha256(null), '');

    assert.equal(hasScanningFiles([{ scanStatus: 'VERIFIED' }]), false);
    assert.equal(
      hasScanningFiles([{ scanStatus: 'VERIFIED' }, { scanStatus: 'SCANNING' }]),
      true,
    );
  });
});

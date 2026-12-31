import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  MAX_PREVIEW_SNIPPET_BYTES,
  inspectFileBuffer,
} from './inspector';

describe('file-inspector Magic-Byte, SHA-256 & Preview Engine', () => {
  it('verifies a real PNG image, computes exact SHA-256, and produces a resized WebP thumbnail', async () => {
    const pngBuffer = await sharp({
      create: {
        width: 800,
        height: 600,
        channels: 4,
        background: { r: 29, g: 111, b: 184, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const expectedSha = createHash('sha256').update(pngBuffer).digest('hex');

    const res = await inspectFileBuffer({
      buffer: pngBuffer,
      originalName: 'diagram.png',
      declaredMimeType: 'image/png',
      folderId: 'folder-1',
      fileId: 'file-1',
    });

    assert.equal(res.scanStatus, 'VERIFIED');
    assert.equal(res.scanReason, null);
    assert.equal(res.sha256, expectedSha);
    assert.equal(res.previewKey, 'previews/folder-1/file-1.webp');
    assert.ok(res.thumbnailBuffer);

    const thumbMeta = await sharp(res.thumbnailBuffer).metadata();
    assert.equal(thumbMeta.format, 'webp');
    assert.ok((thumbMeta.width ?? 0) <= 480);
  });

  it('verifies valid JPEG and PDF files by Magic Bytes', async () => {
    const jpegBuffer = await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 3,
        background: { r: 255, g: 200, b: 100 },
      },
    })
      .jpeg()
      .toBuffer();

    const jpgRes = await inspectFileBuffer({
      buffer: jpegBuffer,
      originalName: 'photo.jpg',
      declaredMimeType: 'image/jpeg',
      folderId: 'folder-1',
      fileId: 'file-jpg',
    });
    assert.equal(jpgRes.scanStatus, 'VERIFIED');
    assert.equal(jpgRes.previewKey, 'previews/folder-1/file-jpg.webp');

    const pdfBuffer = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');
    const pdfRes = await inspectFileBuffer({
      buffer: pdfBuffer,
      originalName: 'spec.pdf',
      declaredMimeType: 'application/pdf',
      folderId: 'folder-1',
      fileId: 'file-pdf',
    });
    assert.equal(pdfRes.scanStatus, 'VERIFIED');
    assert.equal(pdfRes.previewKey, null);
  });

  it('verifies plain text files and caps previewSnippet to <= 8 KB UTF-8', async () => {
    const longText = Buffer.from('A'.repeat(12_000), 'utf8');
    const res = await inspectFileBuffer({
      buffer: longText,
      originalName: 'notes.txt',
      declaredMimeType: 'text/plain',
      folderId: 'folder-1',
      fileId: 'file-txt',
    });

    assert.equal(res.scanStatus, 'VERIFIED');
    assert.ok(res.previewSnippet);
    assert.ok(
      Buffer.byteLength(res.previewSnippet, 'utf8') <= MAX_PREVIEW_SNIPPET_BYTES,
    );
  });

  it('quarantines spoofed .png files containing HTML/script or executable bytes', async () => {
    const htmlSpoof = await inspectFileBuffer({
      buffer: Buffer.from('<html><body><script>alert(1)</script></body></html>'),
      originalName: 'fake.png',
      declaredMimeType: 'image/png',
      folderId: 'folder-1',
      fileId: 'file-spoof-html',
    });
    assert.equal(htmlSpoof.scanStatus, 'QUARANTINED');
    assert.equal(htmlSpoof.previewKey, null);
    assert.ok(htmlSpoof.scanReason);

    const peSpoof = await inspectFileBuffer({
      buffer: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]),
      originalName: 'fake.png',
      declaredMimeType: 'image/png',
      folderId: 'folder-1',
      fileId: 'file-spoof-exe',
    });
    assert.equal(peSpoof.scanStatus, 'QUARANTINED');
    assert.match(peSpoof.scanReason ?? '', /executable/i);

    const elfSpoof = await inspectFileBuffer({
      buffer: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]),
      originalName: 'fake.pdf',
      declaredMimeType: 'application/pdf',
      folderId: 'folder-1',
      fileId: 'file-spoof-elf',
    });
    assert.equal(elfSpoof.scanStatus, 'QUARANTINED');
    assert.match(elfSpoof.scanReason ?? '', /ELF/i);
  });

  it('quarantines raw HTML and SVG files outright', async () => {
    const svgRes = await inspectFileBuffer({
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      originalName: 'icon.svg',
      declaredMimeType: 'image/svg+xml',
      folderId: 'folder-1',
      fileId: 'file-svg',
    });
    assert.equal(svgRes.scanStatus, 'QUARANTINED');

    const textHtmlSpoof = await inspectFileBuffer({
      buffer: Buffer.from('<!DOCTYPE html><html><script>xss()</script></html>'),
      originalName: 'readme.txt',
      declaredMimeType: 'text/plain',
      folderId: 'folder-1',
      fileId: 'file-html-in-txt',
    });
    assert.equal(textHtmlSpoof.scanStatus, 'QUARANTINED');
  });

  it('quarantines MIME-vs-extension image conflicts and allows Markdown prose mentioning <script>', async () => {
    const pngBuffer = await sharp({
      create: {
        width: 32,
        height: 32,
        channels: 4,
        background: { r: 20, g: 120, b: 200, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const conflict = await inspectFileBuffer({
      buffer: pngBuffer,
      originalName: 'photo.png',
      declaredMimeType: 'image/jpeg',
      folderId: 'folder-1',
      fileId: 'file-conflict',
    });
    assert.equal(conflict.scanStatus, 'QUARANTINED');
    assert.match(conflict.scanReason ?? '', /conflicts with file extension/i);

    const mdDoc = await inspectFileBuffer({
      buffer: Buffer.from('# Guide\nEscape <script> in safe previews.\n', 'utf8'),
      originalName: 'guide.md',
      declaredMimeType: 'text/markdown',
      folderId: 'folder-1',
      fileId: 'file-md',
    });
    assert.equal(mdDoc.scanStatus, 'VERIFIED');
    assert.match(mdDoc.previewSnippet ?? '', /<script>/);
  });
});

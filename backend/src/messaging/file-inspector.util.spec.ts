import { createHash } from 'node:crypto';
import sharp from 'sharp';
import {
  MAX_PREVIEW_SNIPPET_BYTES,
  inspectFileBuffer,
} from './file-inspector.util';

describe('file-inspector.util (backend local inspector)', () => {
  it('verifies valid PNG, computes exact SHA-256, and generates WebP thumbnail', async () => {
    const pngBuffer = await sharp({
      create: {
        width: 640,
        height: 480,
        channels: 4,
        background: { r: 29, g: 111, b: 184, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const result = await inspectFileBuffer({
      buffer: pngBuffer,
      originalName: 'photo.png',
      declaredMimeType: 'image/png',
      folderId: 'folder-1',
      fileId: 'file-1',
    });

    expect(result.scanStatus).toBe('VERIFIED');
    expect(result.scanReason).toBeNull();
    expect(result.sha256).toBe(
      createHash('sha256').update(pngBuffer).digest('hex'),
    );
    expect(result.previewKey).toBe('previews/folder-1/file-1.webp');
    expect(result.thumbnailBuffer).not.toBeNull();

    const meta = await sharp(result.thumbnailBuffer!).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBeLessThanOrEqual(480);
  });

  it('verifies PDF and plain text files (with <= 8 KB UTF-8 snippet)', async () => {
    const pdfRes = await inspectFileBuffer({
      buffer: Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF'),
      originalName: 'doc.pdf',
      declaredMimeType: 'application/pdf',
      folderId: 'f1',
      fileId: 'pdf1',
    });
    expect(pdfRes.scanStatus).toBe('VERIFIED');
    expect(pdfRes.previewKey).toBeNull();

    const txtRes = await inspectFileBuffer({
      buffer: Buffer.from('Hello '.repeat(2500), 'utf8'),
      originalName: 'notes.md',
      declaredMimeType: 'text/markdown',
      folderId: 'f1',
      fileId: 'txt1',
    });
    expect(txtRes.scanStatus).toBe('VERIFIED');
    expect(txtRes.previewSnippet).toBeTruthy();
    expect(Buffer.byteLength(txtRes.previewSnippet!, 'utf8')).toBeLessThanOrEqual(
      MAX_PREVIEW_SNIPPET_BYTES,
    );
  });

  it('quarantines spoofed .png containing HTML or PE/ELF executable bytes and blocks SVG', async () => {
    const htmlSpoof = await inspectFileBuffer({
      buffer: Buffer.from('<html><script>alert(1)</script></html>'),
      originalName: 'fake.png',
      declaredMimeType: 'image/png',
      folderId: 'f1',
      fileId: 'bad1',
    });
    expect(htmlSpoof.scanStatus).toBe('QUARANTINED');

    const exeSpoof = await inspectFileBuffer({
      buffer: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]),
      originalName: 'fake.png',
      declaredMimeType: 'image/png',
      folderId: 'f1',
      fileId: 'bad2',
    });
    expect(exeSpoof.scanStatus).toBe('QUARANTINED');

    const svgRes = await inspectFileBuffer({
      buffer: Buffer.from('<svg onload="alert(1)"></svg>'),
      originalName: 'vector.svg',
      declaredMimeType: 'image/svg+xml',
      folderId: 'f1',
      fileId: 'bad3',
    });
    expect(svgRes.scanStatus).toBe('QUARANTINED');
  });

  it('quarantines declared MIME vs extension image conflicts and allows plain Markdown mentioning <script>', async () => {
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

    const conflictRes = await inspectFileBuffer({
      buffer: pngBuffer,
      originalName: 'photo.png',
      declaredMimeType: 'image/jpeg',
      folderId: 'f1',
      fileId: 'conflict1',
    });
    expect(conflictRes.scanStatus).toBe('QUARANTINED');
    expect(conflictRes.scanReason).toMatch(/conflicts with file extension/i);

    const docsRes = await inspectFileBuffer({
      buffer: Buffer.from(
        '# Security Guide\nNever inject raw <script> tags into HTML.\n',
        'utf8',
      ),
      originalName: 'guide.md',
      declaredMimeType: 'text/markdown',
      folderId: 'f1',
      fileId: 'docs1',
    });
    expect(docsRes.scanStatus).toBe('VERIFIED');
    expect(docsRes.previewSnippet).toContain('<script>');
  });
});

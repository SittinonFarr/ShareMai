import { createHash } from 'node:crypto';
import * as path from 'node:path';
import sharp from 'sharp';

export const MAX_PREVIEW_SNIPPET_BYTES = 8 * 1024; // 8 KB UTF-8 text excerpt
export const THUMBNAIL_MAX_DIMENSION = 480;

export type ScanStatus = 'VERIFIED' | 'QUARANTINED';

export interface InspectFileInput {
  buffer: Buffer;
  originalName: string;
  declaredMimeType: string;
  folderId: string;
  fileId: string;
}

export interface FileInspectionOutcome {
  scanStatus: ScanStatus;
  scanReason: string | null;
  sha256: string;
  previewKey: string | null;
  previewSnippet: string | null;
  thumbnailBuffer: Buffer | null;
}

const BLOCKED_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.svgz',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.tsx',
  '.exe',
  '.dll',
  '.bat',
  '.cmd',
  '.sh',
  '.bash',
  '.ps1',
  '.msi',
  '.com',
  '.scr',
  '.vbs',
  '.jar',
  '.php',
]);

const BLOCKED_MIME_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/ecmascript',
  'application/x-msdownload',
  'application/x-dosexec',
  'application/x-executable',
  'application/x-sh',
  'application/x-bat',
  'application/x-php',
]);

const SAFE_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const TEXT_PREVIEW_EXTENSIONS = new Set(['.txt', '.md', '.json', '.csv']);
const TEXT_PREVIEW_MIME_TYPES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
]);

const ACTIVE_MARKUP_REGEX =
  /^\s*(?:<!doctype\s+html\b|<html\b|<head\b|<body\b|<script\b|<svg\b|<iframe\b|<\?xml[\s\S]{0,256}<svg\b)/i;

const EMBEDDED_SCRIPT_REGEX = /<script\b|<svg\b[^>]*onload\s*=|<!doctype\s+html\b|<html\b/i;

function normalizeMime(mime: string): string {
  return mime.split(';')[0]?.trim().toLowerCase() || 'application/octet-stream';
}

function getExtension(originalName: string): string {
  return path.extname(originalName.trim()).toLowerCase();
}

function hasMagicBytes(buffer: Buffer, bytes: readonly number[], offset = 0): boolean {
  if (buffer.length < offset + bytes.length) {
    return false;
  }
  for (let i = 0; i < bytes.length; i += 1) {
    if (buffer[offset + i] !== bytes[i]) {
      return false;
    }
  }
  return true;
}

function isPng(buffer: Buffer): boolean {
  return hasMagicBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
}

function isJpeg(buffer: Buffer): boolean {
  return hasMagicBytes(buffer, [0xff, 0xd8, 0xff]);
}

function isGif(buffer: Buffer): boolean {
  return (
    hasMagicBytes(buffer, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    hasMagicBytes(buffer, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  );
}

function isWebp(buffer: Buffer): boolean {
  return (
    hasMagicBytes(buffer, [0x52, 0x49, 0x46, 0x46], 0) &&
    hasMagicBytes(buffer, [0x57, 0x45, 0x42, 0x50], 8)
  );
}

function isPdf(buffer: Buffer): boolean {
  return hasMagicBytes(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
}

function isZip(buffer: Buffer): boolean {
  return (
    hasMagicBytes(buffer, [0x50, 0x4b, 0x03, 0x04]) ||
    hasMagicBytes(buffer, [0x50, 0x4b, 0x05, 0x06])
  );
}

function detectExecutableOrScriptSignature(buffer: Buffer): string | null {
  if (hasMagicBytes(buffer, [0x4d, 0x5a])) {
    return 'Blocked Windows PE executable signature (MZ)';
  }
  if (hasMagicBytes(buffer, [0x7f, 0x45, 0x4c, 0x46])) {
    return 'Blocked Linux ELF executable signature';
  }
  if (
    hasMagicBytes(buffer, [0xfe, 0xed, 0xfa, 0xce]) ||
    hasMagicBytes(buffer, [0xfe, 0xed, 0xfa, 0xcf]) ||
    hasMagicBytes(buffer, [0xce, 0xfa, 0xed, 0xfe]) ||
    hasMagicBytes(buffer, [0xcf, 0xfa, 0xed, 0xfe]) ||
    hasMagicBytes(buffer, [0xca, 0xfe, 0xba, 0xbe])
  ) {
    return 'Blocked Mach-O executable signature';
  }
  if (hasMagicBytes(buffer, [0x23, 0x21])) {
    return 'Blocked shell script shebang signature (#!)';
  }
  return null;
}

function detectActiveWebMarkup(buffer: Buffer): string | null {
  const sample = buffer.subarray(0, 4096).toString('utf8').replace(/^\uFEFF/, '');
  if (ACTIVE_MARKUP_REGEX.test(sample) || EMBEDDED_SCRIPT_REGEX.test(sample)) {
    return 'Blocked active HTML, SVG, or script content';
  }
  return null;
}

function isSafeUtf8Text(buffer: Buffer): boolean {
  // Reject NUL bytes (binary masquerading as text)
  if (buffer.includes(0x00)) {
    return false;
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return true;
  } catch {
    return false;
  }
}

export function extractUtf8Snippet(
  buffer: Buffer,
  maxBytes = MAX_PREVIEW_SNIPPET_BYTES,
): string {
  const raw = buffer.toString('utf8').replace(/^\uFEFF/, '');
  if (Buffer.byteLength(raw, 'utf8') <= maxBytes) {
    return raw;
  }

  let end = Math.min(raw.length, maxBytes);
  while (end > 0 && Buffer.byteLength(raw.slice(0, end), 'utf8') > maxBytes) {
    end -= 1;
  }
  return raw.slice(0, end);
}

type SafeImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

const IMAGE_EXT_TO_MIME: Record<string, SafeImageMime> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function resolveExpectedImageMime(
  declaredMime: string,
  ext: string,
): { expected: SafeImageMime | null; mismatchReason: string | null } {
  const mimeFromDeclared = SAFE_IMAGE_MIME_TYPES.has(declaredMime)
    ? (declaredMime as SafeImageMime)
    : null;
  const mimeFromExt = IMAGE_EXT_TO_MIME[ext] ?? null;

  if (mimeFromDeclared && mimeFromExt && mimeFromDeclared !== mimeFromExt) {
    return {
      expected: null,
      mismatchReason: `Declared MIME type (${mimeFromDeclared}) conflicts with file extension (${ext})`,
    };
  }

  return {
    expected: mimeFromDeclared ?? mimeFromExt,
    mismatchReason: null,
  };
}

function detectHtmlOrSvgDocumentProlog(buffer: Buffer): string | null {
  const head = buffer
    .subarray(0, Math.min(buffer.length, 512))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase();
  if (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<svg')
  ) {
    return 'Blocked active HTML or SVG document disguised as plain text';
  }
  return null;
}

export async function inspectFileBuffer(
  input: InspectFileInput,
): Promise<FileInspectionOutcome> {
  const { buffer, originalName, declaredMimeType, folderId, fileId } = input;
  const sha256 = createHash('sha256').update(buffer).digest('hex');

  const quarantine = (reason: string): FileInspectionOutcome => ({
    scanStatus: 'QUARANTINED',
    scanReason: reason.slice(0, 255),
    sha256,
    previewKey: null,
    previewSnippet: null,
    thumbnailBuffer: null,
  });

  if (buffer.length === 0) {
    return quarantine('Empty file payload is not allowed');
  }

  const ext = getExtension(originalName);
  const declaredMime = normalizeMime(declaredMimeType);

  if (BLOCKED_EXTENSIONS.has(ext)) {
    return quarantine(`Blocked file extension: ${ext}`);
  }
  if (BLOCKED_MIME_TYPES.has(declaredMime)) {
    return quarantine(`Blocked MIME type: ${declaredMime}`);
  }

  const execSignatureError = detectExecutableOrScriptSignature(buffer);
  if (execSignatureError) {
    return quarantine(execSignatureError);
  }

  const { expected: expectedImageMime, mismatchReason } =
    resolveExpectedImageMime(declaredMime, ext);
  if (mismatchReason) {
    return quarantine(mismatchReason);
  }

  const isDeclaredPdf = declaredMime === 'application/pdf' || ext === '.pdf';
  const isDeclaredZip =
    declaredMime === 'application/zip' ||
    ext === '.zip' ||
    ext === '.docx' ||
    ext === '.xlsx' ||
    ext === '.pptx';
  const isTextPreviewable =
    TEXT_PREVIEW_EXTENSIONS.has(ext) ||
    TEXT_PREVIEW_MIME_TYPES.has(declaredMime);

  // Non-text files (images, PDFs, binaries) must never carry active web markup;
  // explicit plain-text/code files may mention <script> in docs (rendered escaped in <pre>),
  // but full HTML/SVG documents disguised as .txt are still quarantined.
  if (isTextPreviewable && !expectedImageMime && !isDeclaredPdf && !isDeclaredZip) {
    const prologError = detectHtmlOrSvgDocumentProlog(buffer);
    if (prologError) {
      return quarantine(prologError);
    }
  } else {
    const markupError = detectActiveWebMarkup(buffer);
    if (markupError) {
      return quarantine(markupError);
    }
  }

  if (expectedImageMime) {
    const matches =
      (expectedImageMime === 'image/png' && isPng(buffer)) ||
      (expectedImageMime === 'image/jpeg' && isJpeg(buffer)) ||
      (expectedImageMime === 'image/webp' && isWebp(buffer)) ||
      (expectedImageMime === 'image/gif' && isGif(buffer));

    if (!matches) {
      return quarantine(
        `Magic bytes do not match declared ${expectedImageMime} image`,
      );
    }

    try {
      const thumbnailBuffer = await sharp(buffer, { limitInputPixels: 25_000_000 })
        .rotate()
        .resize({
          width: THUMBNAIL_MAX_DIMENSION,
          height: THUMBNAIL_MAX_DIMENSION,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 80 })
        .toBuffer();

      return {
        scanStatus: 'VERIFIED',
        scanReason: null,
        sha256,
        previewKey: `previews/${folderId}/${fileId}.webp`,
        previewSnippet: null,
        thumbnailBuffer,
      };
    } catch {
      return quarantine('Invalid or corrupted image payload');
    }
  }

  if (isDeclaredPdf) {
    if (!isPdf(buffer)) {
      return quarantine('Magic bytes do not match declared PDF document');
    }
    return {
      scanStatus: 'VERIFIED',
      scanReason: null,
      sha256,
      previewKey: null,
      previewSnippet: null,
      thumbnailBuffer: null,
    };
  }

  if (isDeclaredZip) {
    if (!isZip(buffer)) {
      return quarantine('Magic bytes do not match declared archive/office file');
    }
    return {
      scanStatus: 'VERIFIED',
      scanReason: null,
      sha256,
      previewKey: null,
      previewSnippet: null,
      thumbnailBuffer: null,
    };
  }

  if (isTextPreviewable) {
    if (!isSafeUtf8Text(buffer)) {
      return quarantine('Text file contains invalid UTF-8 or binary NUL bytes');
    }
    return {
      scanStatus: 'VERIFIED',
      scanReason: null,
      sha256,
      previewKey: null,
      previewSnippet: extractUtf8Snippet(buffer),
      thumbnailBuffer: null,
    };
  }

  return {
    scanStatus: 'VERIFIED',
    scanReason: null,
    sha256,
    previewKey: null,
    previewSnippet: null,
    thumbnailBuffer: null,
  };
}

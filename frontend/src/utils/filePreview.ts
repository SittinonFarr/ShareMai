export type SafePreviewCategory = 'image' | 'pdf' | 'text' | 'none';

const SAFE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.json', '.csv']);
const TEXT_MIMES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
]);

export function getSafePreviewCategory(
  mimeType: string,
  originalName: string,
  hasSnippet: boolean,
): SafePreviewCategory {
  const mime = mimeType.split(';')[0]?.trim().toLowerCase() || '';
  if (SAFE_IMAGE_MIMES.has(mime)) {
    return 'image';
  }
  if (mime === 'application/pdf') {
    return 'pdf';
  }
  const dotIdx = originalName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? originalName.slice(dotIdx).toLowerCase() : '';
  if (hasSnippet || TEXT_EXTENSIONS.has(ext) || TEXT_MIMES.has(mime)) {
    return 'text';
  }
  return 'none';
}

export function formatShortSha256(sha256: string | null | undefined): string {
  if (!sha256) {
    return '';
  }
  const clean = sha256.trim();
  if (clean.length <= 16) {
    return clean;
  }
  return `${clean.slice(0, 12)}…${clean.slice(-8)}`;
}

export function hasScanningFiles(
  files: ReadonlyArray<{ scanStatus: string }>,
): boolean {
  return files.some((file) => file.scanStatus === 'SCANNING');
}

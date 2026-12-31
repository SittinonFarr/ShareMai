import { SAFE_INLINE_PREVIEW_MIME_TYPES } from '../common/constants';

const SAFE_PREVIEW_SET = new Set<string>(SAFE_INLINE_PREVIEW_MIME_TYPES);

export function normalizeSafePreviewMimeType(contentType: string): string {
  const normalizedType = contentType.split(';')[0]?.trim().toLowerCase() || '';
  if (!SAFE_PREVIEW_SET.has(normalizedType)) {
    throw new Error(`Unsafe inline preview MIME type: ${contentType}`);
  }
  return normalizedType;
}

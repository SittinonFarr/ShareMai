function truncatePreservingExt(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  const dotIndex = value.lastIndexOf('.');
  if (dotIndex > 0 && dotIndex > value.length - 16) {
    const ext = value.slice(dotIndex);
    if (ext.length < maxLength) {
      return `${value.slice(0, maxLength - ext.length)}${ext}`;
    }
  }
  return value.slice(0, maxLength);
}

export function sanitizeOriginalName(rawName: string): string {
  const withoutPaths = rawName.split(/[/\\]/).pop() ?? '';
  const cleaned = withoutPaths
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[";]/g, '')
    .trim();

  if (!cleaned) {
    return 'file';
  }
  return truncatePreservingExt(cleaned, 255);
}

export function toSafeStorageSlug(rawName: string): string {
  const base = sanitizeOriginalName(rawName);
  const slug = base
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+(\.[a-zA-Z0-9]+)$/g, '$1')
    .replace(/^[._-]+|[._-]+$/g, '');

  if (!slug) {
    return 'file';
  }
  return truncatePreservingExt(slug, 100);
}

export function buildAttachmentContentDisposition(rawName: string): string {
  const sanitized = sanitizeOriginalName(rawName);
  const asciiFallback =
    sanitized
      .replace(/[\\";]/g, '_')
      .replace(/[^\x20-\x7e]/g, '_')
      .trim() || 'file';
  const rfc5987Encoded = encodeURIComponent(sanitized).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${rfc5987Encoded}`;
}

import * as path from 'node:path';

export function resolveSafeLocalPath(rootDir: string, key: string): string {
  if (
    !key ||
    key.includes('\0') ||
    path.isAbsolute(key) ||
    key.startsWith('/') ||
    key.startsWith('\\')
  ) {
    throw new Error(`Invalid storage key: "${key}"`);
  }
  const normalizedRoot = path.resolve(rootDir);
  const resolved = path.resolve(normalizedRoot, key);
  if (!resolved.startsWith(`${normalizedRoot}${path.sep}`)) {
    throw new Error(`Invalid storage key: "${key}"`);
  }
  return resolved;
}

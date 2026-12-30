export function sanitizeRedirectPath(
  target: string | null | undefined,
): string {
  if (typeof target !== 'string') {
    return '/';
  }
  const trimmed = target.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return '/';
  }
  if (trimmed === '/login' || trimmed.startsWith('/login?') || trimmed.startsWith('/login/')) {
    return '/';
  }
  return trimmed;
}

export function buildLoginRedirectUrl(
  pathname: string,
  search = '',
  hash = '',
): string {
  const combined = sanitizeRedirectPath(`${pathname}${search}${hash}`);
  if (combined === '/') {
    return '/login';
  }
  return `/login?redirect=${encodeURIComponent(combined)}`;
}

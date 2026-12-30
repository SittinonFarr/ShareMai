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

export function getUserInitials(displayName: string, email: string): string {
  const source = displayName.trim() || email.split('@')[0] || 'U';
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

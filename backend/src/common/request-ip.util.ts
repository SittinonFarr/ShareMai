export interface RequestLikeWithIp {
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
  socket?: { remoteAddress?: string };
}

const MAX_IP_LENGTH = 64;

export function extractClientIp(
  req: RequestLikeWithIp | undefined,
): string | null {
  if (!req) {
    return null;
  }

  const forwarded = req.headers?.['x-forwarded-for'];
  const rawForwarded = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const candidate =
    (typeof rawForwarded === 'string' && rawForwarded.split(',')[0]?.trim()) ||
    req.ip?.trim() ||
    req.socket?.remoteAddress?.trim() ||
    '';

  if (!candidate) {
    return null;
  }

  const normalized = candidate.startsWith('::ffff:')
    ? candidate.slice(7)
    : candidate;

  return normalized.slice(0, MAX_IP_LENGTH) || null;
}

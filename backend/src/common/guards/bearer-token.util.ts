import { UnauthorizedException } from '@nestjs/common';

const BEARER_HEADER_REGEX = /^Bearer\s+(.+)$/i;

export function extractBearerToken(
  authHeader: string | undefined,
  missingMessage = 'Missing Authorization header',
): string {
  if (typeof authHeader !== 'string') {
    throw new UnauthorizedException(missingMessage);
  }
  const match = BEARER_HEADER_REGEX.exec(authHeader.trim());
  const token = match?.[1]?.trim();
  if (!token) {
    throw new UnauthorizedException('Malformed Authorization header');
  }
  return token;
}

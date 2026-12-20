import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvConfig } from '../../config/env.validation';
import { CleanupAuthGuard } from './cleanup-auth.guard';

function makeContext(
  secret: string | string[] | undefined,
): ExecutionContext {
  const request = {
    headers:
      secret === undefined ? {} : { 'x-cleanup-secret': secret },
  };
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe('CleanupAuthGuard', () => {
  const expectedSecret = 'super_secret_cleanup_value_123';
  const configService = {
    get: (key: keyof EnvConfig) =>
      key === 'CLEANUP_SECRET' ? expectedSecret : undefined,
  } as unknown as ConfigService<EnvConfig, true>;
  const guard = new CleanupAuthGuard(configService);

  it('rejects missing X-Cleanup-Secret header with 401', () => {
    expect(() => guard.canActivate(makeContext(undefined))).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects empty string or array header with 401', () => {
    expect(() => guard.canActivate(makeContext(''))).toThrow(
      UnauthorizedException,
    );
    expect(() =>
      guard.canActivate(makeContext([expectedSecret])),
    ).toThrow(UnauthorizedException);
  });

  it('rejects wrong secret of different length with 401 without RangeError', () => {
    expect(() => guard.canActivate(makeContext('short'))).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects wrong secret of same length with 401', () => {
    const sameLength = 'x'.repeat(expectedSecret.length);
    expect(() => guard.canActivate(makeContext(sameLength))).toThrow(
      UnauthorizedException,
    );
  });

  it('allows exact matching secret', () => {
    expect(guard.canActivate(makeContext(expectedSecret))).toBe(true);
  });
});

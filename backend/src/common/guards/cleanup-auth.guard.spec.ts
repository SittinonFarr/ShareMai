import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvConfig } from '../../config/env.validation';
import { CleanupAuthGuard } from './cleanup-auth.guard';

function makeContext(
  secretOrOptions:
    | string
    | string[]
    | undefined
    | { header?: string | string[]; query?: unknown },
): ExecutionContext {
  let header: string | string[] | undefined;
  let query: Record<string, unknown> = {};

  if (
    secretOrOptions &&
    typeof secretOrOptions === 'object' &&
    !Array.isArray(secretOrOptions)
  ) {
    header = secretOrOptions.header;
    if (secretOrOptions.query !== undefined) {
      query = { secret: secretOrOptions.query };
    }
  } else {
    header = secretOrOptions;
  }

  const request = {
    headers: header === undefined ? {} : { 'x-cleanup-secret': header },
    query,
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

  it('allows exact matching ?secret= query parameter when header is absent', () => {
    expect(guard.canActivate(makeContext({ query: expectedSecret }))).toBe(
      true,
    );
  });

  it('rejects empty, array, object, wrong-length, and same-length invalid ?secret= query parameters', () => {
    expect(() => guard.canActivate(makeContext({ query: '' }))).toThrow(
      UnauthorizedException,
    );
    expect(() =>
      guard.canActivate(makeContext({ query: [expectedSecret] })),
    ).toThrow(UnauthorizedException);
    expect(() =>
      guard.canActivate(makeContext({ query: { a: expectedSecret } })),
    ).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(makeContext({ query: 'short' }))).toThrow(
      UnauthorizedException,
    );
    expect(() =>
      guard.canActivate(
        makeContext({ query: 'y'.repeat(expectedSecret.length) }),
      ),
    ).toThrow(UnauthorizedException);
  });

  it('rejects invalid or empty X-Cleanup-Secret header even when ?secret= is valid', () => {
    expect(() =>
      guard.canActivate(
        makeContext({ header: 'wrong', query: expectedSecret }),
      ),
    ).toThrow(UnauthorizedException);
    expect(() =>
      guard.canActivate(makeContext({ header: '', query: expectedSecret })),
    ).toThrow(UnauthorizedException);
  });
});

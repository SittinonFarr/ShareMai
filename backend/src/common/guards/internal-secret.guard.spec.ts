import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvConfig } from '../../config/env.validation';
import { InternalSecretGuard } from './internal-secret.guard';

describe('InternalSecretGuard', () => {
  const expectedSecret = 'internal_callback_secret_2026_test';

  function makeGuard(configuredSecret = expectedSecret): InternalSecretGuard {
    const configService = {
      get: (key: keyof EnvConfig) =>
        key === 'INTERNAL_CALLBACK_SECRET' ? configuredSecret : undefined,
    } as unknown as ConfigService<EnvConfig, true>;
    return new InternalSecretGuard(configService);
  }

  function makeContext(headerValue?: string | string[]): ExecutionContext {
    return {
      switchToHttp: () => ({
        getRequest: () => ({
          headers:
            headerValue === undefined ? {} : { 'x-internal-secret': headerValue },
        }),
      }),
    } as unknown as ExecutionContext;
  }

  it('allows requests with exact matching X-Internal-Secret', () => {
    expect(makeGuard().canActivate(makeContext(expectedSecret))).toBe(true);
  });

  it('rejects missing, wrong-length, same-length wrong, or unconfigured secrets with 401', () => {
    const guard = makeGuard();
    expect(() => guard.canActivate(makeContext())).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(makeContext('short'))).toThrow(
      UnauthorizedException,
    );
    expect(() =>
      guard.canActivate(makeContext('x'.repeat(expectedSecret.length))),
    ).toThrow(UnauthorizedException);
    expect(() => makeGuard('').canActivate(makeContext(expectedSecret))).toThrow(
      UnauthorizedException,
    );
  });
});

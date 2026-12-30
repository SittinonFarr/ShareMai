import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  RequestWithUserAuth,
  USER_SESSION_PURPOSE,
  UserJwtGuard,
} from './user-jwt.guard';

const JWT_SECRET = 'test_user_jwt_guard_secret_min_32_chars_12345';

function buildContext(authorization?: string): {
  context: ExecutionContext;
  request: RequestWithUserAuth;
} {
  const request = {
    headers: authorization === undefined ? {} : { authorization },
  } as unknown as RequestWithUserAuth;

  const context = {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;

  return { context, request };
}

describe('UserJwtGuard', () => {
  const jwtService = new JwtService({ secret: JWT_SECRET });
  const guard = new UserJwtGuard(jwtService);

  it('allows valid user session JWT and populates request.user', () => {
    const token = jwtService.sign(
      {
        sub: 'user-uuid-1',
        email: 'alice@sharemai.local',
        purpose: USER_SESSION_PURPOSE,
      },
      { expiresIn: '1h' },
    );
    const { context, request } = buildContext(`Bearer ${token}`);

    expect(guard.canActivate(context)).toBe(true);
    expect(request.user?.userId).toBe('user-uuid-1');
    expect(request.user?.email).toBe('alice@sharemai.local');
  });

  it('rejects requests without Authorization header with 401', () => {
    const { context } = buildContext(undefined);

    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });

  it('rejects malformed Authorization header with 401', () => {
    const { context } = buildContext('Basic abc123');

    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });

  it('rejects expired or forged tokens with 401', () => {
    const expiredToken = jwtService.sign(
      {
        sub: 'user-uuid-1',
        email: 'alice@sharemai.local',
        purpose: USER_SESSION_PURPOSE,
      },
      { expiresIn: -10 },
    );
    const forgedToken = new JwtService({ secret: 'wrong-secret' }).sign({
      sub: 'user-uuid-1',
      email: 'alice@sharemai.local',
      purpose: USER_SESSION_PURPOSE,
    });

    expect(() =>
      guard.canActivate(buildContext(`Bearer ${expiredToken}`).context),
    ).toThrow(UnauthorizedException);
    expect(() =>
      guard.canActivate(buildContext(`Bearer ${forgedToken}`).context),
    ).toThrow(UnauthorizedException);
  });

  it('rejects folder access tokens and local-download tokens with 401', () => {
    const folderToken = jwtService.sign({
      folderId: 'folder-1',
      folderName: 'team-room',
    });
    const downloadToken = jwtService.sign({
      purpose: 'local-download',
      storageKey: 'rooms/1/file.txt',
    });

    expect(() =>
      guard.canActivate(buildContext(`Bearer ${folderToken}`).context),
    ).toThrow(UnauthorizedException);
    expect(() =>
      guard.canActivate(buildContext(`Bearer ${downloadToken}`).context),
    ).toThrow(UnauthorizedException);
  });
});

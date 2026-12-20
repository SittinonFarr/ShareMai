import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { FolderJwtGuard, RequestWithFolderAuth } from './folder-jwt.guard';

function makeContext(
  authorization: string | undefined,
  folderName: string,
): { context: ExecutionContext; request: Partial<RequestWithFolderAuth> } {
  const request: Partial<RequestWithFolderAuth> = {
    headers: authorization === undefined ? {} : { authorization },
    params: { name: folderName },
  };
  const context = {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
  return { context, request };
}

describe('FolderJwtGuard', () => {
  const jwtService = new JwtService({ secret: 'test-jwt-secret-key' });
  const guard = new FolderJwtGuard(jwtService);

  it('rejects requests without an Authorization header with 401', () => {
    const { context } = makeContext(undefined, 'folder-a');
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });

  it('rejects malformed Authorization headers with 401', () => {
    const { context: basic } = makeContext('Basic abc123', 'folder-a');
    expect(() => guard.canActivate(basic)).toThrow(UnauthorizedException);

    const { context: emptyBearer } = makeContext('Bearer ', 'folder-a');
    expect(() => guard.canActivate(emptyBearer)).toThrow(UnauthorizedException);
  });

  it('rejects tokens with invalid signature or expired lifetime with 401', () => {
    const wrongSecret = new JwtService({ secret: 'other-secret' });
    const badSigToken = wrongSecret.sign(
      { folderId: 'id-1', folderName: 'folder-a' },
      { expiresIn: 60 },
    );
    const { context: badSigCtx } = makeContext(
      `Bearer ${badSigToken}`,
      'folder-a',
    );
    expect(() => guard.canActivate(badSigCtx)).toThrow(UnauthorizedException);

    const expiredToken = jwtService.sign(
      { folderId: 'id-1', folderName: 'folder-a' },
      { expiresIn: -1 },
    );
    const { context: expiredCtx } = makeContext(
      `Bearer ${expiredToken}`,
      'folder-a',
    );
    expect(() => guard.canActivate(expiredCtx)).toThrow(UnauthorizedException);
  });

  it('rejects download-purpose tokens (token confusion) with 401', () => {
    const downloadToken = jwtService.sign(
      {
        folderId: 'id-1',
        folderName: 'folder-a',
        purpose: 'local-download',
      },
      { expiresIn: 60 },
    );
    const { context } = makeContext(`Bearer ${downloadToken}`, 'folder-a');
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });

  it('rejects a valid token for a different folder with 403', () => {
    const token = jwtService.sign(
      { folderId: 'id-1', folderName: 'folder-a' },
      { expiresIn: 60 },
    );
    const { context } = makeContext(`Bearer ${token}`, 'folder-b');
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('allows a valid folder-scoped token and attaches folderAuth to request', () => {
    const token = jwtService.sign(
      { folderId: 'id-1', folderName: 'folder-a' },
      { expiresIn: 60 },
    );
    const { context, request } = makeContext(`Bearer ${token}`, 'folder-a');

    expect(guard.canActivate(context)).toBe(true);
    expect(request.folderAuth).toMatchObject({
      folderId: 'id-1',
      folderName: 'folder-a',
    });
    expect(typeof request.folderAuth?.iat).toBe('number');
    expect(typeof request.folderAuth?.exp).toBe('number');
  });
});

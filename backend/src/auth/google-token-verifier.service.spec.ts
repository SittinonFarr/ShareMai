import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { EnvConfig } from '../config/env.validation';
import { GoogleAuthLibraryTokenVerifier } from './google-token-verifier.service';

function makeConfig(googleClientId: string): ConfigService<EnvConfig, true> {
  return {
    get: jest.fn((key: keyof EnvConfig) =>
      key === 'GOOGLE_CLIENT_ID' ? googleClientId : '',
    ),
  } as unknown as ConfigService<EnvConfig, true>;
}

describe('GoogleAuthLibraryTokenVerifier', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('rejects with 401 when GOOGLE_CLIENT_ID is not configured', async () => {
    const verifier = new GoogleAuthLibraryTokenVerifier(makeConfig(''));

    await expect(verifier.verifyIdToken('any-token')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('verifies token against GOOGLE_CLIENT_ID and returns normalized identity', async () => {
    const verifySpy = jest
      .spyOn(OAuth2Client.prototype, 'verifyIdToken')
      .mockImplementation((async () => ({
        getPayload: () => ({
          sub: '10889900',
          email: 'Alice.Test@Gmail.com',
          email_verified: true,
          name: 'Alice Test',
          picture: 'https://lh3.googleusercontent.com/a/avatar',
        }),
      })) as unknown as OAuth2Client['verifyIdToken']);

    const verifier = new GoogleAuthLibraryTokenVerifier(
      makeConfig('client-123.apps.googleusercontent.com'),
    );

    const identity = await verifier.verifyIdToken('valid-id-token');

    expect(verifySpy).toHaveBeenCalledWith({
      idToken: 'valid-id-token',
      audience: 'client-123.apps.googleusercontent.com',
    });
    expect(identity).toEqual({
      googleSub: '10889900',
      email: 'alice.test@gmail.com',
      displayName: 'Alice Test',
      avatarUrl: 'https://lh3.googleusercontent.com/a/avatar',
    });
  });

  it('rejects forged or rejected Google tokens with 401', async () => {
    jest
      .spyOn(OAuth2Client.prototype, 'verifyIdToken')
      .mockImplementation((async () => {
        throw new Error('Wrong number of segments in token');
      }) as unknown as OAuth2Client['verifyIdToken']);

    const verifier = new GoogleAuthLibraryTokenVerifier(
      makeConfig('client-123.apps.googleusercontent.com'),
    );

    await expect(verifier.verifyIdToken('forged')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects tokens whose email is not verified or omits email_verified with 401', async () => {
    jest
      .spyOn(OAuth2Client.prototype, 'verifyIdToken')
      .mockImplementation((async () => ({
        getPayload: () => ({
          sub: '10889900',
          email: 'unverified@example.com',
          email_verified: false,
        }),
      })) as unknown as OAuth2Client['verifyIdToken']);

    const verifier = new GoogleAuthLibraryTokenVerifier(
      makeConfig('client-123.apps.googleusercontent.com'),
    );

    await expect(verifier.verifyIdToken('unverified-token')).rejects.toThrow(
      UnauthorizedException,
    );

    jest
      .spyOn(OAuth2Client.prototype, 'verifyIdToken')
      .mockImplementation((async () => ({
        getPayload: () => ({
          sub: '10889900',
          email: 'missing-flag@example.com',
        }),
      })) as unknown as OAuth2Client['verifyIdToken']);

    await expect(verifier.verifyIdToken('missing-verified-flag')).rejects.toThrow(
      UnauthorizedException,
    );
  });
});

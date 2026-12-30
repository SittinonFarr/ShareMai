import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Repository } from 'typeorm';
import { USER_SESSION_PURPOSE } from '../common/guards/user-jwt.guard';
import { EnvConfig } from '../config/env.validation';
import { UserEntity } from '../database/entities/user.entity';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import { GoogleTokenVerifier } from './google-token-verifier.service';

const JWT_SECRET = 'auth_service_unit_test_secret_min_32_chars';

function createInMemoryUsersService() {
  const rows: UserEntity[] = [];
  let seq = 1;

  const repo = {
    findOne: jest.fn(async ({ where }: { where: Partial<UserEntity> }) => {
      return (
        rows.find((row) =>
          Object.entries(where).every(
            ([k, v]) => row[k as keyof UserEntity] === v,
          ),
        ) ?? null
      );
    }),
    create: jest.fn((data: Partial<UserEntity>) => {
      const now = new Date();
      return {
        id: `user-${seq++}`,
        googleSub: data.googleSub ?? '',
        email: data.email ?? '',
        displayName: data.displayName ?? '',
        avatarUrl: data.avatarUrl ?? null,
        createdAt: now,
        updatedAt: now,
      } as UserEntity;
    }),
    save: jest.fn(async (entity: UserEntity) => {
      const idx = rows.findIndex((row) => row.id === entity.id);
      entity.updatedAt = new Date();
      if (idx >= 0) {
        rows[idx] = entity;
      } else {
        rows.push(entity);
      }
      return entity;
    }),
  } as unknown as Repository<UserEntity>;

  return { usersService: new UsersService(repo), rows };
}

function createConfig(nodeEnv: string): ConfigService<EnvConfig, true> {
  return {
    get: jest.fn((key: keyof EnvConfig) => {
      if (key === 'NODE_ENV') {
        return nodeEnv;
      }
      if (key === 'GOOGLE_CLIENT_ID') {
        return 'test-client.apps.googleusercontent.com';
      }
      return '';
    }),
  } as unknown as ConfigService<EnvConfig, true>;
}

describe('AuthService', () => {
  it('verifies a valid Google ID token, upserts the user idempotently, and issues a user session JWT', async () => {
    const { usersService, rows } = createInMemoryUsersService();
    const jwtService = new JwtService({ secret: JWT_SECRET });
    const verifier: GoogleTokenVerifier = {
      verifyIdToken: jest.fn().mockResolvedValue({
        googleSub: 'google-sub-alice',
        email: 'alice@example.com',
        displayName: 'Alice Example',
        avatarUrl: 'https://lh3.googleusercontent.com/alice',
      }),
    };
    const service = new AuthService(
      verifier,
      usersService,
      jwtService,
      createConfig('production'),
    );

    const first = await service.loginWithGoogle('valid-google-token');
    const second = await service.loginWithGoogle('valid-google-token');

    expect(rows).toHaveLength(1);
    expect(first.user.id).toBe(second.user.id);
    expect(first.user).toEqual({
      id: first.user.id,
      email: 'alice@example.com',
      displayName: 'Alice Example',
      avatarUrl: 'https://lh3.googleusercontent.com/alice',
    });

    const decoded = jwtService.verify<{
      sub: string;
      email: string;
      purpose: string;
    }>(first.accessToken);
    expect(decoded.sub).toBe(first.user.id);
    expect(decoded.email).toBe('alice@example.com');
    expect(decoded.purpose).toBe(USER_SESSION_PURPOSE);
  });

  it('rejects invalid or forged Google ID tokens with 401', async () => {
    const { usersService } = createInMemoryUsersService();
    const jwtService = new JwtService({ secret: JWT_SECRET });
    const verifier: GoogleTokenVerifier = {
      verifyIdToken: jest
        .fn()
        .mockRejectedValue(new UnauthorizedException('Invalid Google ID token')),
    };
    const service = new AuthService(
      verifier,
      usersService,
      jwtService,
      createConfig('production'),
    );

    await expect(service.loginWithGoogle('forged-token')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('allows offline Dev Login in development and test modes', async () => {
    for (const env of ['development', 'test']) {
      const { usersService } = createInMemoryUsersService();
      const jwtService = new JwtService({ secret: JWT_SECRET });
      const verifier: GoogleTokenVerifier = {
        verifyIdToken: jest.fn(),
      };
      const service = new AuthService(
        verifier,
        usersService,
        jwtService,
        createConfig(env),
      );

      const session = await service.devLogin('Bob@ShareMai.local');

      expect(session.user.email).toBe('bob@sharemai.local');
      expect(session.user.displayName).toBe('Bob');
      expect(session.user.avatarUrl).toBeNull();
      const decoded = jwtService.verify<{
        sub: string;
        email: string;
        purpose: string;
      }>(session.accessToken);
      expect(decoded.sub).toBe(session.user.id);
      expect(decoded.purpose).toBe(USER_SESSION_PURPOSE);
    }
  });

  it('hard-disables Dev Login with 404 when NODE_ENV=production', async () => {
    const { usersService, rows } = createInMemoryUsersService();
    const jwtService = new JwtService({ secret: JWT_SECRET });
    const verifier: GoogleTokenVerifier = {
      verifyIdToken: jest.fn(),
    };
    const service = new AuthService(
      verifier,
      usersService,
      jwtService,
      createConfig('production'),
    );

    await expect(
      service.devLogin('alice@sharemai.local', 'Alice'),
    ).rejects.toThrow(NotFoundException);
    expect(rows).toHaveLength(0);
  });

  it('returns current user profile or throws 401 when user record is missing', async () => {
    const { usersService } = createInMemoryUsersService();
    const jwtService = new JwtService({ secret: JWT_SECRET });
    const verifier: GoogleTokenVerifier = { verifyIdToken: jest.fn() };
    const service = new AuthService(
      verifier,
      usersService,
      jwtService,
      createConfig('development'),
    );

    const session = await service.devLogin('charlie@sharemai.local', 'Charlie');
    const me = await service.getCurrentUser(session.user.id);
    expect(me.user.email).toBe('charlie@sharemai.local');

    await expect(service.getCurrentUser('non-existent-id')).rejects.toThrow(
      UnauthorizedException,
    );
  });
});

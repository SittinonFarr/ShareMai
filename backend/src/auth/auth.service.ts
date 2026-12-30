import {
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { isDevLoginAllowed } from '../common/guards/dev-only.guard';
import { USER_SESSION_PURPOSE } from '../common/guards/user-jwt.guard';
import { EnvConfig } from '../config/env.validation';
import { UserEntity } from '../database/entities/user.entity';
import {
  UserProfile,
  UsersService,
  toUserProfile,
} from '../users/users.service';
import {
  GOOGLE_TOKEN_VERIFIER,
  GoogleTokenVerifier,
} from './google-token-verifier.service';

export interface AuthSessionResponse {
  accessToken: string;
  user: UserProfile;
}

const USER_SESSION_TTL = '24h';

function formatDefaultDisplayName(email: string): string {
  const localPart = email.split('@')[0] || 'User';
  return localPart
    .split(/[._-]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(' ')
    .slice(0, 150);
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(GOOGLE_TOKEN_VERIFIER)
    private readonly googleTokenVerifier: GoogleTokenVerifier,
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<EnvConfig, true>,
  ) {}

  async loginWithGoogle(credential: string): Promise<AuthSessionResponse> {
    const verified = await this.googleTokenVerifier.verifyIdToken(credential);
    const user = await this.usersService.upsertUser({
      googleSub: verified.googleSub,
      email: verified.email,
      displayName: verified.displayName,
      avatarUrl: verified.avatarUrl,
    });

    return this.issueSession(user);
  }

  async devLogin(
    email: string,
    displayName?: string,
  ): Promise<AuthSessionResponse> {
    const nodeEnv = this.configService.get('NODE_ENV', { infer: true });
    if (!isDevLoginAllowed(nodeEnv)) {
      throw new NotFoundException();
    }

    const normalizedEmail = email.trim().toLowerCase();
    const resolvedName =
      displayName?.trim() || formatDefaultDisplayName(normalizedEmail);

    const user = await this.usersService.upsertUser({
      googleSub: `dev:${normalizedEmail}`,
      email: normalizedEmail,
      displayName: resolvedName,
      avatarUrl: null,
    });

    return this.issueSession(user);
  }

  async getCurrentUser(userId: string): Promise<{ user: UserProfile }> {
    const user = await this.usersService.findById(userId);
    if (!user) {
      throw new UnauthorizedException('User session is no longer valid');
    }
    return { user: toUserProfile(user) };
  }

  private issueSession(user: UserEntity): AuthSessionResponse {
    const accessToken = this.jwtService.sign(
      {
        sub: user.id,
        email: user.email,
        purpose: USER_SESSION_PURPOSE,
      },
      { expiresIn: USER_SESSION_TTL },
    );

    return {
      accessToken,
      user: toUserProfile(user),
    };
  }
}

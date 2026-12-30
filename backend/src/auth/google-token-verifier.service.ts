import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { EnvConfig } from '../config/env.validation';

export interface VerifiedGoogleIdentity {
  googleSub: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface GoogleTokenVerifier {
  verifyIdToken(credential: string): Promise<VerifiedGoogleIdentity>;
}

export const GOOGLE_TOKEN_VERIFIER = Symbol('GOOGLE_TOKEN_VERIFIER');

@Injectable()
export class GoogleAuthLibraryTokenVerifier implements GoogleTokenVerifier {
  private readonly oauthClient: OAuth2Client;
  private readonly googleClientId: string;

  constructor(configService: ConfigService<EnvConfig, true>) {
    this.googleClientId = configService.get('GOOGLE_CLIENT_ID', {
      infer: true,
    });
    this.oauthClient = new OAuth2Client(this.googleClientId || undefined);
  }

  async verifyIdToken(credential: string): Promise<VerifiedGoogleIdentity> {
    if (!this.googleClientId) {
      throw new UnauthorizedException('Google OAuth is not configured');
    }

    let payload;
    try {
      const ticket = await this.oauthClient.verifyIdToken({
        idToken: credential,
        audience: this.googleClientId,
      });
      payload = ticket.getPayload();
    } catch {
      throw new UnauthorizedException('Invalid or expired Google ID token');
    }

    if (
      !payload ||
      !payload.sub ||
      !payload.email ||
      payload.email_verified === false
    ) {
      throw new UnauthorizedException(
        'Google ID token missing verified identity claims',
      );
    }

    const email = payload.email.trim().toLowerCase();
    const displayName = (payload.name?.trim() || email.split('@')[0] || 'User')
      .trim()
      .slice(0, 150);

    return {
      googleSub: payload.sub,
      email,
      displayName,
      avatarUrl: payload.picture?.trim() || null,
    };
  }
}
